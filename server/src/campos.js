import { HttpError } from "./httpErrors.js";

export const TIPOS_RDO = ["ISOLAMENTO_TORRES", "ISOLAMENTO_TUBULACOES", "PINTURA_TORRES", "PINTURA_TUBULACOES"];
export const TURNOS = ["DIURNO", "NOTURNO"];
export const CLIMAS = ["BOM", "NUBLADO", "CHUVA"];
export const SITUACOES = ["EM_ANDAMENTO", "CONCLUIDO"];
export const NIVEIS = ["N1", "N2", "N3"];
export const TIPOS_VISTO = ["ENCARREGADO", "SUPERVISOR", "CLIENTE"];
export const FUSO = "America/Sao_Paulo";
export const MAX_LINHAS = 99;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const DATAHORA = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;

export const ehUuid = (valor) => typeof valor === "string" && UUID.test(valor);

export function dataValida(valor) {
  if (typeof valor !== "string" || !DATA.test(valor)) return false;
  const data = new Date(`${valor}T00:00:00Z`);
  const ano = Number(valor.slice(0, 4));
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === valor && ano >= 2000 && ano <= 2100;
}

export function dataHoraValida(valor) {
  const partes = typeof valor === "string" ? DATAHORA.exec(valor) : null;
  return Boolean(partes) && dataValida(partes[1]);
}

/**
 * Le e valida campos de um corpo JSON segundo uma especificacao.
 * Somente chaves declaradas na especificacao sao lidas (lista branca); o restante e ignorado.
 * Strings vazias viram null. Retorna { valores, erros }.
 */
export function lerCampos(corpo, especificacao, { parcial = false } = {}) {
  const origem = corpo && typeof corpo === "object" && !Array.isArray(corpo) ? corpo : {};
  const valores = {};
  const erros = [];
  for (const [campo, regra] of Object.entries(especificacao)) {
    if (!(campo in origem)) {
      if (!parcial && regra.obrigatorio) erros.push(`${regra.rotulo}: obrigatório.`);
      continue;
    }
    let valor = origem[campo];
    if (typeof valor === "string") valor = valor.trim();
    if (valor === "" || valor === null || valor === undefined) {
      if (regra.obrigatorio) erros.push(`${regra.rotulo}: obrigatório.`);
      else valores[campo] = regra.tipo === "bool" ? false : null;
      continue;
    }
    const erro = validarValor(valor, regra);
    if (erro) erros.push(`${regra.rotulo}: ${erro}`);
    else valores[campo] = regra.tipo === "numero" ? Number(valor) : valor;
  }
  return { valores, erros };
}

function validarValor(valor, regra) {
  switch (regra.tipo) {
    case "texto":
      if (typeof valor !== "string") return "texto inválido.";
      return valor.length > regra.max ? `máximo de ${regra.max} caracteres.` : null;
    case "enum":
      return regra.opcoes.includes(valor) ? null : "valor inválido.";
    case "uuid":
      return ehUuid(valor) ? null : "identificador inválido.";
    case "data":
      return dataValida(valor) ? null : "data inválida (use AAAA-MM-DD).";
    case "datahora":
      return dataHoraValida(valor) ? null : "data e hora inválidas (use AAAA-MM-DDTHH:MM).";
    case "bool":
      return typeof valor === "boolean" ? null : "informe verdadeiro ou falso.";
    case "numero": {
      const numero = Number(valor);
      if (typeof valor === "boolean" || !Number.isFinite(numero)) return "número inválido.";
      if (numero <= 0) return "deve ser maior que zero.";
      return numero > 9999999999.99 ? "valor muito grande." : null;
    }
    default:
      return "campo não suportado.";
  }
}

export function exigirValido(erros) {
  if (erros.length) throw new HttpError(422, "DADOS_INVALIDOS", erros.join(" "));
}

export const texto = (rotulo, max, obrigatorio = false) => ({ tipo: "texto", rotulo, max, obrigatorio });
export const opcao = (rotulo, opcoes, obrigatorio = false) => ({ tipo: "enum", rotulo, opcoes, obrigatorio });
export const uuid = (rotulo, obrigatorio = false) => ({ tipo: "uuid", rotulo, obrigatorio });
export const dataCampo = (rotulo) => ({ tipo: "data", rotulo });
export const dataHora = (rotulo) => ({ tipo: "datahora", rotulo });
export const booleano = (rotulo) => ({ tipo: "bool", rotulo });
export const numero = (rotulo) => ({ tipo: "numero", rotulo });

