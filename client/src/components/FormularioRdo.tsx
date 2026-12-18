import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { enviar } from "../api";
import {
  VISTO_TIPOS,
  ehIsolamento,
  type Clima,
  type OpcoesRdo,
  type RdoCompleto,
  type RdoItem,
  type RdoServicoDetalhe,
  type Situacao,
  type Turno,
} from "../domain/rdo";

interface Props {
  rdo: RdoCompleto;
  opcoes: OpcoesRdo;
  /** Recebe o RDO completo devolvido pela API apos cada gravacao. */
  onAtualizado: (rdo: RdoCompleto) => void;
}

const CLIMAS: { valor: Clima; rotulo: string }[] = [
  { valor: "BOM", rotulo: "Bom" },
  { valor: "NUBLADO", rotulo: "Nublado" },
  { valor: "CHUVA", rotulo: "Chuva" },
];
const ROTULO_VISTO = { ENCARREGADO: "Encarregado", SUPERVISOR: "Supervisor", CLIENTE: "Cliente" } as const;

/** Executa uma gravacao, mostra o erro da API no proprio bloco e repassa o RDO atualizado. */
function useGravacao(onAtualizado: (rdo: RdoCompleto) => void) {
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const executar = async (acao: () => Promise<RdoCompleto>) => {
    setErro("");
    setSalvando(true);
    try {
      onAtualizado(await acao());
      return true;
    } catch (e) {
      setErro((e as Error).message);
      return false;
    } finally {
      setSalvando(false);
    }
  };
  return { erro, salvando, executar };
}

function Bloco({ titulo, contagem, children }: { titulo: string; contagem?: number; children: ReactNode }) {
  return (
    <section className="panel wide form-block">
      <div className="panel-title">
        <h2>{titulo}</h2>
        {contagem !== undefined && <span>{contagem}</span>}
      </div>
      {children}
    </section>
  );
}

const Erro = ({ texto }: { texto: string }) => (texto ? <p className="message" role="alert">{texto}</p> : null);

export function FormularioRdo({ rdo, opcoes, onAtualizado }: Props) {
  return (
    <div className="rdo-form" data-testid="formulario-rdo">
      <Cabecalho rdo={rdo} opcoes={opcoes} onAtualizado={onAtualizado} />
      <Servicos rdo={rdo} onAtualizado={onAtualizado} />
      <Equipe rdo={rdo} opcoes={opcoes} onAtualizado={onAtualizado} />
      <Itens rdo={rdo} onAtualizado={onAtualizado} />
      <Vistos rdo={rdo} opcoes={opcoes} onAtualizado={onAtualizado} />
    </div>
  );
}

// ------------------------------------------------------------------ cabeçalho

