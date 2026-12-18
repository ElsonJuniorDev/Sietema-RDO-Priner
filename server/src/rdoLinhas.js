import { MAX_LINHAS, ehUuid, errosEtapasItem, errosOrdemPt, erroOrdemEquipe, exigirValido } from "./campos.js";
import { HttpError } from "./httpErrors.js";
import { registrarHistorico } from "./rdoHistorico.js";
import { carregarRdo } from "./rdoLeitura.js";
import { assertEditavel } from "./rdoValidacoes.js";

const TS = "ts";

const COLUNAS_SERVICO = {
  rec: { coluna: "rec" },
  tag: { coluna: "tag" },
  numeroPt: { coluna: "numero_pt" },
  ptSolicitadaEm: { coluna: "pt_solicitada_em", cast: TS },
  ptLiberadaEm: { coluna: "pt_liberada_em", cast: TS },
  ptEncerradaEm: { coluna: "pt_encerrada_em", cast: TS },
  observacao: { coluna: "observacao" },
};

const COLUNAS_EQUIPE = {
  entradaEm: { coluna: "entrada_em", cast: TS },
  saidaEm: { coluna: "saida_em", cast: TS },
};

const COLUNAS_ITEM = {
  servicoId: { coluna: "rdo_servico_id" },
  cml: { coluna: "cml" },
  remocao: { coluna: "remocao" },
  recomposicaoIsolamento: { coluna: "recomposicao_isolamento" },
  recomposicaoFunilaria: { coluna: "recomposicao_funilaria" },
  tratamento: { coluna: "tratamento" },
  fundoIntermediaria: { coluna: "fundo_intermediaria" },
  acabamento: { coluna: "acabamento" },
  larguraMm: { coluna: "largura_mm" },
  alturaMm: { coluna: "altura_mm" },
  situacao: { coluna: "situacao", cast: "::situacao_item" },
  escopoInicial: { coluna: "escopo_inicial" },
  abrangencia: { coluna: "abrangencia" },
  observacao: { coluna: "observacao" },
};

const naoEncontrado = (rotulo) => new HttpError(404, "LINHA_NAO_ENCONTRADA", `${rotulo} nao encontrado neste RDO.`);

function sqlValor(mapa, campo, marcador) {
  const { cast } = mapa[campo];
  if (cast === TS) return `${marcador}::timestamp AT TIME ZONE 'America/Sao_Paulo'`;
  return `${marcador}${cast ?? ""}`;
}

/** Monta "col = $n, ..." acrescentando os valores a `params`. Colunas vem sempre de listas fixas. */
function montarSet(mapa, valores, params) {
  return Object.entries(valores)
    .map(([campo, valor]) => {
      params.push(valor);
      return `${mapa[campo].coluna} = ${sqlValor(mapa, campo, `$${params.length}`)}`;
    })
    .join(", ");
}

function montarInsert(mapa, valores, params) {
  const colunas = [];
  const marcadores = [];
  for (const [campo, valor] of Object.entries(valores)) {
    params.push(valor);
    colunas.push(mapa[campo].coluna);
    marcadores.push(sqlValor(mapa, campo, `$${params.length}`));
  }
  return { colunas, marcadores };
}

const mudancas = (atual, valores) => Object.keys(valores).filter((campo) => (atual[campo] ?? null) !== valores[campo]);

const pegar = (valores, campos) => Object.fromEntries(campos.map((campo) => [campo, valores[campo]]));

