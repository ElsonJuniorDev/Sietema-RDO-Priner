import { HttpError } from "./httpErrors.js";
import { ehIsolamento, erroOrdemCabecalho, exigirValido } from "./campos.js";
import { registrarHistorico } from "./rdoHistorico.js";
import { carregarRdo, listarResumos } from "./rdoLeitura.js";
import { assertAlteracaoTipo, assertEditavel, assertNaoArquivado, assertProntoParaEmissao } from "./rdoValidacoes.js";

function clone(valor) {
  return structuredClone(valor);
}

export function createRdoStore(semente = []) {
  const rdos = new Map(semente.map((rdo) => [rdo.id, clone(rdo)]));
  let sequenciaAno = new Map();

  function get(id) {
    const rdo = rdos.get(id);
    return rdo ? clone(rdo) : null;
  }

  function save(rdo) {
    rdos.set(rdo.id, clone(rdo));
    return clone(rdo);
  }

  function proximoNumero(ano) {
    const atual = sequenciaAno.get(ano) ?? 0;
    const proximo = atual + 1;
    sequenciaAno.set(ano, proximo);
    return `RDO-${ano}-${String(proximo).padStart(6, "0")}`;
  }

  function atualizarCabecalho(id, campos) {
    const rdo = rdos.get(id);
    if (!rdo) throw new HttpError(404, "RDO_NAO_ENCONTRADO", "RDO nao encontrado.");
    Object.assign(rdo, campos, { atualizadoEm: new Date().toISOString() });
    return clone(rdo);
  }

  return { get, save, proximoNumero, atualizarCabecalho };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createPostgresRdoStore(pool) {
  async function get(id) {
    if (!UUID_PATTERN.test(String(id))) return null;
    const client = await pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const rdo = await carregarRdo(client, id);
      await client.query("COMMIT");
      return rdo;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async function proximoNumero(ano) {
    const result = await pool.query(
      `INSERT INTO rdo_numeracoes (ano, ultimo_numero)
       VALUES ($1, 1)
       ON CONFLICT (ano)
       DO UPDATE SET ultimo_numero = rdo_numeracoes.ultimo_numero + 1
       RETURNING ultimo_numero`,
      [ano]
    );
    return `RDO-${ano}-${String(result.rows[0].ultimo_numero).padStart(6, "0")}`;
  }

  const incluirHistorico = registrarHistorico;

  async function salvarPlanejamento(client, rdo, userId) {
    const planejamento = rdo.planejamento ?? {};
    const avanco = Boolean(planejamento.lancadoAvanco);
    const dht = Boolean(planejamento.lancadoDht);
    const arquivado = rdo.status === "ARQUIVADO";

    await client.query(
      `INSERT INTO rdo_planejamentos (
         rdo_id, lancado_avanco_em, lancado_avanco_por_usuario_id,
         lancado_dht_em, lancado_dht_por_usuario_id, arquivado_em,
         arquivado_por_usuario_id, atualizado_em
       )
       VALUES (
         $1,
         CASE WHEN $2 THEN now() ELSE NULL END,
         CASE WHEN $2 THEN $3::uuid ELSE NULL END,
         CASE WHEN $4 THEN now() ELSE NULL END,
         CASE WHEN $4 THEN $3::uuid ELSE NULL END,
         CASE WHEN $5 THEN now() ELSE NULL END,
         CASE WHEN $5 THEN $3::uuid ELSE NULL END,
         now()
       )
       ON CONFLICT (rdo_id) DO UPDATE SET
         lancado_avanco_em = CASE
           WHEN $2 THEN COALESCE(rdo_planejamentos.lancado_avanco_em, now())
           ELSE NULL
         END,
         lancado_avanco_por_usuario_id = CASE WHEN $2 THEN $3::uuid ELSE NULL END,
         lancado_dht_em = CASE
           WHEN $4 THEN COALESCE(rdo_planejamentos.lancado_dht_em, now())
           ELSE NULL
         END,
         lancado_dht_por_usuario_id = CASE WHEN $4 THEN $3::uuid ELSE NULL END,
         arquivado_em = CASE
           WHEN $5 THEN COALESCE(rdo_planejamentos.arquivado_em, now())
           ELSE NULL
         END,
         arquivado_por_usuario_id = CASE WHEN $5 THEN $3::uuid ELSE NULL END,
         atualizado_em = now()`,
      [rdo.id, avanco, userId ?? null, dht, arquivado]
    );
  }

  async function save(rdo, options = {}) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `UPDATE rdos
         SET numero = $2,
             tipo = $3,
             status = $4,
             responsavel_lider_id = $5,
             observacao_priner = $6,
             emitido_em = $7,
             liberado_em = $8,
             liberado_por_usuario_id = $9,
             atualizado_em = now()
         WHERE id = $1
         RETURNING id`,
        [
          rdo.id,
          rdo.numero ?? null,
          rdo.tipo,
          rdo.status,
          rdo.responsavelLiderId ?? null,
          rdo.observacaoPriner ?? null,
          rdo.emitidoEm ?? null,
          rdo.liberadoEm ?? null,
          rdo.liberadoPorUsuarioId ?? null,
        ]
      );
      if (result.rowCount === 0) {
        throw new HttpError(404, "RDO_NAO_ENCONTRADO", "RDO nao encontrado.");
      }

      if (options.review) {
        await client.query(
          `INSERT INTO rdo_revisoes
             (rdo_id, revisor_usuario_id, decisao, observacao)
           VALUES ($1, $2, $3, $4)`,
          [rdo.id, options.actorUserId, options.review.decisao, options.review.observacao ?? null]
        );
      }

      if (rdo.planejamento || rdo.status === "ARQUIVADO") {
        await salvarPlanejamento(client, rdo, options.actorUserId);
      }

      const events = options.historyEvents ?? [options.historyEvent ?? "ATUALIZADO"];
      for (const event of events) {
        await incluirHistorico(client, rdo, event, options.actorUserId, options.details);
      }

      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return get(rdo.id);
  }

  async function emitir(id, emittedAt, userId) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `SELECT numero, status, emitido_por_usuario_id FROM rdos WHERE id = $1 FOR UPDATE`,
        [id]
      );
      const atual = result.rows[0];
      if (!atual || atual.emitido_por_usuario_id !== userId) {
        throw new HttpError(404, "RDO_NAO_ENCONTRADO", "RDO nao encontrado.");
      }
      assertNaoArquivado(atual);
      if (!["RASCUNHO", "DEVOLVIDO"].includes(atual.status)) {
        throw new HttpError(422, "EMISSAO_INVALIDA", "Somente RDO em RASCUNHO ou DEVOLVIDO pode ser emitido.");
      }

      // Revalida tudo sob o bloqueio da linha: o que foi lido antes da transacao pode ter mudado.
      assertProntoParaEmissao(await carregarRdo(client, id));

      let numero = atual.numero;
      if (!numero) {
        const ano = await client.query(
          `SELECT EXTRACT(YEAR FROM $1::timestamptz AT TIME ZONE 'America/Sao_Paulo')::int AS ano`,
          [emittedAt]
        );
        const sequencia = await client.query(
          `INSERT INTO rdo_numeracoes (ano, ultimo_numero)
           VALUES ($1, 1)
           ON CONFLICT (ano)
           DO UPDATE SET ultimo_numero = rdo_numeracoes.ultimo_numero + 1
           RETURNING ultimo_numero`,
          [ano.rows[0].ano]
        );
        numero = `RDO-${ano.rows[0].ano}-${String(sequencia.rows[0].ultimo_numero).padStart(6, "0")}`;
      }

      // Versao da emissao = emissoes anteriores + 1 (ou o maior PDF ja gerado + 1, o que for maior).
      const versaoResult = await client.query(
        `SELECT GREATEST(
           (SELECT count(*) FROM rdo_historicos WHERE rdo_id = $1 AND evento IN ('EMITIDO', 'REEMITIDO')),
           COALESCE((SELECT max(versao) FROM rdo_documentos WHERE rdo_id = $1), 0)
         )::int + 1 AS versao`,
        [id]
      );
      const versao = versaoResult.rows[0].versao;

      const event = atual.numero ? "REEMITIDO" : "EMITIDO";
      const updated = await client.query(
        `UPDATE rdos
         SET numero = $2,
             status = 'AGUARDANDO_RESPONSAVEL',
             emitido_em = COALESCE(emitido_em, $3),
             area_nome_snapshot = (SELECT nome FROM areas WHERE id = rdos.area_id),
             fiscal_nome_snapshot = (SELECT nome FROM fiscais WHERE id = rdos.fiscal_id),
             pacote_nome_snapshot = (SELECT nome FROM pacotes WHERE id = rdos.pacote_id),
             responsavel_lider_nome_snapshot = (SELECT nome FROM funcionarios WHERE id = rdos.responsavel_lider_id),
             atualizado_em = now()
         WHERE id = $1
         RETURNING id, numero, status`,
        [id, numero, emittedAt]
      );
      await client.query(
        `UPDATE rdo_equipes e
         SET matricula_snapshot = f.matricula,
             nome_snapshot = f.nome,
             cargo_nome_snapshot = c.nome,
             nivel_acesso_snapshot = f.nivel_acesso::text::nivel_acesso_equipe,
             incluido_em_versao = COALESCE(e.incluido_em_versao, $2),
             atualizado_em = now()
         FROM funcionarios f JOIN cargos c ON c.id = f.cargo_id
         WHERE e.rdo_id = $1 AND f.id = e.funcionario_id`,
        [id, versao]
      );
      for (const tabela of ["rdo_servicos", "rdo_itens_executados"]) {
        await client.query(
          `UPDATE ${tabela} SET incluido_em_versao = $2, atualizado_em = now()
           WHERE rdo_id = $1 AND incluido_em_versao IS NULL`,
          [id, versao]
        );
      }
      await incluirHistorico(client, updated.rows[0], event, userId, { versao });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return get(id);
  }

  async function createDraft({ tipo, responsavelLiderId, userId }) {
    const validLeader = await pool.query(
      `SELECT 1 FROM funcionarios f
       JOIN usuarios u ON u.funcionario_id = f.id AND u.perfil = 'RESPONSAVEL' AND u.ativo = TRUE
       WHERE f.id = $1 AND f.ativo = TRUE AND f.nivel_acesso = 'N3'`,
      [responsavelLiderId]
    );
    if (!validLeader.rowCount) throw new HttpError(422, "RESPONSAVEL_INVALIDO", "Responsável ativo não encontrado.");

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // O emitente e sempre um N2 ativo e entra na equipe como integrante obrigatorio.
      const emitente = await client.query(
        `SELECT f.id FROM usuarios u
         JOIN funcionarios f ON f.id = u.funcionario_id
         WHERE u.id = $1 AND u.perfil = 'EMITENTE' AND u.ativo AND f.ativo AND f.nivel_acesso = 'N2'`,
        [userId]
      );
      if (!emitente.rowCount) {
        throw new HttpError(422, "EMITENTE_INVALIDO", "Seu usuário precisa estar vinculado a um funcionário N2 ativo para criar RDO.");
      }
      const created = await client.query(
        `INSERT INTO rdos (tipo, responsavel_lider_id, emitido_por_usuario_id) VALUES ($1, $2, $3) RETURNING id`,
        [tipo, responsavelLiderId, userId]
      );
      const id = created.rows[0].id;
      await client.query(
        `INSERT INTO rdo_equipes (rdo_id, funcionario_id, obrigatorio) VALUES ($1, $2, TRUE)`,
        [id, emitente.rows[0].id]
      );
      await client.query(
        `INSERT INTO rdo_historicos (rdo_id, usuario_id, evento, detalhes) VALUES ($1, $2, 'CRIADO', '{}'::jsonb)`,
        [id, userId]
      );
      await client.query("COMMIT");
      return get(id);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }

  async function list(user) {
    return listarResumos(pool, user);
  }

  const COLUNAS_CABECALHO = {
    tipo: "tipo",
    dataServico: "data_servico",
    turno: "turno",
    inicioServicoEm: "inicio_servico_em",
    fimServicoEm: "fim_servico_em",
    climaManha: "clima_manha",
    climaTarde: "clima_tarde",
    climaNoite: "clima_noite",
    areaId: "area_id",
    fiscalId: "fiscal_id",
    pacoteId: "pacote_id",
    responsavelLiderId: "responsavel_lider_id",
    observacaoPriner: "observacao_priner",
    observacaoFiscalizacao: "observacao_fiscalizacao",
  };
  const CASTS = {
    tipo: "::tipo_rdo",
    turno: "::turno_rdo",
    dataServico: "::date",
    climaManha: "::clima_periodo",
    climaTarde: "::clima_periodo",
    climaNoite: "::clima_periodo",
  };
  const CADASTROS = { areaId: ["areas", "Área"], fiscalId: ["fiscais", "Fiscal"], pacoteId: ["pacotes", "Pacote"] };

  /**
   * Atualiza o cabecalho do RDO numa unica transacao, com a linha bloqueada.
   * Autorizacao e estado sao revalidados aqui, porque a leitura feita pela rota pode estar defasada.
   */
  async function atualizarCabecalho(id, campos, userId) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const lock = await client.query(
        `SELECT status, emitido_por_usuario_id FROM rdos WHERE id = $1 FOR UPDATE`,
        [id]
      );
      const linha = lock.rows[0];
      if (!linha || linha.emitido_por_usuario_id !== userId) {
        throw new HttpError(404, "RDO_NAO_ENCONTRADO", "RDO nao encontrado.");
      }
      assertNaoArquivado(linha);
      const atual = await carregarRdo(client, id);
      if ("tipo" in campos) assertAlteracaoTipo(atual, campos.tipo);
      assertEditavel(linha);

      const mudados = Object.keys(campos).filter((campo) => (atual[campo] ?? null) !== campos[campo]);
      if (mudados.length === 0) {
        await client.query("COMMIT");
        return atual;
      }
      const novo = { ...atual, ...campos };
      exigirValido(erroOrdemCabecalho(novo));

      for (const [campo, [tabela, rotulo]] of Object.entries(CADASTROS)) {
        if (mudados.includes(campo) && campos[campo]) {
          const existe = await client.query(`SELECT 1 FROM ${tabela} WHERE id = $1 AND ativo = TRUE`, [campos[campo]]);
          if (!existe.rowCount) throw new HttpError(422, "CADASTRO_INVALIDO", `${rotulo} não encontrado ou inativo.`);
        }
      }
      let novoLider = null;
      if (mudados.includes("responsavelLiderId")) {
        const lider = await client.query(
          `SELECT f.id, f.nome FROM funcionarios f
           JOIN usuarios u ON u.funcionario_id = f.id AND u.perfil = 'RESPONSAVEL' AND u.ativo = TRUE
           WHERE f.id = $1 AND f.ativo = TRUE AND f.nivel_acesso = 'N3'`,
          [campos.responsavelLiderId]
        );
        if (!lider.rowCount) throw new HttpError(422, "RESPONSAVEL_INVALIDO", "Responsável ativo não encontrado.");
        novoLider = lider.rows[0];
      }
      if (mudados.includes("tipo") && ehIsolamento(atual.tipo) !== ehIsolamento(campos.tipo) && atual.itens.length > 0) {
        throw new HttpError(409, "TIPO_COM_ITENS", "Remova os itens executados antes de trocar entre isolamento e pintura.");
      }

      const sets = [];
      const params = [id];
      for (const campo of mudados) {
        params.push(campos[campo]);
        const coluna = COLUNAS_CABECALHO[campo];
        const marcador = `$${params.length}`;
        sets.push(
          campo === "inicioServicoEm" || campo === "fimServicoEm"
            ? `${coluna} = ${marcador}::timestamp AT TIME ZONE 'America/Sao_Paulo'`
            : `${coluna} = ${marcador}${CASTS[campo] ?? ""}`
        );
      }
      await client.query(`UPDATE rdos SET ${sets.join(", ")}, atualizado_em = now() WHERE id = $1`, params);

      const ator = { id, status: linha.status, numero: atual.numero };
      await incluirHistorico(client, ator, "ATUALIZADO", userId, { tabela: "rdos", id, campos: mudados });
      if (novoLider && linha.status === "DEVOLVIDO") {
        await incluirHistorico(client, ator, "RESPONSAVEL_ALTERADO", userId, {
          anterior: { id: atual.responsavelLiderId, nome: atual.responsavelLiderNome },
          novo: { id: novoLider.id, nome: novoLider.nome },
        });
      }
      const atualizado = await carregarRdo(client, id);
      await client.query("COMMIT");
      return atualizado;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  return { get, save, proximoNumero, emitir, createDraft, list, atualizarCabecalho };
}