function Cabecalho({ rdo, opcoes, onAtualizado }: Props) {
  const inicial = {
    dataServico: rdo.dataServico ?? "",
    turno: rdo.turno ?? "",
    inicioServicoEm: rdo.inicioServicoEm ?? "",
    fimServicoEm: rdo.fimServicoEm ?? "",
    climaManha: rdo.climaManha ?? "",
    climaTarde: rdo.climaTarde ?? "",
    climaNoite: rdo.climaNoite ?? "",
    areaId: rdo.areaId ?? "",
    fiscalId: rdo.fiscalId ?? "",
    pacoteId: rdo.pacoteId ?? "",
    responsavelLiderId: rdo.responsavelLiderId,
    observacaoPriner: rdo.observacaoPriner ?? "",
    observacaoFiscalizacao: rdo.observacaoFiscalizacao ?? "",
  };
  const [form, setForm] = useState(inicial);
  const { erro, salvando, executar } = useGravacao(onAtualizado);
  const campo = (nome: keyof typeof inicial) => ({
    value: form[nome],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [nome]: e.target.value }),
  });
  const responsaveis = opcoes.responsaveis.some((r) => r.id === rdo.responsavelLiderId)
    ? opcoes.responsaveis
    : [{ id: rdo.responsavelLiderId, nome: rdo.responsavelLiderNome ?? "Responsável atual" }, ...opcoes.responsaveis];

  const salvar = (e: FormEvent) => {
    e.preventDefault();
    // Campos vazios viram null no servidor; o servidor decide o que e obrigatorio na emissao.
    return executar(() => enviar("PATCH", `/api/rdos/${rdo.id}`, form));
  };

  return (
    <Bloco titulo="Cabeçalho e clima">
      <form onSubmit={salvar} className="form-grid" aria-label="Cabeçalho do RDO">
        <label>Data<input type="date" {...campo("dataServico")} /></label>
        <label>Turno
          <select {...campo("turno")}>
            <option value="">Selecione</option>
            {(["DIURNO", "NOTURNO"] as Turno[]).map((t) => <option key={t} value={t}>{t === "DIURNO" ? "Diurno" : "Noturno"}</option>)}
          </select>
        </label>
        <label>Início do serviço<input type="datetime-local" {...campo("inicioServicoEm")} /></label>
        <label>Término do serviço<input type="datetime-local" {...campo("fimServicoEm")} /></label>
        <label>Área
          <select {...campo("areaId")}><option value="">Selecione</option>{opcoes.areas.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}</select>
        </label>
        <label>Fiscal
          <select {...campo("fiscalId")}><option value="">Selecione</option>{opcoes.fiscais.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}</select>
        </label>
        <label>Pacote
          <select {...campo("pacoteId")}><option value="">Selecione</option>{opcoes.pacotes.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}</select>
        </label>
        <label>Responsável N3
          <select {...campo("responsavelLiderId")} required>{responsaveis.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}</select>
        </label>
        {([["climaManha", "Clima da manhã"], ["climaTarde", "Clima da tarde"], ["climaNoite", "Clima da noite"]] as const).map(([nome, rotulo]) => (
          <label key={nome}>{rotulo}
            <select {...campo(nome)}><option value="">—</option>{CLIMAS.map((c) => <option key={c.valor} value={c.valor}>{c.rotulo}</option>)}</select>
          </label>
        ))}
        <label className="full">Observações da Priner<textarea rows={3} maxLength={5000} {...campo("observacaoPriner")} /></label>
        <label className="full">Observações da fiscalização<textarea rows={3} maxLength={5000} {...campo("observacaoFiscalizacao")} /></label>
        <Erro texto={erro} />
        <button className="button primary" type="submit" disabled={salvando}>{salvando ? "Salvando..." : "Salvar cabeçalho"}</button>
      </form>
    </Bloco>
  );
}

// ------------------------------------------------------------------- serviços

interface ServicoCampos { rec: string; tag: string; numeroPt: string; ptSolicitadaEm: string; ptLiberadaEm: string; ptEncerradaEm: string; observacao: string }
const SERVICO_VAZIO: ServicoCampos = { rec: "", tag: "", numeroPt: "", ptSolicitadaEm: "", ptLiberadaEm: "", ptEncerradaEm: "", observacao: "" };
const doServico = (s: RdoServicoDetalhe): ServicoCampos => ({
  rec: s.rec ?? "", tag: s.tag ?? "", numeroPt: s.numeroPt ?? "", ptSolicitadaEm: s.ptSolicitadaEm ?? "",
  ptLiberadaEm: s.ptLiberadaEm ?? "", ptEncerradaEm: s.ptEncerradaEm ?? "", observacao: s.observacao ?? "",
});

function CamposServico({ valor, onChange }: { valor: ServicoCampos; onChange: (v: ServicoCampos) => void }) {
  const campo = (nome: keyof ServicoCampos) => ({ value: valor[nome], onChange: (e: { target: { value: string } }) => onChange({ ...valor, [nome]: e.target.value }) });
  return (
    <div className="form-grid">
      <label>REC<input maxLength={60} {...campo("rec")} /></label>
      <label>TAG (torre ou tubulação)<input maxLength={100} {...campo("tag")} /></label>
      <label>Nº da PT<input maxLength={60} {...campo("numeroPt")} /></label>
      <label>Solicitação da PT<input type="datetime-local" {...campo("ptSolicitadaEm")} /></label>
      <label>Liberação da PT<input type="datetime-local" {...campo("ptLiberadaEm")} /></label>
      <label>Encerramento da PT<input type="datetime-local" {...campo("ptEncerradaEm")} /></label>
      <label className="full">Observações<textarea rows={2} {...campo("observacao")} /></label>
    </div>
  );
}