export function createLinhasStore(pool) {
  /**
   * Executa `fn` numa transacao com o RDO bloqueado. Revalida dono e estado dentro da transacao:
   * somente o emitente dono edita, e somente em RASCUNHO ou DEVOLVIDO.
   */
  async function transacao(rdoId, userId, fn) {
    if (!ehUuid(rdoId)) throw new HttpError(404, "RDO_NAO_ENCONTRADO", "RDO nao encontrado.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const lock = await client.query(
        `SELECT id, tipo, status, numero, emitido_por_usuario_id FROM rdos WHERE id = $1 FOR UPDATE`,
        [rdoId]
      );
      const rdo = lock.rows[0];
      if (!rdo || rdo.emitido_por_usuario_id !== userId) {
        throw new HttpError(404, "RDO_NAO_ENCONTRADO", "RDO nao encontrado.");
      }
      assertEditavel(rdo);
      const contexto = {
        client,
        rdo,
        userId,
        atual: () => carregarRdo(client, rdoId),
        registrar: (detalhes) => registrarHistorico(client, rdo, "ATUALIZADO", userId, detalhes),
      };
      const alterou = await fn(contexto);
      if (alterou !== false) {
        await client.query("UPDATE rdos SET atualizado_em = now() WHERE id = $1", [rdoId]);
      }
      const resultado = await carregarRdo(client, rdoId);
      await client.query("COMMIT");
      return resultado;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async function proximoNumero(client, tabela, rdoId) {
    const result = await client.query(`SELECT COALESCE(max(numero_item), 0) + 1 AS proximo FROM ${tabela} WHERE rdo_id = $1`, [rdoId]);
    const proximo = result.rows[0].proximo;
    if (proximo > MAX_LINHAS) throw new HttpError(422, "LIMITE_DE_LINHAS", `Limite de ${MAX_LINHAS} linhas atingido.`);
    return proximo;
  }

  // Apos excluir uma linha ainda nao emitida, fecha a lacuna renumerando somente linhas tambem nao emitidas.
  // Duas etapas porque (rdo_id, numero_item) e unico e nao adiavel.
  async function renumerar(client, tabela, rdoId, removido) {
    await client.query(
      `UPDATE ${tabela} SET numero_item = numero_item + 10000
       WHERE rdo_id = $1 AND numero_item > $2 AND incluido_em_versao IS NULL`,
      [rdoId, removido]
    );
    await client.query(`UPDATE ${tabela} SET numero_item = numero_item - 10001 WHERE rdo_id = $1 AND numero_item > 10000`, [rdoId]);
  }

  async function servicoDoRdo(client, rdoId, servicoId) {
    if (!ehUuid(servicoId)) throw naoEncontrado("Serviço");
    const atual = (await carregarRdo(client, rdoId)).servicos.find((s) => s.id === servicoId);
    if (!atual) throw naoEncontrado("Serviço");
    return atual;
  }

  // ---------------------------------------------------------------- serviços

  const adicionarServico = (rdoId, userId, valores) =>
    transacao(rdoId, userId, async ({ client, registrar }) => {
      exigirValido(errosOrdemPt(valores));
      const numeroItem = await proximoNumero(client, "rdo_servicos", rdoId);
      const params = [rdoId, numeroItem];
      const { colunas, marcadores } = montarInsert(COLUNAS_SERVICO, valores, params);
      const inserido = await client.query(
        `INSERT INTO rdo_servicos (rdo_id, numero_item${colunas.map((c) => `, ${c}`).join("")})
         VALUES ($1, $2${marcadores.map((m) => `, ${m}`).join("")}) RETURNING id`,
        params
      );
      await registrar({ tabela: "rdo_servicos", id: inserido.rows[0].id, acao: "INCLUIDA", numeroItem, campos: Object.keys(valores) });
    });

  const atualizarServico = (rdoId, userId, servicoId, valores) =>
    transacao(rdoId, userId, async ({ client, registrar }) => {
      const atual = await servicoDoRdo(client, rdoId, servicoId);
      const mudados = mudancas(atual, valores);
      if (!mudados.length) return false;
      const alterados = pegar(valores, mudados);
      exigirValido(errosOrdemPt({ ...atual, ...alterados }));
      if ("tag" in alterados) {
        const itens = await client.query("SELECT 1 FROM rdo_itens_executados WHERE rdo_servico_id = $1 LIMIT 1", [servicoId]);
        if (!alterados.tag && itens.rowCount) {
          throw new HttpError(422, "TAG_EM_USO", "O TAG não pode ser removido enquanto houver itens executados neste serviço.");
        }
      }
      const params = [servicoId];
      await client.query(
        `UPDATE rdo_servicos SET ${montarSet(COLUNAS_SERVICO, alterados, params)}, atualizado_em = now() WHERE id = $1`,
        params
      );
      if (alterados.tag) {
        // identificacao_equipamento copia o TAG do servico (decisao 13).
        await client.query(
          `UPDATE rdo_itens_executados SET identificacao_equipamento = $2, atualizado_em = now() WHERE rdo_servico_id = $1`,
          [servicoId, alterados.tag]
        );
      }
      await registrar({ tabela: "rdo_servicos", id: servicoId, acao: "ALTERADA", numeroItem: atual.numeroItem, campos: mudados });
    });

  const excluirServico = (rdoId, userId, servicoId) =>
    transacao(rdoId, userId, async ({ client, registrar }) => {
      const atual = await servicoDoRdo(client, rdoId, servicoId);
      if (atual.emitido) throw new HttpError(409, "LINHA_EMITIDA", "Serviço já emitido não pode ser excluído.");
      const itens = await client.query("SELECT 1 FROM rdo_itens_executados WHERE rdo_servico_id = $1 LIMIT 1", [servicoId]);
      if (itens.rowCount) throw new HttpError(409, "SERVICO_COM_ITENS", "Exclua os itens executados deste serviço antes de excluí-lo.");
      await client.query("DELETE FROM rdo_servicos WHERE id = $1", [servicoId]);
      await renumerar(client, "rdo_servicos", rdoId, atual.numeroItem);
      await registrar({ tabela: "rdo_servicos", id: servicoId, acao: "EXCLUIDA", numeroItem: atual.numeroItem });
    });

  // ------------------------------------------------------------------ equipe

  async function integranteDoRdo(client, rdoId, equipeId) {
    if (!ehUuid(equipeId)) throw naoEncontrado("Integrante");
    const atual = (await carregarRdo(client, rdoId)).equipe.find((e) => e.id === equipeId);
    if (!atual) throw naoEncontrado("Integrante");
    return atual;
  }

  const adicionarEquipe = (rdoId, userId, funcionarioId, valores) =>
    transacao(rdoId, userId, async ({ client, registrar }) => {
      exigirValido(erroOrdemEquipe(valores));
      const funcionario = await client.query(
        `SELECT id, nome FROM funcionarios WHERE id = $1 AND ativo = TRUE AND nivel_acesso IN ('N1', 'N2')`,
        [funcionarioId]
      );
      if (!funcionario.rowCount) {
        throw new HttpError(422, "FUNCIONARIO_INVALIDO", "Funcionário não encontrado, inativo ou N3 (o N3 não integra a equipe).");
      }
      const duplicado = await client.query("SELECT 1 FROM rdo_equipes WHERE rdo_id = $1 AND funcionario_id = $2", [rdoId, funcionarioId]);
      if (duplicado.rowCount) throw new HttpError(409, "FUNCIONARIO_JA_NA_EQUIPE", "Este funcionário já está na equipe.");
      const params = [rdoId, funcionarioId];
      const { colunas, marcadores } = montarInsert(COLUNAS_EQUIPE, valores, params);
      const inserido = await client.query(
        `INSERT INTO rdo_equipes (rdo_id, funcionario_id${colunas.map((c) => `, ${c}`).join("")})
         VALUES ($1, $2${marcadores.map((m) => `, ${m}`).join("")}) RETURNING id`,
        params
      );
      await registrar({ tabela: "rdo_equipes", id: inserido.rows[0].id, acao: "INCLUIDA", funcionarioId, campos: Object.keys(valores) });
    });

  const atualizarEquipe = (rdoId, userId, equipeId, valores) =>
    transacao(rdoId, userId, async ({ client, registrar }) => {
      const atual = await integranteDoRdo(client, rdoId, equipeId);
      const mudados = mudancas(atual, valores);
      if (!mudados.length) return false;
      const alterados = pegar(valores, mudados);
      exigirValido(erroOrdemEquipe({ ...atual, ...alterados }));
      const params = [equipeId];
      await client.query(
        `UPDATE rdo_equipes SET ${montarSet(COLUNAS_EQUIPE, alterados, params)}, atualizado_em = now() WHERE id = $1`,
        params
      );
      await registrar({ tabela: "rdo_equipes", id: equipeId, acao: "ALTERADA", funcionarioId: atual.funcionarioId, campos: mudados });
    });

  const excluirEquipe = (rdoId, userId, equipeId) =>
    transacao(rdoId, userId, async ({ client, registrar }) => {
      const atual = await integranteDoRdo(client, rdoId, equipeId);
      if (atual.obrigatorio) throw new HttpError(409, "EQUIPE_OBRIGATORIA", "O emitente não pode ser removido da equipe.");
      if (atual.emitido) throw new HttpError(409, "LINHA_EMITIDA", "Integrante já emitido não pode ser excluído.");
      await client.query("DELETE FROM rdo_equipes WHERE id = $1", [equipeId]);
      await registrar({ tabela: "rdo_equipes", id: equipeId, acao: "EXCLUIDA", funcionarioId: atual.funcionarioId });
    });

  /** Substitui os vinculos da pessoa com serviços e PTs. Vinculos nao sao versionados. */
  const definirVinculos = (rdoId, userId, equipeId, vinculos) =>
    transacao(rdoId, userId, async ({ client, registrar, atual: carregar }) => {
      const rdo = await carregar();
      const integrante = rdo.equipe.find((e) => e.id === equipeId);
      if (!integrante) throw naoEncontrado("Integrante");
      const ids = new Set();
      for (const vinculo of vinculos) {
        if (!rdo.servicos.some((s) => s.id === vinculo.servicoId)) {
          throw new HttpError(422, "SERVICO_INVALIDO", "Todos os serviços vinculados devem pertencer a este RDO.");
        }
        if (ids.has(vinculo.servicoId)) throw new HttpError(422, "SERVICO_DUPLICADO", "Serviço repetido nos vínculos.");
        ids.add(vinculo.servicoId);
      }
      await client.query("DELETE FROM rdo_equipe_servicos WHERE rdo_equipe_id = $1", [equipeId]);
      for (const vinculo of vinculos) {
        await client.query(
          `INSERT INTO rdo_equipe_servicos (rdo_equipe_id, rdo_servico_id, emitente_pt) VALUES ($1, $2, $3)`,
          [equipeId, vinculo.servicoId, vinculo.emitentePt]
        );
      }
      await registrar({
        tabela: "rdo_equipe_servicos",
        acao: "SUBSTITUIDOS",
        equipeId,
        servicos: vinculos.map((v) => ({ servicoId: v.servicoId, emitentePt: v.emitentePt })),
      });
    });

  // ------------------------------------------------------------------- itens

  async function itemDoRdo(client, rdoId, itemId) {
    if (!ehUuid(itemId)) throw naoEncontrado("Item");
    const atual = (await carregarRdo(client, rdoId)).itens.find((i) => i.id === itemId);
    if (!atual) throw naoEncontrado("Item");
    return atual;
  }

  const adicionarItem = (rdoId, userId, valores) =>
    transacao(rdoId, userId, async ({ client, rdo, registrar }) => {
      if (!valores.servicoId) throw new HttpError(422, "DADOS_INVALIDOS", "Serviço: obrigatório.");
      const servico = await servicoDoRdo(client, rdoId, valores.servicoId);
      if (!servico.tag) throw new HttpError(422, "SERVICO_SEM_TAG", "Informe o TAG do serviço antes de incluir itens executados.");
      exigirValido(errosEtapasItem(rdo.tipo, valores));
      const numeroItem = await proximoNumero(client, "rdo_itens_executados", rdoId);
      const params = [rdoId, numeroItem, servico.tag];
      const { colunas, marcadores } = montarInsert(COLUNAS_ITEM, valores, params);
      const inserido = await client.query(
        `INSERT INTO rdo_itens_executados (rdo_id, numero_item, identificacao_equipamento${colunas.map((c) => `, ${c}`).join("")})
         VALUES ($1, $2, $3${marcadores.map((m) => `, ${m}`).join("")}) RETURNING id`,
        params
      );
      await registrar({ tabela: "rdo_itens_executados", id: inserido.rows[0].id, acao: "INCLUIDO", numeroItem, campos: Object.keys(valores) });
    });

  const atualizarItem = (rdoId, userId, itemId, valores) =>
    transacao(rdoId, userId, async ({ client, rdo, registrar }) => {
      const atual = await itemDoRdo(client, rdoId, itemId);
      const mudados = mudancas(atual, valores);
      if (!mudados.length) return false;
      const alterados = pegar(valores, mudados);
      exigirValido(errosEtapasItem(rdo.tipo, { ...atual, ...alterados }));
      let identificacao = null;
      if ("servicoId" in alterados) {
        if (!alterados.servicoId) throw new HttpError(422, "DADOS_INVALIDOS", "Serviço: obrigatório.");
        const servico = await servicoDoRdo(client, rdoId, alterados.servicoId);
        if (!servico.tag) throw new HttpError(422, "SERVICO_SEM_TAG", "Informe o TAG do serviço antes de vincular itens a ele.");
        identificacao = servico.tag;
      }
      const params = [itemId];
      let sets = montarSet(COLUNAS_ITEM, alterados, params);
      if (identificacao) {
        params.push(identificacao);
        sets += `, identificacao_equipamento = $${params.length}`;
      }
      await client.query(`UPDATE rdo_itens_executados SET ${sets}, atualizado_em = now() WHERE id = $1`, params);
      await registrar({ tabela: "rdo_itens_executados", id: itemId, acao: "ALTERADO", numeroItem: atual.numeroItem, campos: mudados });
    });

  const excluirItem = (rdoId, userId, itemId) =>
    transacao(rdoId, userId, async ({ client, registrar }) => {
      const atual = await itemDoRdo(client, rdoId, itemId);
      if (atual.emitido) throw new HttpError(409, "LINHA_EMITIDA", "Item já emitido não pode ser excluído.");
      await client.query("DELETE FROM rdo_itens_executados WHERE id = $1", [itemId]);
      await renumerar(client, "rdo_itens_executados", rdoId, atual.numeroItem);
      await registrar({ tabela: "rdo_itens_executados", id: itemId, acao: "EXCLUIDO", numeroItem: atual.numeroItem });
    });

  // ------------------------------------------------------------------ vistos

  /** No maximo um visto por tipo: escolher outro do mesmo tipo substitui o anterior. */
  const definirVisto = (rdoId, userId, vistoCadastradoId) =>
    transacao(rdoId, userId, async ({ client, registrar }) => {
      const visto = await client.query(
        `SELECT id, tipo_visto, nome_responsavel FROM vistos_cadastrados WHERE id = $1 AND ativo = TRUE`,
        [vistoCadastradoId]
      );
      if (!visto.rowCount) throw new HttpError(422, "VISTO_INVALIDO", "Visto não encontrado ou inativo.");
      const { tipo_visto: tipoVisto, nome_responsavel: nome } = visto.rows[0];
      const atual = await client.query("SELECT visto_cadastrado_id FROM rdo_vistos WHERE rdo_id = $1 AND tipo_visto = $2", [rdoId, tipoVisto]);
      if (atual.rows[0]?.visto_cadastrado_id === vistoCadastradoId) return false;
      await client.query(
        `INSERT INTO rdo_vistos (rdo_id, visto_cadastrado_id, tipo_visto, nome_responsavel_snapshot, registrado_por_usuario_id)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (rdo_id, tipo_visto) DO UPDATE SET
           visto_cadastrado_id = EXCLUDED.visto_cadastrado_id,
           nome_responsavel_snapshot = EXCLUDED.nome_responsavel_snapshot,
           registrado_por_usuario_id = EXCLUDED.registrado_por_usuario_id,
           registrado_em = now()`,
        [rdoId, vistoCadastradoId, tipoVisto, nome, userId]
      );
      await registrar({ tabela: "rdo_vistos", acao: atual.rowCount ? "SUBSTITUIDO" : "INCLUIDO", tipoVisto, vistoCadastradoId });
    });

  const removerVisto = (rdoId, userId, tipoVisto) =>
    transacao(rdoId, userId, async ({ client, registrar }) => {
      const removido = await client.query("DELETE FROM rdo_vistos WHERE rdo_id = $1 AND tipo_visto = $2 RETURNING id", [rdoId, tipoVisto]);
      if (!removido.rowCount) throw naoEncontrado("Visto");
      await registrar({ tabela: "rdo_vistos", id: removido.rows[0].id, acao: "REMOVIDO", tipoVisto });
    });

  return {
    adicionarServico,
    atualizarServico,
    excluirServico,
    adicionarEquipe,
    atualizarEquipe,
    excluirEquipe,
    definirVinculos,
    adicionarItem,
    atualizarItem,
    excluirItem,
    definirVisto,
    removerVisto,
  };
}
