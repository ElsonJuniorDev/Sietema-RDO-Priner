import { randomBytes } from "node:crypto";
import { Router } from "express";
import { hashPassword, sha256 } from "./auth.js";
import { ehUuid, exigirValido, lerCampos, opcao, texto, uuid } from "./campos.js";
import { HttpError } from "./httpErrors.js";

const VALIDADE_CONVITE_HORAS = 48;
const PERFIS_CONVIDAVEIS = ["EMITENTE", "RESPONSAVEL", "PLANEJAMENTO"];
const NIVEL_POR_PERFIL = { EMITENTE: "N2", RESPONSAVEL: "N3" };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MENSAGEM_CONVITE_INVALIDO = "Convite inválido, expirado ou já utilizado.";

const rota = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (error) {
    next(error);
  }
};

const STATUS_SQL = `CASE WHEN c.aceito_em IS NOT NULL THEN 'ACEITO'
  WHEN c.revogado_em IS NOT NULL THEN 'REVOGADO'
  WHEN c.expira_em <= now() THEN 'EXPIRADO' ELSE 'PENDENTE' END`;

const novoToken = () => randomBytes(32).toString("hex");
const iso = (valor) => (valor == null ? null : valor instanceof Date ? valor.toISOString() : String(valor));
const agente = (req) => req.get("user-agent")?.slice(0, 255) ?? null;