function LinhaServico({ servico, rdo, onAtualizado }: { servico: RdoServicoDetalhe; rdo: RdoCompleto; onAtualizado: (r: RdoCompleto) => void }) {
  const [valor, setValor] = useState(doServico(servico));
  const { erro, salvando, executar } = useGravacao(onAtualizado);
  return (
    <article className="linha-card" aria-label={`Serviço ${servico.numeroItem}`}>
      <header>
        <strong>Serviço {servico.numeroItem}</strong>
        <small>Efetivo: {servico.efetivo}{servico.emitido ? " · já emitido" : ""}</small>
      </header>
      <CamposServico valor={valor} onChange={setValor} />
      <Erro texto={erro} />
      <div className="acoes">
        <button type="button" className="secundario" disabled={salvando} onClick={() => executar(() => enviar("PATCH", `/api/rdos/${rdo.id}/servicos/${servico.id}`, valor))}>Salvar serviço</button>
        <button type="button" className="perigo" disabled={salvando || servico.emitido} title={servico.emitido ? "Linha já emitida não pode ser excluída" : "Excluir serviço"}
          onClick={() => executar(() => enviar("DELETE", `/api/rdos/${rdo.id}/servicos/${servico.id}`))}>Excluir</button>
      </div>
    </article>
  );
}

function Servicos({ rdo, onAtualizado }: Pick<Props, "rdo" | "onAtualizado">) {
  const [novo, setNovo] = useState(SERVICO_VAZIO);
  const { erro, salvando, executar } = useGravacao(onAtualizado);
  return (
    <Bloco titulo="Serviços e PTs" contagem={rdo.servicos.length}>
      {rdo.servicos.map((s) => <LinhaServico key={`${s.id}-${s.numeroItem}`} servico={s} rdo={rdo} onAtualizado={onAtualizado} />)}
      <form className="linha-card nova" aria-label="Novo serviço" onSubmit={async (e) => { e.preventDefault(); if (await executar(() => enviar("POST", `/api/rdos/${rdo.id}/servicos`, novo))) setNovo(SERVICO_VAZIO); }}>
        <strong>Adicionar serviço</strong>
        <CamposServico valor={novo} onChange={setNovo} />
        <Erro texto={erro} />
        <button className="button primary" type="submit" disabled={salvando}>Adicionar serviço</button>
      </form>
    </Bloco>
  );
}

// --------------------------------------------------------------------- equipe

function LinhaEquipe({ rdo, integrante, onAtualizado }: { rdo: RdoCompleto; integrante: RdoCompleto["equipe"][number]; onAtualizado: (r: RdoCompleto) => void }) {
  const [horarios, setHorarios] = useState({ entradaEm: integrante.entradaEm ?? "", saidaEm: integrante.saidaEm ?? "" });
  const [vinculos, setVinculos] = useState(() => new Map(integrante.servicos.map((v) => [v.servicoId, v.emitentePt])));
  const { erro, salvando, executar } = useGravacao(onAtualizado);
  const base = `/api/rdos/${rdo.id}/equipe/${integrante.id}`;
  const alternar = (id: string, marcado: boolean) => {
    const proximo = new Map(vinculos);
    if (marcado) proximo.set(id, proximo.get(id) ?? false);
    else proximo.delete(id);
    setVinculos(proximo);
  };
  return (
    <article className="linha-card" aria-label={`Equipe: ${integrante.nome}`}>
      <header>
        <strong>{integrante.nome}</strong>
        <small>{integrante.matricula} · {integrante.cargo} · {integrante.nivelAcesso}{integrante.obrigatorio ? " · emitente (obrigatório)" : ""}</small>
      </header>
      <div className="form-grid">
        <label>Entrada<input type="datetime-local" value={horarios.entradaEm} onChange={(e) => setHorarios({ ...horarios, entradaEm: e.target.value })} /></label>
        <label>Saída<input type="datetime-local" value={horarios.saidaEm} onChange={(e) => setHorarios({ ...horarios, saidaEm: e.target.value })} /></label>
      </div>
      {rdo.servicos.length > 0 && (
        <fieldset>
          <legend>Serviços e PTs desta pessoa</legend>
          {rdo.servicos.map((s) => (
            <div className="vinculo" key={s.id}>
              <label className="check"><input type="checkbox" checked={vinculos.has(s.id)} onChange={(e) => alternar(s.id, e.target.checked)} />Serviço {s.numeroItem}{s.tag ? ` · ${s.tag}` : ""}</label>
              <label className="check"><input type="checkbox" disabled={!vinculos.has(s.id)} checked={vinculos.get(s.id) ?? false} onChange={(e) => setVinculos(new Map(vinculos).set(s.id, e.target.checked))} />Emitente da PT</label>
            </div>
          ))}
        </fieldset>
      )}
      <Erro texto={erro} />
      <div className="acoes">
        <button type="button" className="secundario" disabled={salvando} onClick={async () => {
          if (await executar(() => enviar("PATCH", base, horarios))) {
            await executar(() => enviar("PUT", `${base}/servicos`, { servicos: [...vinculos].map(([servicoId, emitentePt]) => ({ servicoId, emitentePt })) }));
          }
        }}>Salvar pessoa</button>
        <button type="button" className="perigo" disabled={salvando || integrante.obrigatorio || integrante.emitido}
          title={integrante.obrigatorio ? "O emitente não pode ser removido" : integrante.emitido ? "Linha já emitida não pode ser excluída" : "Remover da equipe"}
          onClick={() => executar(() => enviar("DELETE", base))}>Remover</button>
      </div>
    </article>
  );
}

