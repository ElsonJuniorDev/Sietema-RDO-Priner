import { HttpError } from "./httpErrors.js";
import { erroOrdemCabecalho, erroOrdemEquipe, errosEtapasItem, errosOrdemPt } from "./campos.js";

export const ERRO_MINIMO_SERVICO = "Falta pelo menos 1 servico.";
export const ERRO_MINIMO_EQUIPE = "Falta pelo menos 1 pessoa na equipe.";
export const ERRO_MINIMO_VISTO = "Falta pelo menos 1 visto.";
export const ERRO_TIPO_IMUTAVEL = "Tipo do RDO nao pode ser alterado apos a primeira emissao.";
export const ERRO_REVISAO_NAO_AUTORIZADA =
  "Somente o responsavel lider do cabecalho pode revisar este RDO.";
export const ERRO_ARQUIVADO = "RDO arquivado nao pode ser alterado.";
export const ERRO_DESARQUIVAR = ERRO_ARQUIVADO;

export function validarEmissao(rdo) {
  const erros = [];
  if (!Array.isArray(rdo.servicos) || rdo.servicos.length < 1) erros.push(ERRO_MINIMO_SERVICO);
  if (!Array.isArray(rdo.equipe) || rdo.equipe.length < 1) erros.push(ERRO_MINIMO_EQUIPE);
  if (!Array.isArray(rdo.vistos) || rdo.vistos.length < 1) erros.push(ERRO_MINIMO_VISTO);
  if (rdo.status !== "RASCUNHO" && rdo.status !== "DEVOLVIDO") {
    erros.push("Somente RDO em RASCUNHO ou DEVOLVIDO pode ser emitido.");
  }
  return erros;
}

export function validarAlteracaoTipo(rdo, tipoNovo) {
  if (tipoNovo === undefined) return null;
  const jaEmitido = rdo.status !== "RASCUNHO" || rdo.numero != null;
  if (jaEmitido && tipoNovo !== rdo.tipo) return ERRO_TIPO_IMUTAVEL;
  return null;
}

export function validarRevisao(rdo, usuario) {
  if (usuario.perfil !== "RESPONSAVEL") return ERRO_REVISAO_NAO_AUTORIZADA;
  if (!usuario.funcionarioId) return ERRO_REVISAO_NAO_AUTORIZADA;
  if (rdo.status !== "AGUARDANDO_RESPONSAVEL") return ERRO_REVISAO_NAO_AUTORIZADA;
  if (rdo.responsavelLiderId !== usuario.funcionarioId) return ERRO_REVISAO_NAO_AUTORIZADA;
  return null;
}

export function validarRdoArquivado(rdo) {
  if (rdo.status === "ARQUIVADO") return ERRO_ARQUIVADO;
  return null;
}

export function validarDesarquivar(rdo) {
  return validarRdoArquivado(rdo);
}

export function assertEmissao(rdo) {
  const erros = validarEmissao(rdo);
  if (erros.length > 0) {
    throw new HttpError(422, "EMISSAO_INVALIDA", "Nao e possivel emitir o RDO.", erros);
  }
}

export function assertAlteracaoTipo(rdo, tipoNovo) {
  const erro = validarAlteracaoTipo(rdo, tipoNovo);
  if (erro) {
    throw new HttpError(409, "TIPO_IMUTAVEL", erro);
  }
}

export function assertRevisao(rdo, usuario) {
  const erro = validarRevisao(rdo, usuario);
  if (erro) {
    throw new HttpError(403, "REVISAO_NAO_AUTORIZADA", erro);
  }
}

export function assertNaoArquivado(rdo) {
  const erro = validarRdoArquivado(rdo);
  if (erro) {
    throw new HttpError(409, "ARQUIVAMENTO_DEFINITIVO", erro);
  }
}

export function assertDesarquivar(rdo) {
  assertNaoArquivado(rdo);
}

/**
 * Prontidao para emissao (MODELO_DE_DADOS.md, secao 4).
 * Reune os minimos de validarEmissao com cabecalho completo, linhas completas e ordem de horarios.
 * Funcao pura: flags como areaAtiva/fiscalAtivo/pacoteAtivo/responsavelValido sao opcionais
 * e so geram pendencia quando valem exatamente false.
 */
