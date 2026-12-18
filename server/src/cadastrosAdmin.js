import { Router } from "express";
import { NIVEIS, TIPOS_VISTO, booleano, ehUuid, exigirValido, lerCampos, opcao, texto, uuid } from "./campos.js";
import { HttpError } from "./httpErrors.js";
import { createUsuariosAdminRouter } from "./usuariosConvites.js";

/** Barreira de perfil. O perfil vem da sessao carregada do banco, nunca do corpo da requisicao. */
export function exigirAdministrador(req, _res, next) {
  if (req.usuario?.perfil !== "ADMINISTRADOR") {
    return next(new HttpError(403, "PERMISSAO_NEGADA", "Somente o Administrador pode acessar os cadastros."));
  }
  next();
}

const rota = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (error) {
    next(traduzirErroDoBanco(error));
  }
};

// Violacoes de unicidade viram 409 com mensagem de negocio; outros erros seguem para o handler (500 generico).
function traduzirErroDoBanco(error) {
  if (error?.code === "23505") {
    const restricao = String(error.constraint ?? "");
    if (restricao.includes("matricula")) return new HttpError(409, "MATRICULA_DUPLICADA", "Já existe um funcionário com esta matrícula.");
    return new HttpError(409, "NOME_DUPLICADO", "Já existe um registro ativo com este nome.");
  }
  if (error?.code === "23503") {
    return new HttpError(409, "REGISTRO_EM_USO", "O registro referenciado não existe ou está em uso.");
  }
  return error;
}

const CADASTROS_SIMPLES = {
  cargos: { tabela: "cargos", rotulo: "Cargo", max: 100 },
  areas: { tabela: "areas", rotulo: "Área", max: 150 },
  fiscais: { tabela: "fiscais", rotulo: "Fiscal", max: 150 },
  pacotes: { tabela: "pacotes", rotulo: "Pacote", max: 150 },
};

const linhaSimples = (r) => ({ id: r.id, nome: r.nome, ativo: r.ativo, criadoEm: r.criado_em, atualizadoEm: r.atualizado_em });

function validarId(id) {
  if (!ehUuid(id)) throw new HttpError(404, "NAO_ENCONTRADO", "Registro não encontrado.");
}

function montarAtualizacao(mapa, valores) {
  const params = [];
  const sets = Object.entries(valores).map(([campo, valor]) => {
    params.push(valor);
    return `${mapa[campo]} = $${params.length}`;
  });
  return { sets, params };
}