function Equipe({ rdo, opcoes, onAtualizado }: Props) {
  const [novo, setNovo] = useState({ funcionarioId: "", entradaEm: "", saidaEm: "" });
  const { erro, salvando, executar } = useGravacao(onAtualizado);
  const disponiveis = opcoes.funcionarios.filter((f) => !rdo.equipe.some((e) => e.funcionarioId === f.id));
  const total = { N1: rdo.equipe.filter((e) => e.nivelAcesso === "N1").length, N2: rdo.equipe.filter((e) => e.nivelAcesso === "N2").length };
  return (
    <Bloco titulo="Relação de efetivo" contagem={rdo.equipe.length}>
      <p className="muted">N1: {total.N1} · N2: {total.N2} · N3 responsável: 1 · Efetivo total: {total.N1 + total.N2 + 1}</p>
      {rdo.equipe.map((i) => <LinhaEquipe key={`${i.id}-${i.servicos.map((s) => s.servicoId + s.emitentePt).join()}-${rdo.servicos.length}`} rdo={rdo} integrante={i} onAtualizado={onAtualizado} />)}
      <form className="linha-card nova" aria-label="Nova pessoa na equipe" onSubmit={async (e) => { e.preventDefault(); if (await executar(() => enviar("POST", `/api/rdos/${rdo.id}/equipe`, novo))) setNovo({ funcionarioId: "", entradaEm: "", saidaEm: "" }); }}>
        <strong>Adicionar pessoa (N1 ou N2)</strong>
        <div className="form-grid">
          <label>Funcionário
            <select required value={novo.funcionarioId} onChange={(e) => setNovo({ ...novo, funcionarioId: e.target.value })}>
              <option value="">Selecione</option>
              {disponiveis.map((f) => <option key={f.id} value={f.id}>{f.matricula} · {f.nome} ({f.nivelAcesso})</option>)}
            </select>
          </label>
          <label>Entrada<input type="datetime-local" value={novo.entradaEm} onChange={(e) => setNovo({ ...novo, entradaEm: e.target.value })} /></label>
          <label>Saída<input type="datetime-local" value={novo.saidaEm} onChange={(e) => setNovo({ ...novo, saidaEm: e.target.value })} /></label>
        </div>
        <Erro texto={erro} />
        <button className="button primary" type="submit" disabled={salvando || disponiveis.length === 0}>Adicionar à equipe</button>
      </form>
    </Bloco>
  );
}

// ---------------------------------------------------------------------- itens