export function pendenciasProntidao(rdo) {
  const pendencias = [];
  const servicos = Array.isArray(rdo.servicos) ? rdo.servicos : [];
  const equipe = Array.isArray(rdo.equipe) ? rdo.equipe : [];
  const itens = Array.isArray(rdo.itens) ? rdo.itens : [];

  if (!rdo.dataServico) pendencias.push("Informe a data do serviço.");
  if (!rdo.turno) pendencias.push("Informe o turno.");
  if (!rdo.inicioServicoEm) pendencias.push("Informe o início do serviço.");
  if (!rdo.fimServicoEm) pendencias.push("Informe o término do serviço.");
  pendencias.push(...erroOrdemCabecalho(rdo));
  if (rdo.turno === "DIURNO") {
    if (!rdo.climaManha) pendencias.push("Informe o clima da manhã.");
    if (!rdo.climaTarde) pendencias.push("Informe o clima da tarde.");
  } else if (rdo.turno === "NOTURNO" && !rdo.climaNoite) {
    pendencias.push("Informe o clima da noite.");
  }
  if (!rdo.areaId) pendencias.push("Selecione a área.");
  else if (rdo.areaAtiva === false) pendencias.push("A área selecionada está inativa.");
  if (!rdo.fiscalId) pendencias.push("Selecione o fiscal.");
  else if (rdo.fiscalAtivo === false) pendencias.push("O fiscal selecionado está inativo.");
  if (!rdo.pacoteId) pendencias.push("Selecione o pacote.");
  else if (rdo.pacoteAtivo === false) pendencias.push("O pacote selecionado está inativo.");
  if (!rdo.responsavelLiderId) pendencias.push("Selecione o responsável N3.");
  else if (rdo.responsavelValido === false) pendencias.push("O responsável N3 selecionado não está ativo ou não possui usuário Responsável ativo.");

  if (servicos.length < 1) pendencias.push(ERRO_MINIMO_SERVICO);
  for (const servico of servicos) {
    const rotulo = `Serviço ${servico.numeroItem ?? "?"}`;
    if (!servico.rec) pendencias.push(`${rotulo}: informe o REC.`);
    if (!servico.tag) pendencias.push(`${rotulo}: informe o TAG.`);
    if (!servico.numeroPt) pendencias.push(`${rotulo}: informe o número da PT.`);
    if (!servico.ptSolicitadaEm) pendencias.push(`${rotulo}: informe a solicitação da PT.`);
    if (!servico.ptLiberadaEm) pendencias.push(`${rotulo}: informe a liberação da PT.`);
    if (!servico.ptEncerradaEm) pendencias.push(`${rotulo}: informe o encerramento da PT.`);
    for (const erro of errosOrdemPt(servico)) pendencias.push(`${rotulo}: ${erro}`);
  }

  if (equipe.length < 1) pendencias.push(ERRO_MINIMO_EQUIPE);
  for (const pessoa of equipe) {
    if (!pessoa.entradaEm) pendencias.push(`Equipe, ${pessoa.nome}: informe a entrada.`);
    if (!pessoa.saidaEm) pendencias.push(`Equipe, ${pessoa.nome}: informe a saída.`);
    for (const erro of erroOrdemEquipe(pessoa)) pendencias.push(`Equipe, ${pessoa.nome}: ${erro}`);
  }

  for (const item of itens) {
    const rotulo = `Item executado ${item.numeroItem ?? "?"}`;
    if (!item.cml) pendencias.push(`${rotulo}: informe o CML.`);
    if (!item.situacao) pendencias.push(`${rotulo}: informe a situação (em andamento ou concluído).`);
    if (rdo.tipo) for (const erro of errosEtapasItem(rdo.tipo, item)) pendencias.push(`${rotulo}: ${erro}`);
  }

  if (!Array.isArray(rdo.vistos) || rdo.vistos.length < 1) pendencias.push(ERRO_MINIMO_VISTO);
  if (rdo.status !== "RASCUNHO" && rdo.status !== "DEVOLVIDO") {
    pendencias.push("Somente RDO em RASCUNHO ou DEVOLVIDO pode ser emitido.");
  }
  return pendencias;
}

export function assertProntoParaEmissao(rdo) {
  const erros = pendenciasProntidao(rdo);
  if (erros.length > 0) {
    throw new HttpError(422, "EMISSAO_INVALIDA", "Nao e possivel emitir o RDO.", erros);
  }
}

export const ERRO_NAO_EDITAVEL = "RDO so pode ser editado em RASCUNHO ou DEVOLVIDO.";

export function assertEditavel(rdo) {
  assertNaoArquivado(rdo);
  if (rdo.status !== "RASCUNHO" && rdo.status !== "DEVOLVIDO") {
    throw new HttpError(409, "RDO_NAO_EDITAVEL", ERRO_NAO_EDITAVEL);
  }
}
