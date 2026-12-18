import { ehUuid } from "./campos.js";
import { pendenciasProntidao } from "./rdoValidacoes.js";

const iso = (valor) => (valor == null ? null : valor instanceof Date ? valor.toISOString() : String(valor));

// Horarios sao exibidos e recebidos como horario local de Sao Paulo (AAAA-MM-DDTHH:MM).
const local = (coluna) => `to_char(${coluna} AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI')`;

/**
 * Carrega um RDO completo usando qualquer objeto com .query (pool ou client de transacao).
 * As consultas rodam em sequencia para poder usar o mesmo client dentro de uma transacao.
 */
export async function carregarRdo(db, id) {
  if (!ehUuid(id)) return null;
  const cabecalho = await db.query(
    `SELECT r.id, r.numero, r.disciplina, r.tipo, r.status, r.turno,
            to_char(r.data_servico, 'YYYY-MM-DD') AS data_servico,
            ${local("r.inicio_servico_em")} AS inicio_servico_em,
            ${local("r.fim_servico_em")} AS fim_servico_em,
            r.clima_manha, r.clima_tarde, r.clima_noite,
            r.area_id, r.fiscal_id, r.pacote_id, r.responsavel_lider_id, r.emitido_por_usuario_id,
            r.observacao_priner, r.observacao_fiscalizacao,
            r.emitido_em, r.liberado_em, r.liberado_por_usuario_id, r.atualizado_em,
            a.nome AS area_nome, a.ativo AS area_ativa,
            fi.nome AS fiscal_nome, fi.ativo AS fiscal_ativo,
            p.nome AS pacote_nome, p.ativo AS pacote_ativo,
            l.nome AS lider_nome,
            (l.id IS NOT NULL AND l.ativo AND l.nivel_acesso = 'N3' AND EXISTS (
               SELECT 1 FROM usuarios u
               WHERE u.funcionario_id = l.id AND u.perfil = 'RESPONSAVEL' AND u.ativo
            )) AS responsavel_valido
     FROM rdos r
     LEFT JOIN areas a ON a.id = r.area_id
     LEFT JOIN fiscais fi ON fi.id = r.fiscal_id
     LEFT JOIN pacotes p ON p.id = r.pacote_id
     LEFT JOIN funcionarios l ON l.id = r.responsavel_lider_id
     WHERE r.id = $1`,
    [id]
  );
  const row = cabecalho.rows[0];
  if (!row) return null;

  const servicos = await db.query(
    `SELECT s.id, s.numero_item, s.rec, s.tag, s.numero_pt, s.observacao, s.incluido_em_versao,
            ${local("s.pt_solicitada_em")} AS pt_solicitada_em,
            ${local("s.pt_liberada_em")} AS pt_liberada_em,
            ${local("s.pt_encerrada_em")} AS pt_encerrada_em,
            (SELECT count(*)::int FROM rdo_equipe_servicos es WHERE es.rdo_servico_id = s.id) AS efetivo
     FROM rdo_servicos s WHERE s.rdo_id = $1 ORDER BY s.numero_item`,
    [id]
  );
  const equipe = await db.query(
    `SELECT e.id, e.funcionario_id, e.obrigatorio, e.incluido_em_versao,
            COALESCE(e.matricula_snapshot, f.matricula) AS matricula,
            COALESCE(e.nome_snapshot, f.nome) AS nome,
            COALESCE(e.cargo_nome_snapshot, c.nome) AS cargo,
            COALESCE(e.nivel_acesso_snapshot::text, f.nivel_acesso::text) AS nivel_acesso,
            ${local("e.entrada_em")} AS entrada_em,
            ${local("e.saida_em")} AS saida_em
     FROM rdo_equipes e
     JOIN funcionarios f ON f.id = e.funcionario_id
     JOIN cargos c ON c.id = f.cargo_id
     WHERE e.rdo_id = $1
     ORDER BY e.obrigatorio DESC, e.criado_em, e.id`,
    [id]
  );
  const vinculos = await db.query(
    `SELECT es.rdo_equipe_id, es.rdo_servico_id, es.emitente_pt
     FROM rdo_equipe_servicos es
     JOIN rdo_equipes e ON e.id = es.rdo_equipe_id
     WHERE e.rdo_id = $1`,
    [id]
  );
  const itens = await db.query(
    `SELECT i.id, i.rdo_servico_id, i.numero_item, i.identificacao_equipamento, i.cml,
            i.remocao, i.recomposicao_isolamento, i.recomposicao_funilaria,
            i.tratamento, i.fundo_intermediaria, i.acabamento,
            i.largura_mm::float8 AS largura_mm, i.altura_mm::float8 AS altura_mm,
            i.situacao, i.escopo_inicial, i.abrangencia, i.observacao, i.incluido_em_versao
     FROM rdo_itens_executados i WHERE i.rdo_id = $1 ORDER BY i.numero_item`,
    [id]
  );
  const vistos = await db.query(
    `SELECT v.id, v.visto_cadastrado_id, v.tipo_visto, v.nome_responsavel_snapshot
     FROM rdo_vistos v WHERE v.rdo_id = $1 ORDER BY v.registrado_em, v.id`,
    [id]
  );
  const planejamento = await db.query(
    `SELECT lancado_avanco_em, lancado_avanco_por_usuario_id, lancado_dht_em,
            lancado_dht_por_usuario_id, arquivado_em, arquivado_por_usuario_id
     FROM rdo_planejamentos WHERE rdo_id = $1`,
    [id]
  );
  const devolucao = await db.query(
    `SELECT observacao FROM rdo_revisoes
     WHERE rdo_id = $1 AND decisao = 'DEVOLVIDO' ORDER BY ocorrido_em DESC LIMIT 1`,
    [id]
  );

  const plan = planejamento.rows[0] ?? {};
  const rdo = {
    id: row.id,
    numero: row.numero,
    disciplina: row.disciplina,
    tipo: row.tipo,
    status: row.status,
    dataServico: row.data_servico,
    turno: row.turno,
    inicioServicoEm: row.inicio_servico_em,
    fimServicoEm: row.fim_servico_em,
    climaManha: row.clima_manha,
    climaTarde: row.clima_tarde,
    climaNoite: row.clima_noite,
    areaId: row.area_id,
    areaNome: row.area_nome,
    areaAtiva: row.area_id ? row.area_ativa : null,
    fiscalId: row.fiscal_id,
    fiscalNome: row.fiscal_nome,
    fiscalAtivo: row.fiscal_id ? row.fiscal_ativo : null,
    pacoteId: row.pacote_id,
    pacoteNome: row.pacote_nome,
    pacoteAtivo: row.pacote_id ? row.pacote_ativo : null,
    responsavelLiderId: row.responsavel_lider_id,
    responsavelLiderNome: row.lider_nome,
    responsavelValido: row.responsavel_lider_id ? row.responsavel_valido : null,
    emitidoPorUsuarioId: row.emitido_por_usuario_id,
    observacaoPriner: row.observacao_priner,
    observacaoFiscalizacao: row.observacao_fiscalizacao,
    emitidoEm: iso(row.emitido_em),
    liberadoEm: iso(row.liberado_em),
    liberadoPorUsuarioId: row.liberado_por_usuario_id,
    atualizadoEm: iso(row.atualizado_em),
    servicos: servicos.rows.map((s) => ({
      id: s.id,
      numeroItem: s.numero_item,
      rec: s.rec,
      tag: s.tag,
      numeroPt: s.numero_pt,
      ptSolicitadaEm: s.pt_solicitada_em,
      ptLiberadaEm: s.pt_liberada_em,
      ptEncerradaEm: s.pt_encerrada_em,
      observacao: s.observacao,
      efetivo: s.efetivo,
      emitido: s.incluido_em_versao != null,
    })),
    equipe: equipe.rows.map((e) => ({
      id: e.id,
      funcionarioId: e.funcionario_id,
      matricula: e.matricula,
      nome: e.nome,
      cargo: e.cargo,
      nivelAcesso: e.nivel_acesso,
      entradaEm: e.entrada_em,
      saidaEm: e.saida_em,
      obrigatorio: e.obrigatorio,
      emitido: e.incluido_em_versao != null,
      servicos: vinculos.rows
        .filter((v) => v.rdo_equipe_id === e.id)
        .map((v) => ({ servicoId: v.rdo_servico_id, emitentePt: v.emitente_pt })),
    })),
    itens: itens.rows.map((i) => ({
      id: i.id,
      servicoId: i.rdo_servico_id,
      numeroItem: i.numero_item,
      identificacaoEquipamento: i.identificacao_equipamento,
      cml: i.cml,
      remocao: i.remocao,
      recomposicaoIsolamento: i.recomposicao_isolamento,
      recomposicaoFunilaria: i.recomposicao_funilaria,
      tratamento: i.tratamento,
      fundoIntermediaria: i.fundo_intermediaria,
      acabamento: i.acabamento,
      larguraMm: i.largura_mm,
      alturaMm: i.altura_mm,
      situacao: i.situacao,
      escopoInicial: i.escopo_inicial,
      abrangencia: i.abrangencia,
      observacao: i.observacao,
      emitido: i.incluido_em_versao != null,
    })),
    vistos: vistos.rows.map((v) => ({
      id: v.id,
      vistoCadastradoId: v.visto_cadastrado_id,
      tipoVisto: v.tipo_visto,
      nomeResponsavel: v.nome_responsavel_snapshot,
    })),
    planejamento: {
      lancadoAvanco: Boolean(plan.lancado_avanco_em),
      lancadoAvancoEm: iso(plan.lancado_avanco_em),
      lancadoAvancoPorUsuarioId: plan.lancado_avanco_por_usuario_id ?? null,
      lancadoDht: Boolean(plan.lancado_dht_em),
      lancadoDhtEm: iso(plan.lancado_dht_em),
      lancadoDhtPorUsuarioId: plan.lancado_dht_por_usuario_id ?? null,
      arquivadoEm: iso(plan.arquivado_em),
      arquivadoPorUsuarioId: plan.arquivado_por_usuario_id ?? null,
    },
    ultimaDevolucao: devolucao.rows[0]?.observacao ?? null,
  };
  rdo.pendenciasEmissao = pendenciasProntidao(rdo);
  return rdo;
}