interface ItemCampos {
  servicoId: string; cml: string; situacao: Situacao | ""; larguraMm: string; alturaMm: string;
  escopoInicial: string; abrangencia: string; observacao: string;
  remocao: boolean; recomposicaoIsolamento: boolean; recomposicaoFunilaria: boolean;
  tratamento: boolean; fundoIntermediaria: boolean; acabamento: boolean;
}
const ITEM_VAZIO: ItemCampos = {
  servicoId: "", cml: "", situacao: "", larguraMm: "", alturaMm: "", escopoInicial: "", abrangencia: "", observacao: "",
  remocao: false, recomposicaoIsolamento: false, recomposicaoFunilaria: false, tratamento: false, fundoIntermediaria: false, acabamento: false,
};
const doItem = (i: RdoItem): ItemCampos => ({
  servicoId: i.servicoId, cml: i.cml ?? "", situacao: i.situacao ?? "", larguraMm: i.larguraMm?.toString() ?? "", alturaMm: i.alturaMm?.toString() ?? "",
  escopoInicial: i.escopoInicial ?? "", abrangencia: i.abrangencia ?? "", observacao: i.observacao ?? "",
  remocao: i.remocao, recomposicaoIsolamento: i.recomposicaoIsolamento, recomposicaoFunilaria: i.recomposicaoFunilaria,
  tratamento: i.tratamento, fundoIntermediaria: i.fundoIntermediaria, acabamento: i.acabamento,
});

function CamposItem({ rdo, valor, onChange }: { rdo: RdoCompleto; valor: ItemCampos; onChange: (v: ItemCampos) => void }) {
  const isolamento = ehIsolamento(rdo.tipo);
  const texto = (nome: keyof ItemCampos) => ({ value: valor[nome] as string, onChange: (e: { target: { value: string } }) => onChange({ ...valor, [nome]: e.target.value }) });
  const marca = (nome: keyof ItemCampos, rotulo: string) => (
    <label className="check" key={nome}><input type="checkbox" checked={valor[nome] as boolean} onChange={(e) => onChange({ ...valor, [nome]: e.target.checked })} />{rotulo}</label>
  );
  const servico = rdo.servicos.find((s) => s.id === valor.servicoId);
  return (
    <>
      <div className="form-grid">
        <label>Serviço
          <select required {...texto("servicoId")}>
            <option value="">Selecione</option>
            {rdo.servicos.map((s) => <option key={s.id} value={s.id}>Serviço {s.numeroItem}{s.tag ? ` · ${s.tag}` : " (sem TAG)"}</option>)}
          </select>
        </label>
        <label>Torre / TAG<input readOnly value={servico?.tag ?? ""} placeholder="Copiado do serviço" /></label>
        <label>Nº CML<input maxLength={80} {...texto("cml")} /></label>
        <label>Situação
          <select {...texto("situacao")}><option value="">Selecione</option><option value="EM_ANDAMENTO">Em andamento</option><option value="CONCLUIDO">Concluído</option></select>
        </label>
        {isolamento && <label>Largura (mm)<input type="number" min="0" step="0.01" {...texto("larguraMm")} /></label>}
        {isolamento && <label>Altura (mm)<input type="number" min="0" step="0.01" {...texto("alturaMm")} /></label>}
        <label>Escopo inicial<input maxLength={150} {...texto("escopoInicial")} /></label>
        <label>Abrangência<input maxLength={150} {...texto("abrangencia")} /></label>
      </div>
      <fieldset>
        <legend>Etapas</legend>
        <div className="checks">
          {isolamento
            ? [marca("remocao", "Remoção"), marca("recomposicaoIsolamento", "Recomposição isolamento"), marca("recomposicaoFunilaria", "Recomposição funilaria")]
            : [marca("tratamento", "Tratamento"), marca("fundoIntermediaria", "Fundo/intermediária"), marca("acabamento", "Acabamento")]}
        </div>
      </fieldset>
      <label>Observações<textarea rows={2} {...texto("observacao")} /></label>
    </>
  );
}

// Campos numericos vazios viram null; o servidor so grava o que o tipo do RDO permite.
const corpoItem = (v: ItemCampos) => ({ ...v, larguraMm: v.larguraMm === "" ? null : Number(v.larguraMm), alturaMm: v.alturaMm === "" ? null : Number(v.alturaMm) });