export function createAdminRouter(pool) {
  const router = Router();
  router.use(createUsuariosAdminRouter(pool));

  for (const [caminho, { tabela, rotulo, max }] of Object.entries(CADASTROS_SIMPLES)) {
    const especificacao = { nome: texto(`${rotulo}: nome`, max, true), ativo: booleano("Ativo") };

    router.get(`/${caminho}`, rota(async (_req, res) => {
      const result = await pool.query(`SELECT id, nome, ativo, criado_em, atualizado_em FROM ${tabela} ORDER BY ativo DESC, nome`);
      res.json({ itens: result.rows.map(linhaSimples) });
    }));

    router.post(`/${caminho}`, rota(async (req, res) => {
      const { valores, erros } = lerCampos(req.body, { nome: especificacao.nome });
      exigirValido(erros);
      const result = await pool.query(
        `INSERT INTO ${tabela} (nome) VALUES ($1) RETURNING id, nome, ativo, criado_em, atualizado_em`,
        [valores.nome]
      );
      res.status(201).json(linhaSimples(result.rows[0]));
    }));

    router.patch(`/${caminho}/:id`, rota(async (req, res) => {
      validarId(req.params.id);
      const { valores, erros } = lerCampos(req.body, especificacao, { parcial: true });
      exigirValido(erros);
      if (!Object.keys(valores).length) throw new HttpError(422, "DADOS_INVALIDOS", "Informe ao menos um campo para alterar.");
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        if (caminho === "cargos" && valores.ativo === false) {
          const emUso = await client.query("SELECT 1 FROM funcionarios WHERE cargo_id = $1 AND ativo = TRUE LIMIT 1", [req.params.id]);
          if (emUso.rowCount) throw new HttpError(409, "CARGO_EM_USO", "Há funcionários ativos neste cargo. Mude o cargo deles antes de inativá-lo.");
        }
        const { sets, params } = montarAtualizacao({ nome: "nome", ativo: "ativo" }, valores);
        params.push(req.params.id);
        const result = await client.query(
          `UPDATE ${tabela} SET ${sets.join(", ")}, atualizado_em = now() WHERE id = $${params.length}
           RETURNING id, nome, ativo, criado_em, atualizado_em`,
          params
        );
        if (!result.rowCount) throw new HttpError(404, "NAO_ENCONTRADO", "Registro não encontrado.");
        await client.query("COMMIT");
        res.json(linhaSimples(result.rows[0]));
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }));
  }

  // ------------------------------------------------------------ funcionarios

  const ESPEC_FUNCIONARIO = {
    matricula: texto("Matrícula", 30, true),
    nome: texto("Nome", 150, true),
    cargoId: uuid("Cargo", true),
    nivelAcesso: opcao("Nível de acesso", NIVEIS, true),
    ativo: booleano("Ativo"),
  };
  const { ativo: _ativo, ...ESPEC_NOVO_FUNCIONARIO } = ESPEC_FUNCIONARIO; // novo funcionario nasce ativo
  const COLUNAS_FUNCIONARIO = { matricula: "matricula", nome: "nome", cargoId: "cargo_id", nivelAcesso: "nivel_acesso", ativo: "ativo" };
  const SELECT_FUNCIONARIO = `SELECT f.id, f.matricula, f.nome, f.cargo_id, c.nome AS cargo_nome, f.nivel_acesso, f.ativo,
      u.perfil AS usuario_perfil, f.criado_em, f.atualizado_em
    FROM funcionarios f
    JOIN cargos c ON c.id = f.cargo_id
    LEFT JOIN usuarios u ON u.funcionario_id = f.id AND u.ativo = TRUE`;
  const linhaFuncionario = (r) => ({
    id: r.id,
    matricula: r.matricula,
    nome: r.nome,
    cargoId: r.cargo_id,
    cargoNome: r.cargo_nome,
    nivelAcesso: r.nivel_acesso,
    ativo: r.ativo,
    usuarioPerfil: r.usuario_perfil,
    criadoEm: r.criado_em,
    atualizadoEm: r.atualizado_em,
  });

  async function exigirCargoAtivo(client, cargoId) {
    const cargo = await client.query("SELECT 1 FROM cargos WHERE id = $1 AND ativo = TRUE", [cargoId]);
    if (!cargo.rowCount) throw new HttpError(422, "CARGO_INVALIDO", "Cargo não encontrado ou inativo.");
  }

  router.get("/funcionarios", rota(async (_req, res) => {
    const result = await pool.query(`${SELECT_FUNCIONARIO} ORDER BY f.ativo DESC, f.nome`);
    res.json({ itens: result.rows.map(linhaFuncionario) });
  }));

  router.post("/funcionarios", rota(async (req, res) => {
    const { valores, erros } = lerCampos(req.body, ESPEC_NOVO_FUNCIONARIO);
    exigirValido(erros);
    await exigirCargoAtivo(pool, valores.cargoId);
    const result = await pool.query(
      `INSERT INTO funcionarios (matricula, nome, cargo_id, nivel_acesso) VALUES ($1, $2, $3, $4) RETURNING id`,
      [valores.matricula, valores.nome, valores.cargoId, valores.nivelAcesso]
    );
    const completo = await pool.query(`${SELECT_FUNCIONARIO} WHERE f.id = $1`, [result.rows[0].id]);
    res.status(201).json(linhaFuncionario(completo.rows[0]));
  }));

  router.patch("/funcionarios/:id", rota(async (req, res) => {
    validarId(req.params.id);
    const { valores, erros } = lerCampos(req.body, ESPEC_FUNCIONARIO, { parcial: true });
    exigirValido(erros);
    if (!Object.keys(valores).length) throw new HttpError(422, "DADOS_INVALIDOS", "Informe ao menos um campo para alterar.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const atualQ = await client.query(
        `SELECT f.id, f.nivel_acesso, f.ativo, u.perfil AS usuario_perfil
         FROM funcionarios f LEFT JOIN usuarios u ON u.funcionario_id = f.id AND u.ativo = TRUE
         WHERE f.id = $1 FOR UPDATE OF f`,
        [req.params.id]
      );
      const atual = atualQ.rows[0];
      if (!atual) throw new HttpError(404, "NAO_ENCONTRADO", "Funcionário não encontrado.");
      if (valores.cargoId) await exigirCargoAtivo(client, valores.cargoId);

      const nivelFinal = valores.nivelAcesso ?? atual.nivel_acesso;
      const ativoFinal = valores.ativo ?? atual.ativo;
      // Funcionario com conta ativa precisa continuar compativel com o perfil da conta.
      if (atual.usuario_perfil === "EMITENTE" && (nivelFinal !== "N2" || !ativoFinal)) {
        throw new HttpError(409, "FUNCIONARIO_COM_CONTA", "Este funcionário tem conta de Emitente ativa: ele precisa continuar N2 e ativo.");
      }
      if (atual.usuario_perfil === "RESPONSAVEL" && (nivelFinal !== "N3" || !ativoFinal)) {
        throw new HttpError(409, "FUNCIONARIO_COM_CONTA", "Este funcionário tem conta de Responsável ativa: ele precisa continuar N3 e ativo.");
      }
      // N3 nao integra a equipe do RDO; e quem e N3 de um RDO em andamento nao pode deixar de ser N3.
      if (nivelFinal === "N3" && atual.nivel_acesso !== "N3") {
        const naEquipe = await client.query("SELECT 1 FROM rdo_equipes WHERE funcionario_id = $1 LIMIT 1", [req.params.id]);
        if (naEquipe.rowCount) throw new HttpError(409, "FUNCIONARIO_EM_EQUIPE", "Este funcionário consta na equipe de RDOs e não pode virar N3.");
      }
      if (atual.nivel_acesso === "N3" && nivelFinal !== "N3") {
        const lider = await client.query("SELECT 1 FROM rdos WHERE responsavel_lider_id = $1 AND status <> 'ARQUIVADO' LIMIT 1", [req.params.id]);
        if (lider.rowCount) throw new HttpError(409, "FUNCIONARIO_E_LIDER", "Este N3 é responsável de RDOs em andamento e não pode mudar de nível.");
      }
      if (valores.ativo === false && atual.nivel_acesso === "N3") {
        const lider = await client.query("SELECT 1 FROM rdos WHERE responsavel_lider_id = $1 AND status IN ('RASCUNHO','AGUARDANDO_RESPONSAVEL','DEVOLVIDO') LIMIT 1", [req.params.id]);
        if (lider.rowCount) throw new HttpError(409, "FUNCIONARIO_E_LIDER", "Este N3 é responsável de RDOs pendentes e não pode ser inativado.");
      }

      const { sets, params } = montarAtualizacao(COLUNAS_FUNCIONARIO, valores);
      params.push(req.params.id);
      await client.query(`UPDATE funcionarios SET ${sets.join(", ")}, atualizado_em = now() WHERE id = $${params.length}`, params);
      const completo = await client.query(`${SELECT_FUNCIONARIO} WHERE f.id = $1`, [req.params.id]);
      await client.query("COMMIT");
      res.json(linhaFuncionario(completo.rows[0]));
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }));

  // -------------------------------------------------------- vistos cadastrados

  const ESPEC_VISTO = {
    nomeResponsavel: texto("Nome do responsável", 150, true),
    tipoVisto: opcao("Tipo de visto", TIPOS_VISTO, true),
    ativo: booleano("Ativo"),
  };
  const linhaVisto = (r) => ({
    id: r.id,
    nomeResponsavel: r.nome_responsavel,
    tipoVisto: r.tipo_visto,
    ativo: r.ativo,
    criadoEm: r.criado_em,
    atualizadoEm: r.atualizado_em,
  });
  const RETORNO_VISTO = "id, nome_responsavel, tipo_visto, ativo, criado_em, atualizado_em";

  router.get("/vistos", rota(async (_req, res) => {
    const result = await pool.query(`SELECT ${RETORNO_VISTO} FROM vistos_cadastrados ORDER BY ativo DESC, tipo_visto, nome_responsavel`);
    res.json({ itens: result.rows.map(linhaVisto) });
  }));

  router.post("/vistos", rota(async (req, res) => {
    const { valores, erros } = lerCampos(req.body, { nomeResponsavel: ESPEC_VISTO.nomeResponsavel, tipoVisto: ESPEC_VISTO.tipoVisto });
    exigirValido(erros);
    const result = await pool.query(
      `INSERT INTO vistos_cadastrados (nome_responsavel, tipo_visto) VALUES ($1, $2) RETURNING ${RETORNO_VISTO}`,
      [valores.nomeResponsavel, valores.tipoVisto]
    );
    res.status(201).json(linhaVisto(result.rows[0]));
  }));

  router.patch("/vistos/:id", rota(async (req, res) => {
    validarId(req.params.id);
    const { valores, erros } = lerCampos(req.body, ESPEC_VISTO, { parcial: true });
    exigirValido(erros);
    if (!Object.keys(valores).length) throw new HttpError(422, "DADOS_INVALIDOS", "Informe ao menos um campo para alterar.");
    const { sets, params } = montarAtualizacao({ nomeResponsavel: "nome_responsavel", tipoVisto: "tipo_visto", ativo: "ativo" }, valores);
    params.push(req.params.id);
    const result = await pool.query(
      `UPDATE vistos_cadastrados SET ${sets.join(", ")}, atualizado_em = now() WHERE id = $${params.length} RETURNING ${RETORNO_VISTO}`,
      params
    );
    if (!result.rowCount) throw new HttpError(404, "NAO_ENCONTRADO", "Registro não encontrado.");
    res.json(linhaVisto(result.rows[0]));
  }));

  return router;
}