/** Regra unica de visibilidade, espelhada por podeAcessar em rdoRoutes.js. */
export function filtroVisibilidade(usuario) {
  switch (usuario.perfil) {
    case "ADMINISTRADOR":
      return { where: "TRUE", params: [] };
    case "EMITENTE":
      return { where: "r.emitido_por_usuario_id = $1", params: [usuario.id] };
    case "RESPONSAVEL":
      return { where: "r.responsavel_lider_id = $1 AND r.status <> 'RASCUNHO'", params: [usuario.funcionarioId] };
    case "PLANEJAMENTO":
      return { where: "r.status IN ('LIBERADO', 'ARQUIVADO')", params: [] };
    default:
      return { where: "FALSE", params: [] };
  }
}

export async function listarResumos(db, usuario) {
  const { where, params } = filtroVisibilidade(usuario);
  const result = await db.query(
    `SELECT r.id, r.numero, r.tipo, r.status, r.responsavel_lider_id, r.emitido_por_usuario_id,
            to_char(r.data_servico, 'YYYY-MM-DD') AS data_servico, a.nome AS area_nome, r.atualizado_em
     FROM rdos r LEFT JOIN areas a ON a.id = r.area_id
     WHERE ${where}
     ORDER BY r.criado_em DESC`,
    params
  );
  return result.rows.map((row) => ({
    id: row.id,
    numero: row.numero,
    tipo: row.tipo,
    status: row.status,
    responsavelLiderId: row.responsavel_lider_id,
    emitidoPorUsuarioId: row.emitido_por_usuario_id,
    dataServico: row.data_servico,
    areaNome: row.area_nome,
    atualizadoEm: iso(row.atualizado_em),
  }));
}