function LinhaItem({ rdo, item, onAtualizado }: { rdo: RdoCompleto; item: RdoItem; onAtualizado: (r: RdoCompleto) => void }) {
  const [valor, setValor] = useState(doItem(item));
  const { erro, salvando, executar } = useGravacao(onAtualizado);
  return (
    <article className="linha-card" aria-label={`Item executado ${item.numeroItem}`}>
      <header><strong>Item {item.numeroItem} · {item.identificacaoEquipamento}</strong>{item.emitido && <small>já emitido</small>}</header>
      <CamposItem rdo={rdo} valor={valor} onChange={setValor} />
      <Erro texto={erro} />
      <div className="acoes">
        <button type="button" className="secundario" disabled={salvando} onClick={() => executar(() => enviar("PATCH", `/api/rdos/${rdo.id}/itens/${item.id}`, corpoItem(valor)))}>Salvar item</button>
        <button type="button" className="perigo" disabled={salvando || item.emitido} title={item.emitido ? "Linha já emitida não pode ser excluída" : "Excluir item"}
          onClick={() => executar(() => enviar("DELETE", `/api/rdos/${rdo.id}/itens/${item.id}`))}>Excluir</button>
      </div>
    </article>
  );
}

function Itens({ rdo, onAtualizado }: Pick<Props, "rdo" | "onAtualizado">) {
  const [novo, setNovo] = useState(ITEM_VAZIO);
  const { erro, salvando, executar } = useGravacao(onAtualizado);
  return (
    <Bloco titulo="Itens executados (verso)" contagem={rdo.itens.length}>
      <p className="muted">Opcional para emitir. O TAG do serviço é copiado automaticamente.</p>
      {rdo.itens.map((i) => <LinhaItem key={`${i.id}-${i.numeroItem}`} rdo={rdo} item={i} onAtualizado={onAtualizado} />)}
      {rdo.servicos.length === 0 ? <p className="muted">Cadastre um serviço com TAG para incluir itens.</p> : (
        <form className="linha-card nova" aria-label="Novo item executado" onSubmit={async (e) => { e.preventDefault(); if (await executar(() => enviar("POST", `/api/rdos/${rdo.id}/itens`, corpoItem(novo)))) setNovo(ITEM_VAZIO); }}>
          <strong>Adicionar item executado</strong>
          <CamposItem rdo={rdo} valor={novo} onChange={setNovo} />
          <Erro texto={erro} />
          <button className="button primary" type="submit" disabled={salvando}>Adicionar item</button>
        </form>
      )}
    </Bloco>
  );
}

// --------------------------------------------------------------------- vistos

function Vistos({ rdo, opcoes, onAtualizado }: Props) {
  const { erro, salvando, executar } = useGravacao(onAtualizado);
  return (
    <Bloco titulo="Vistos" contagem={rdo.vistos.length}>
      <p className="muted">Escolha entre os vistos cadastrados (um por tipo). Pelo menos um é necessário para emitir.</p>
      <div className="form-grid">
        {VISTO_TIPOS.map((tipo) => {
          const atual = rdo.vistos.find((v) => v.tipoVisto === tipo);
          const lista = opcoes.vistos.filter((v) => v.tipoVisto === tipo);
          return (
            <div key={tipo}>
              <label>{ROTULO_VISTO[tipo]}
                <select value={atual?.vistoCadastradoId ?? ""} disabled={salvando}
                  onChange={(e) => e.target.value && executar(() => enviar("PUT", `/api/rdos/${rdo.id}/vistos`, { vistoCadastradoId: e.target.value }))}>
                  <option value="">{lista.length ? "Sem visto" : "Nenhum cadastrado"}</option>
                  {lista.map((v) => <option key={v.id} value={v.id}>{v.nomeResponsavel}</option>)}
                  {atual && !lista.some((v) => v.id === atual.vistoCadastradoId) && <option value={atual.vistoCadastradoId}>{atual.nomeResponsavel}</option>}
                </select>
              </label>
              {atual && <button type="button" className="text-button" disabled={salvando} onClick={() => executar(() => enviar("DELETE", `/api/rdos/${rdo.id}/vistos/${tipo}`))}>Remover visto</button>}
            </div>
          );
        })}
      </div>
      <Erro texto={erro} />
    </Bloco>
  );
}
