export const RDO_TIPOS = [
  "ISOLAMENTO_TORRES",
  "ISOLAMENTO_TUBULACOES",
  "PINTURA_TORRES",
  "PINTURA_TUBULACOES",
] as const;

export type RdoTipo = (typeof RDO_TIPOS)[number];

export const RDO_STATUS = [
  "RASCUNHO",
  "AGUARDANDO_RESPONSAVEL",
  "DEVOLVIDO",
  "LIBERADO",
  "ARQUIVADO",
] as const;

export type RdoStatus = (typeof RDO_STATUS)[number];

export const VISTO_TIPOS = ["ENCARREGADO", "SUPERVISOR", "CLIENTE"] as const;

export type VistoTipo = (typeof VISTO_TIPOS)[number];

export interface RdoServico {
  id: string;
  numeroItem: number;
}

export interface RdoEquipe {
  id: string;
  funcionarioId: string;
  obrigatorio: boolean;
}

export interface RdoVisto {
  id: string;
  tipoVisto: VistoTipo;
}

export interface UsuarioAtual {
  id: string;
  perfil: "ADMINISTRADOR" | "EMITENTE" | "RESPONSAVEL" | "PLANEJAMENTO";
  funcionarioId: string | null;
}

export interface Rdo {
  id: string;
  numero: string | null;
  tipo: RdoTipo;
  status: RdoStatus;
  responsavelLiderId: string;
  emitidoPorUsuarioId: string;
  servicos: RdoServico[];
  equipe: RdoEquipe[];
  vistos: RdoVisto[];
  /** Calculada pelo servidor (regra de emissao completa). Quando ausente, usa-se a regra local minima. */
  pendenciasEmissao?: string[];
  ultimaDevolucao?: string | null;
}

/** Linha da listagem (GET /api/rdos). */
export type RdoResumo = Pick<Rdo, "id" | "numero" | "tipo" | "status" | "responsavelLiderId"> & {
  dataServico?: string | null;
  areaNome?: string | null;
};

export type Turno = "DIURNO" | "NOTURNO";
export type Clima = "BOM" | "NUBLADO" | "CHUVA";
export type Situacao = "EM_ANDAMENTO" | "CONCLUIDO";

export interface RdoServicoDetalhe extends RdoServico {
  rec: string | null;
  tag: string | null;
  numeroPt: string | null;
  ptSolicitadaEm: string | null;
  ptLiberadaEm: string | null;
  ptEncerradaEm: string | null;
  observacao: string | null;
  efetivo: number;
  emitido: boolean;
}

export interface RdoEquipeDetalhe extends RdoEquipe {
  matricula: string;
  nome: string;
  cargo: string;
  nivelAcesso: "N1" | "N2";
  entradaEm: string | null;
  saidaEm: string | null;
  emitido: boolean;
  servicos: { servicoId: string; emitentePt: boolean }[];
}

export interface RdoItem {
  id: string;
  servicoId: string;
  numeroItem: number;
  identificacaoEquipamento: string;
  cml: string | null;
  remocao: boolean;
  recomposicaoIsolamento: boolean;
  recomposicaoFunilaria: boolean;
  tratamento: boolean;
  fundoIntermediaria: boolean;
  acabamento: boolean;
  larguraMm: number | null;
  alturaMm: number | null;
  situacao: Situacao | null;
  escopoInicial: string | null;
  abrangencia: string | null;
  observacao: string | null;
  emitido: boolean;
}

export interface RdoVistoDetalhe extends RdoVisto {
  vistoCadastradoId: string;
  nomeResponsavel: string;
}

export interface RdoCompleto extends Omit<Rdo, "servicos" | "equipe" | "vistos" | "pendenciasEmissao"> {
  dataServico: string | null;
  turno: Turno | null;
  inicioServicoEm: string | null;
  fimServicoEm: string | null;
  climaManha: Clima | null;
  climaTarde: Clima | null;
  climaNoite: Clima | null;
  areaId: string | null;
  fiscalId: string | null;
  pacoteId: string | null;
  areaNome: string | null;
  fiscalNome: string | null;
  pacoteNome: string | null;
  responsavelLiderNome: string | null;
  observacaoPriner: string | null;
  observacaoFiscalizacao: string | null;
  servicos: RdoServicoDetalhe[];
  equipe: RdoEquipeDetalhe[];
  itens: RdoItem[];
  vistos: RdoVistoDetalhe[];
  pendenciasEmissao: string[];
}

export interface OpcoesRdo {
  areas: { id: string; nome: string }[];
  fiscais: { id: string; nome: string }[];
  pacotes: { id: string; nome: string }[];
  funcionarios: { id: string; matricula: string; nome: string; cargo: string; nivelAcesso: "N1" | "N2" }[];
  responsaveis: { id: string; nome: string }[];
  vistos: { id: string; nomeResponsavel: string; tipoVisto: VistoTipo }[];
}

export const ROTULOS_TIPO: Record<RdoTipo, string> = {
  ISOLAMENTO_TORRES: "Isolamento de torres",
  ISOLAMENTO_TUBULACOES: "Isolamento de tubulações",
  PINTURA_TORRES: "Pintura de torres",
  PINTURA_TUBULACOES: "Pintura de tubulações",
};

export const ehIsolamento = (tipo: RdoTipo) => tipo === "ISOLAMENTO_TORRES" || tipo === "ISOLAMENTO_TUBULACOES";
