import { HttpError } from "./httpErrors.js";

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

  return { get, save, proximoNumero };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asIso(value) {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

export function createPostgresRdoStore(pool) {
  async function get(id) {
    if (!UUID_PATTERN.test(String(id))) return null;

    const client = await pool.connect();
    try {
      await client.query("BEGIN READ ONLY");
      const result = await client.query(
        `SELECT id, numero, tipo, status, responsavel_lider_id,
            emitido_por_usuario_id, observacao_priner, emitido_em,
            liberado_em, liberado_por_usuario_id, atualizado_em
         FROM rdos
         WHERE id = $1`,
        [id]
      );
      const row = result.rows[0];
      if (!row) {
        await client.query("COMMIT");
        return null;
      }

      const [servicosResult, equipeResult, vistosResult, planejamentoResult, devolucaoResult] =
        await Promise.all([
          client.query(
            `SELECT id, numero_item
             FROM rdo_servicos
             WHERE rdo_id = $1
             ORDER BY numero_item`,
            [id]
          ),
          client.query(
            `SELECT id, funcionario_id, obrigatorio
             FROM rdo_equipes
             WHERE rdo_id = $1
             ORDER BY criado_em, id`,
            [id]
          ),
          client.query(
            `SELECT id, tipo_visto
             FROM rdo_vistos
             WHERE rdo_id = $1
             ORDER BY registrado_em, id`,
            [id]
          ),
          client.query(
            `SELECT lancado_avanco_em, lancado_avanco_por_usuario_id,
                lancado_dht_em, lancado_dht_por_usuario_id, arquivado_em,
                arquivado_por_usuario_id
             FROM rdo_planejamentos
             WHERE rdo_id = $1`,
            [id]
          ),
          client.query(
            `SELECT observacao
             FROM rdo_revisoes
             WHERE rdo_id = $1 AND decisao = 'DEVOLVIDO'
             ORDER BY ocorrido_em DESC
             LIMIT 1`,
            [id]
          ),
        ]);

      await client.query("COMMIT");
      const planejamento = planejamentoResult.rows[0] ?? {};
      return {
        id: row.id,
        numero: row.numero,
        tipo: row.tipo,
        status: row.status,
        responsavelLiderId: row.responsavel_lider_id,
        emitidoPorUsuarioId: row.emitido_por_usuario_id,
        observacaoPriner: row.observacao_priner,
        emitidoEm: asIso(row.emitido_em),
        liberadoEm: asIso(row.liberado_em),
        liberadoPorUsuarioId: row.liberado_por_usuario_id,
        atualizadoEm: asIso(row.atualizado_em),
        servicos: servicosResult.rows.map((servico) => ({
          id: servico.id,
          numeroItem: servico.numero_item,
        })),
        equipe: equipeResult.rows.map((integrante) => ({
          id: integrante.id,
          funcionarioId: integrante.funcionario_id,
          obrigatorio: integrante.obrigatorio,
        })),
        vistos: vistosResult.rows.map((visto) => ({
          id: visto.id,
          tipoVisto: visto.tipo_visto,
        })),
        planejamento: {
          lancadoAvanco: Boolean(planejamento.lancado_avanco_em),
          lancadoAvancoEm: asIso(planejamento.lancado_avanco_em),
          lancadoAvancoPorUsuarioId: planejamento.lancado_avanco_por_usuario_id ?? null,
          lancadoDht: Boolean(planejamento.lancado_dht_em),
          lancadoDhtEm: asIso(planejamento.lancado_dht_em),
          lancadoDhtPorUsuarioId: planejamento.lancado_dht_por_usuario_id ?? null,
          arquivadoEm: asIso(planejamento.arquivado_em),
          arquivadoPorUsuarioId: planejamento.arquivado_por_usuario_id ?? null,
        },
        ultimaDevolucao: devolucaoResult.rows[0]?.observacao ?? null,
      };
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

  async function incluirHistorico(client, rdo, evento, userId, detalhes = {}) {
    await client.query(
      `INSERT INTO rdo_historicos (rdo_id, usuario_id, evento, detalhes)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [
        rdo.id,
        userId ?? null,
        evento,
        JSON.stringify({ status: rdo.status, numero: rdo.numero, ...detalhes }),
      ]
    );
  }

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
        `SELECT numero, status
         FROM rdos
         WHERE id = $1
         FOR UPDATE`,
        [id]
      );
      const atual = result.rows[0];
      if (!atual) {
        throw new HttpError(404, "RDO_NAO_ENCONTRADO", "RDO nao encontrado.");
      }
      if (!["RASCUNHO", "DEVOLVIDO"].includes(atual.status)) {
        throw new HttpError(422, "EMISSAO_INVALIDA", "Somente RDO em RASCUNHO ou DEVOLVIDO pode ser emitido.");
      }

      let numero = atual.numero;
      if (!numero) {
        const ano = emittedAt.getFullYear();
        const sequencia = await client.query(
          `INSERT INTO rdo_numeracoes (ano, ultimo_numero)
           VALUES ($1, 1)
           ON CONFLICT (ano)
           DO UPDATE SET ultimo_numero = rdo_numeracoes.ultimo_numero + 1
           RETURNING ultimo_numero`,
          [ano]
        );
        numero = `RDO-${ano}-${String(sequencia.rows[0].ultimo_numero).padStart(6, "0")}`;
      }

      const event = atual.numero ? "REEMITIDO" : "EMITIDO";
      const updated = await client.query(
        `UPDATE rdos
         SET numero = $2,
             status = 'AGUARDANDO_RESPONSAVEL',
             emitido_em = $3,
             atualizado_em = now()
         WHERE id = $1
         RETURNING id, numero, status`,
        [id, numero, emittedAt]
      );
      await incluirHistorico(client, updated.rows[0], event, userId);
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
    const validLeader = await pool.query(`SELECT 1 FROM funcionarios f JOIN usuarios u ON u.funcionario_id=f.id AND u.perfil='RESPONSAVEL' AND u.ativo=TRUE WHERE f.id=$1 AND f.ativo=TRUE`, [responsavelLiderId]);
    if (!validLeader.rowCount) throw new HttpError(422, "RESPONSAVEL_INVALIDO", "Responsável ativo não encontrado.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const created = await client.query(`INSERT INTO rdos (tipo,responsavel_lider_id,emitido_por_usuario_id) VALUES ($1,$2,$3) RETURNING id`, [tipo,responsavelLiderId,userId]);
      const id = created.rows[0].id;
      await client.query("INSERT INTO rdo_historicos (rdo_id,usuario_id,evento,detalhes) VALUES ($1,$2,'CRIADO','{}'::jsonb)", [id,userId]);
      await client.query("COMMIT");
      return get(id);
    } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
  }

  async function list(user) {
    let result;
    if (user.perfil === "ADMINISTRADOR") result = await pool.query("SELECT id FROM rdos ORDER BY criado_em DESC");
    else if (user.perfil === "EMITENTE") result = await pool.query("SELECT id FROM rdos WHERE emitido_por_usuario_id=$1 ORDER BY criado_em DESC", [user.id]);
    else if (user.perfil === "RESPONSAVEL") result = await pool.query("SELECT id FROM rdos WHERE responsavel_lider_id=$1 ORDER BY criado_em DESC", [user.funcionarioId]);
    else result = await pool.query("SELECT id FROM rdos WHERE status IN ('LIBERADO','ARQUIVADO') ORDER BY data_servico DESC NULLS LAST,criado_em DESC");
    return Promise.all(result.rows.map((row) => get(row.id)));
  }

  return { get, save, proximoNumero, emitir, createDraft, list };
}