/** Auditoria de conta/acesso. `detalhes` nunca recebe senha, token ou hash. */
async function registrarLog(db, req, { usuarioId = null, email = null, evento, detalhes = {} }) {
  await db.query(
    `INSERT INTO logs_seguranca (usuario_id, email_tentativa, evento, ip, user_agent, detalhes)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [usuarioId, email, evento, req.ip ?? null, agente(req), JSON.stringify(detalhes)]
  );
}

async function transacao(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const resultado = await fn(client);
    await client.query("COMMIT");
    return resultado;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Regras de destino do convite (MODELO_DE_DADOS.md, secao 1.1): Emitente exige funcionario N2 ativo,
 * Responsavel exige N3 ativo, Planejamento nao tem funcionario; o funcionario nao pode ter conta
 * nem outro convite vigente. Devolve o funcionario (ou null).
 */
async function validarDestino(client, perfil, funcionarioId, conviteId = null) {
  if (perfil === "PLANEJAMENTO") return null;
  if (!funcionarioId) throw new HttpError(422, "DADOS_INVALIDOS", "Funcionário: obrigatório para este perfil.");
  const nivel = NIVEL_POR_PERFIL[perfil];
  const funcionario = await client.query(
    "SELECT id, nome FROM funcionarios WHERE id = $1 AND ativo = TRUE AND nivel_acesso = $2",
    [funcionarioId, nivel]
  );
  if (!funcionario.rowCount) {
    throw new HttpError(422, "FUNCIONARIO_INVALIDO", `O perfil ${perfil} exige um funcionário ${nivel} ativo.`);
  }
  const comConta = await client.query("SELECT 1 FROM usuarios WHERE funcionario_id = $1", [funcionarioId]);
  if (comConta.rowCount) throw new HttpError(409, "FUNCIONARIO_COM_CONTA", "Este funcionário já está vinculado a um usuário.");
  const comConvite = await client.query(
    `SELECT 1 FROM convites WHERE funcionario_id = $1 AND aceito_em IS NULL AND revogado_em IS NULL
       AND expira_em > now() AND ($2::uuid IS NULL OR id <> $2)`,
    [funcionarioId, conviteId]
  );
  if (comConvite.rowCount) throw new HttpError(409, "FUNCIONARIO_COM_CONVITE", "Este funcionário já tem um convite pendente.");
  return funcionario.rows[0];
}

const linhaConvite = (r) => ({
  id: r.id,
  email: r.email,
  perfilDestino: r.perfil_destino,
  funcionarioId: r.funcionario_id,
  funcionarioNome: r.funcionario_nome ?? null,
  status: r.status,
  expiraEm: iso(r.expira_em),
  criadoEm: iso(r.criado_em),
  atualizadoEm: iso(r.atualizado_em),
});

const SELECT_CONVITE = `SELECT c.id, c.email, c.perfil_destino, c.funcionario_id, f.nome AS funcionario_nome,
    c.expira_em, c.criado_em, c.atualizado_em, ${STATUS_SQL} AS status
  FROM convites c LEFT JOIN funcionarios f ON f.id = c.funcionario_id`;

// ------------------------------------------------------------ rotas do Administrador

/** Montado dentro de /api/admin, portanto sempre depois de autenticar e exigir ADMINISTRADOR. */
export function createUsuariosAdminRouter(pool) {
  const router = Router();

  router.get("/resumo", rota(async (_req, res) => {
    const [usuarios, convites, rdos, semConta, apoio] = await Promise.all([
      pool.query("SELECT perfil, count(*)::int AS total FROM usuarios WHERE ativo = TRUE GROUP BY perfil"),
      pool.query(`SELECT ${STATUS_SQL} AS status, count(*)::int AS total FROM convites c WHERE aceito_em IS NULL GROUP BY 1`),
      pool.query("SELECT status, count(*)::int AS total FROM rdos GROUP BY status"),
      pool.query(
        `SELECT f.nivel_acesso, count(*)::int AS total FROM funcionarios f
         WHERE f.ativo = TRUE AND f.nivel_acesso IN ('N2', 'N3')
           AND NOT EXISTS (SELECT 1 FROM usuarios u WHERE u.funcionario_id = f.id)
         GROUP BY f.nivel_acesso`
      ),
      pool.query(
        `SELECT (SELECT count(*)::int FROM areas WHERE ativo) AS areas,
                (SELECT count(*)::int FROM fiscais WHERE ativo) AS fiscais,
                (SELECT count(*)::int FROM pacotes WHERE ativo) AS pacotes,
                (SELECT count(*)::int FROM vistos_cadastrados WHERE ativo) AS vistos`
      ),
    ]);
    const mapa = (rows, chave) => Object.fromEntries(rows.map((r) => [r[chave], r.total]));
    const ativos = apoio.rows[0];
    const sem = mapa(semConta.rows, "nivel_acesso");
    const pendencias = [];
    for (const [rotulo, total] of Object.entries(ativos)) if (total === 0) pendencias.push(`Nenhum cadastro ativo em ${rotulo}.`);
    if (sem.N2) pendencias.push(`${sem.N2} funcionário(s) N2 ativo(s) sem conta de Emitente.`);
    if (sem.N3) pendencias.push(`${sem.N3} funcionário(s) N3 ativo(s) sem conta de Responsável.`);
    res.json({
      usuariosAtivos: mapa(usuarios.rows, "perfil"),
      convites: mapa(convites.rows, "status"),
      rdosPorStatus: mapa(rdos.rows, "status"),
      cadastrosAtivos: ativos,
      pendencias,
    });
  }));

  // ------------------------------------------------------------------- usuarios

  router.get("/usuarios", rota(async (_req, res) => {
    const r = await pool.query(
      `SELECT u.id, u.nome, u.email, u.perfil, u.ativo, u.ultimo_login_em, u.criado_em, f.nome AS funcionario_nome, f.matricula
       FROM usuarios u LEFT JOIN funcionarios f ON f.id = u.funcionario_id
       ORDER BY u.ativo DESC, u.perfil, u.nome`
    );
    res.json({
      itens: r.rows.map((u) => ({
        id: u.id, nome: u.nome, email: u.email, perfil: u.perfil, ativo: u.ativo,
        funcionarioNome: u.funcionario_nome, matricula: u.matricula,
        ultimoLoginEm: iso(u.ultimo_login_em), criadoEm: iso(u.criado_em),
      })),
    });
  }));

  router.patch("/usuarios/:id", rota(async (req, res) => {
    if (!ehUuid(req.params.id)) throw new HttpError(404, "NAO_ENCONTRADO", "Usuário não encontrado.");
    if (typeof req.body?.ativo !== "boolean") throw new HttpError(422, "DADOS_INVALIDOS", "Ativo: informe verdadeiro ou falso.");
    const ativo = req.body.ativo;

    const atualizado = await transacao(pool, async (client) => {
      const alvo = (await client.query(
        "SELECT id, nome, email, perfil, ativo, funcionario_id FROM usuarios WHERE id = $1 FOR UPDATE",
        [req.params.id]
      )).rows[0];
      if (!alvo) throw new HttpError(404, "NAO_ENCONTRADO", "Usuário não encontrado.");
      if (alvo.ativo === ativo) return alvo;

      if (!ativo) {
        if (alvo.id === req.usuario.id) throw new HttpError(409, "AUTODESATIVACAO", "Você não pode desativar a própria conta.");
        if (alvo.perfil === "ADMINISTRADOR") {
          const outros = await client.query("SELECT 1 FROM usuarios WHERE perfil = 'ADMINISTRADOR' AND ativo AND id <> $1 LIMIT 1", [alvo.id]);
          if (!outros.rowCount) throw new HttpError(409, "ULTIMO_ADMINISTRADOR", "É necessário manter ao menos um administrador ativo.");
        }
      } else if (NIVEL_POR_PERFIL[alvo.perfil]) {
        const funcionario = await client.query(
          "SELECT 1 FROM funcionarios WHERE id = $1 AND ativo = TRUE AND nivel_acesso = $2",
          [alvo.funcionario_id, NIVEL_POR_PERFIL[alvo.perfil]]
        );
        if (!funcionario.rowCount) {
          throw new HttpError(409, "FUNCIONARIO_INCOMPATIVEL", `Reative o funcionário e mantenha o nível ${NIVEL_POR_PERFIL[alvo.perfil]} antes de reativar a conta.`);
        }
      }

      await client.query("UPDATE usuarios SET ativo = $2, atualizado_em = now() WHERE id = $1", [alvo.id, ativo]);
      if (!ativo) {
        // Desativar derruba imediatamente as sessoes abertas.
        await client.query("UPDATE sessoes SET revogada_em = now() WHERE usuario_id = $1 AND revogada_em IS NULL", [alvo.id]);
      }
      await registrarLog(client, req, {
        usuarioId: alvo.id,
        evento: ativo ? "CONTA_ATIVADA" : "CONTA_DESATIVADA",
        detalhes: { porUsuarioId: req.usuario.id },
      });
      return { ...alvo, ativo };
    });
    res.json({ id: atualizado.id, nome: atualizado.nome, email: atualizado.email, perfil: atualizado.perfil, ativo: atualizado.ativo });
  }));

  // ------------------------------------------------------------------- convites

  const ESPEC_CONVITE = {
    email: texto("E-mail", 254, true),
    perfilDestino: opcao("Perfil", PERFIS_CONVIDAVEIS, true),
    funcionarioId: uuid("Funcionário"),
  };

  router.get("/convites", rota(async (_req, res) => {
    const r = await pool.query(`${SELECT_CONVITE} ORDER BY (c.aceito_em IS NULL) DESC, c.atualizado_em DESC`);
    res.json({ itens: r.rows.map(linhaConvite) });
  }));

  // O token so existe em texto na resposta de criar/reenviar; no banco fica apenas o hash.
  const respostaComToken = (convite, token) => ({ ...convite, token, validadeHoras: VALIDADE_CONVITE_HORAS });

  router.post("/convites", rota(async (req, res) => {
    const { valores, erros } = lerCampos(req.body, ESPEC_CONVITE);
    exigirValido(erros);
    const email = valores.email.toLowerCase();
    if (!EMAIL.test(email)) throw new HttpError(422, "DADOS_INVALIDOS", "E-mail: formato inválido.");
    const token = novoToken();

    const convite = await transacao(pool, async (client) => {
      if ((await client.query("SELECT 1 FROM usuarios WHERE email = $1", [email])).rowCount) {
        throw new HttpError(409, "EMAIL_COM_CONTA", "Já existe um usuário com este e-mail.");
      }
      if ((await client.query("SELECT 1 FROM convites WHERE email = $1 AND aceito_em IS NULL", [email])).rowCount) {
        throw new HttpError(409, "CONVITE_EXISTENTE", "Já existe um convite não aceito para este e-mail. Use reenviar.");
      }
      const funcionario = await validarDestino(client, valores.perfilDestino, valores.funcionarioId);
      const criado = await client.query(
        `INSERT INTO convites (enviado_por_usuario_id, email, perfil_destino, funcionario_id, token_hash, expira_em)
         VALUES ($1, $2, $3, $4, $5, now() + ($6 * interval '1 hour')) RETURNING id`,
        [req.usuario.id, email, valores.perfilDestino, funcionario?.id ?? null, sha256(token), VALIDADE_CONVITE_HORAS]
      );
      await registrarLog(client, req, {
        usuarioId: req.usuario.id, email, evento: "CONVITE_ENVIADO",
        detalhes: { conviteId: criado.rows[0].id, perfilDestino: valores.perfilDestino, funcionarioId: funcionario?.id ?? null },
      });
      return (await client.query(`${SELECT_CONVITE} WHERE c.id = $1`, [criado.rows[0].id])).rows[0];
    });
    res.status(201).json(respostaComToken(linhaConvite(convite), token));
  }));

  async function convitePendenteDeAceite(client, id) {
    if (!ehUuid(id)) throw new HttpError(404, "NAO_ENCONTRADO", "Convite não encontrado.");
    const convite = (await client.query("SELECT * FROM convites WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!convite) throw new HttpError(404, "NAO_ENCONTRADO", "Convite não encontrado.");
    if (convite.aceito_em) throw new HttpError(409, "CONVITE_ACEITO", "Este convite já foi aceito.");
    return convite;
  }

  router.post("/convites/:id/reenviar", rota(async (req, res) => {
    const token = novoToken();
    const convite = await transacao(pool, async (client) => {
      const atual = await convitePendenteDeAceite(client, req.params.id);
      await validarDestino(client, atual.perfil_destino, atual.funcionario_id, atual.id);
      if ((await client.query("SELECT 1 FROM usuarios WHERE email = $1", [atual.email])).rowCount) {
        throw new HttpError(409, "EMAIL_COM_CONTA", "Já existe um usuário com este e-mail.");
      }
      // Reenvio atualiza o mesmo registro: o token anterior deixa de valer.
      await client.query(
        `UPDATE convites SET token_hash = $2, expira_em = now() + ($3 * interval '1 hour'), revogado_em = NULL, atualizado_em = now() WHERE id = $1`,
        [atual.id, sha256(token), VALIDADE_CONVITE_HORAS]
      );
      await registrarLog(client, req, { usuarioId: req.usuario.id, email: atual.email, evento: "CONVITE_REENVIADO", detalhes: { conviteId: atual.id } });
      return (await client.query(`${SELECT_CONVITE} WHERE c.id = $1`, [atual.id])).rows[0];
    });
    res.json(respostaComToken(linhaConvite(convite), token));
  }));

  router.post("/convites/:id/revogar", rota(async (req, res) => {
    const convite = await transacao(pool, async (client) => {
      const atual = await convitePendenteDeAceite(client, req.params.id);
      if (atual.revogado_em) throw new HttpError(409, "CONVITE_REVOGADO", "Este convite já foi revogado.");
      await client.query("UPDATE convites SET revogado_em = now(), atualizado_em = now() WHERE id = $1", [atual.id]);
      await registrarLog(client, req, { usuarioId: req.usuario.id, email: atual.email, evento: "CONVITE_REVOGADO", detalhes: { conviteId: atual.id } });
      return (await client.query(`${SELECT_CONVITE} WHERE c.id = $1`, [atual.id])).rows[0];
    });
    res.json(linhaConvite(convite));
  }));

  // ------------------------------------------------------------ log de seguranca

  router.get("/logs-seguranca", rota(async (req, res) => {
    const limite = Math.min(Math.max(Number.parseInt(req.query.limite, 10) || 100, 1), 500);
    const evento = typeof req.query.evento === "string" && /^[A-Z_]{3,40}$/.test(req.query.evento) ? req.query.evento : null;
    const r = await pool.query(
      `SELECT l.id, l.evento, l.email_tentativa, l.ip, l.detalhes, l.ocorrido_em, u.nome AS usuario_nome
       FROM logs_seguranca l LEFT JOIN usuarios u ON u.id = l.usuario_id
       WHERE ($1::text IS NULL OR l.evento::text = $1)
       ORDER BY l.ocorrido_em DESC, l.id LIMIT $2`,
      [evento, limite]
    );
    res.json({
      itens: r.rows.map((l) => ({
        id: l.id, evento: l.evento, usuarioNome: l.usuario_nome, email: l.email_tentativa,
        ip: l.ip, detalhes: l.detalhes, ocorridoEm: iso(l.ocorrido_em),
      })),
    });
  }));

  return router;
}

// --------------------------------------------------- rotas publicas (AC02, sem sessao)

export function createConvitesPublicRouter(pool) {
  const router = Router();
  const tokenValido = (token) => typeof token === "string" && /^[0-9a-f]{64}$/i.test(token);

  const buscarVigente = async (db, token, bloquear = false) => {
    if (!tokenValido(token)) throw new HttpError(404, "CONVITE_INVALIDO", MENSAGEM_CONVITE_INVALIDO);
    const r = await db.query(
      `SELECT c.*, f.nome AS funcionario_nome FROM convites c LEFT JOIN funcionarios f ON f.id = c.funcionario_id
       WHERE c.token_hash = $1 AND c.aceito_em IS NULL AND c.revogado_em IS NULL AND c.expira_em > now()
       ${bloquear ? "FOR UPDATE OF c" : ""}`,
      [sha256(token.toLowerCase())]
    );
    if (!r.rowCount) throw new HttpError(404, "CONVITE_INVALIDO", MENSAGEM_CONVITE_INVALIDO);
    return r.rows[0];
  };

  router.get("/:token", rota(async (req, res) => {
    const convite = await buscarVigente(pool, req.params.token);
    res.json({ email: convite.email, perfilDestino: convite.perfil_destino, nomeSugerido: convite.funcionario_nome ?? "", expiraEm: iso(convite.expira_em) });
  }));

  router.post("/:token/aceitar", rota(async (req, res) => {
    const { valores, erros } = lerCampos(req.body, { nome: texto("Nome", 120, true) });
    const senha = typeof req.body?.senha === "string" ? req.body.senha : "";
    if (senha.length < 12 || senha.length > 128) erros.push("Senha: use de 12 a 128 caracteres.");
    exigirValido(erros);
    const hash = await hashPassword(senha);

    await transacao(pool, async (client) => {
      const convite = await buscarVigente(client, req.params.token, true);
      if ((await client.query("SELECT 1 FROM usuarios WHERE email = $1", [convite.email])).rowCount) {
        throw new HttpError(409, "EMAIL_COM_CONTA", "Já existe um usuário com este e-mail.");
      }
      // Revalida o funcionario no momento do aceite: pode ter sido inativado ou ter mudado de nivel.
      await validarDestino(client, convite.perfil_destino, convite.funcionario_id, convite.id);
      const usuario = await client.query(
        `INSERT INTO usuarios (funcionario_id, nome, email, senha_hash, perfil) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [convite.funcionario_id, valores.nome, convite.email, hash, convite.perfil_destino]
      );
      await client.query("UPDATE convites SET aceito_em = now(), atualizado_em = now() WHERE id = $1", [convite.id]);
      await registrarLog(client, req, {
        usuarioId: usuario.rows[0].id, email: convite.email, evento: "CONVITE_ACEITO",
        detalhes: { conviteId: convite.id, perfil: convite.perfil_destino },
      });
    });
    res.status(201).json({ ok: true });
  }));

  // Corrida entre dois aceites (e-mail ou funcionario ja vinculados): vira 409 em vez de erro interno.
  router.use((error, _req, _res, next) => {
    next(error?.code === "23505" ? new HttpError(409, "CONTA_JA_EXISTE", "Já existe uma conta para este convite.") : error);
  });

  return router;
}