export const ESPEC_CABECALHO = {
  tipo: opcao("Tipo", TIPOS_RDO, true),
  dataServico: dataCampo("Data"),
  turno: opcao("Turno", TURNOS),
  inicioServicoEm: dataHora("Início do serviço"),
  fimServicoEm: dataHora("Término do serviço"),
  climaManha: opcao("Clima da manhã", CLIMAS),
  climaTarde: opcao("Clima da tarde", CLIMAS),
  climaNoite: opcao("Clima da noite", CLIMAS),
  areaId: uuid("Área"),
  fiscalId: uuid("Fiscal"),
  pacoteId: uuid("Pacote"),
  responsavelLiderId: uuid("Responsável N3", true),
  observacaoPriner: texto("Observações da Priner", 5000),
  observacaoFiscalizacao: texto("Observações da fiscalização", 5000),
};

export const ESPEC_SERVICO = {
  rec: texto("REC", 60),
  tag: texto("TAG", 100),
  numeroPt: texto("Nº da PT", 60),
  ptSolicitadaEm: dataHora("Solicitação da PT"),
  ptLiberadaEm: dataHora("Liberação da PT"),
  ptEncerradaEm: dataHora("Encerramento da PT"),
  observacao: texto("Observações do serviço", 5000),
};

export const ESPEC_EQUIPE = {
  entradaEm: dataHora("Entrada"),
  saidaEm: dataHora("Saída"),
};

export const ESPEC_ITEM = {
  servicoId: uuid("Serviço"),
  cml: texto("CML", 80),
  remocao: booleano("Remoção"),
  recomposicaoIsolamento: booleano("Recomposição de isolamento"),
  recomposicaoFunilaria: booleano("Recomposição de funilaria"),
  tratamento: booleano("Tratamento"),
  fundoIntermediaria: booleano("Fundo/intermediária"),
  acabamento: booleano("Acabamento"),
  larguraMm: numero("Largura (mm)"),
  alturaMm: numero("Altura (mm)"),
  situacao: opcao("Situação", SITUACOES),
  escopoInicial: texto("Escopo inicial", 150),
  abrangencia: texto("Abrangência", 150),
  observacao: texto("Observações do item", 5000),
};

export const ehIsolamento = (tipo) => tipo === "ISOLAMENTO_TORRES" || tipo === "ISOLAMENTO_TUBULACOES";

/** Retorna mensagens de incoerencia entre horarios (formato AAAA-MM-DDTHH:MM compara como texto). */
export function erroOrdemCabecalho({ inicioServicoEm, fimServicoEm }) {
  if (inicioServicoEm && fimServicoEm && fimServicoEm <= inicioServicoEm) {
    return ["O término do serviço deve ser posterior ao início."];
  }
  return [];
}

export function errosOrdemPt({ ptSolicitadaEm, ptLiberadaEm, ptEncerradaEm }) {
  const erros = [];
  if (ptSolicitadaEm && ptLiberadaEm && ptLiberadaEm < ptSolicitadaEm) erros.push("A liberação da PT não pode ser anterior à solicitação.");
  if (ptLiberadaEm && ptEncerradaEm && ptEncerradaEm < ptLiberadaEm) erros.push("O encerramento da PT não pode ser anterior à liberação.");
  if (ptSolicitadaEm && !ptLiberadaEm && ptEncerradaEm && ptEncerradaEm < ptSolicitadaEm) erros.push("O encerramento da PT não pode ser anterior à solicitação.");
  return erros;
}

export function erroOrdemEquipe({ entradaEm, saidaEm }) {
  if (entradaEm && saidaEm && saidaEm <= entradaEm) return ["A saída deve ser posterior à entrada."];
  return [];
}

/** Etapas de isolamento x pintura (espelha a trigger fn_item_etapas_por_tipo). */
export function errosEtapasItem(tipoRdo, item) {
  const erros = [];
  if (ehIsolamento(tipoRdo)) {
    if (item.tratamento || item.fundoIntermediaria || item.acabamento) erros.push("Item de isolamento não pode ter etapas de pintura.");
  } else {
    if (item.remocao || item.recomposicaoIsolamento || item.recomposicaoFunilaria) erros.push("Item de pintura não pode ter etapas de isolamento.");
    if (item.larguraMm != null || item.alturaMm != null) erros.push("Item de pintura não pode ter largura ou altura.");
  }
  return erros;
}
