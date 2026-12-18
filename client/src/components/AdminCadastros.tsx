import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, enviar } from "../api";
import { VISTO_TIPOS, type VistoTipo } from "../domain/rdo";
import { LogsSeguranca, ResumoAdmin, UsuariosConvites } from "./AdminAcessos";

type Aba = "resumo" | "usuarios" | "seguranca" | "funcionarios" | "cargos" | "areas" | "fiscais" | "pacotes" | "vistos";
const ABAS: { id: Aba; rotulo: string }[] = [
  { id: "resumo", rotulo: "Resumo" },
  { id: "usuarios", rotulo: "Usuários e convites" },
  { id: "funcionarios", rotulo: "Funcionários" },
  { id: "cargos", rotulo: "Cargos" },
  { id: "areas", rotulo: "Áreas" },
  { id: "fiscais", rotulo: "Fiscais" },
  { id: "pacotes", rotulo: "Pacotes" },
  { id: "vistos", rotulo: "Vistos" },
  { id: "seguranca", rotulo: "Segurança" },
];
const ROTULO_VISTO: Record<VistoTipo, string> = { ENCARREGADO: "Encarregado", SUPERVISOR: "Supervisor", CLIENTE: "Cliente" };

export function AdminCadastros({ abaInicial = "resumo" }: { abaInicial?: Aba }) {
  const [aba, setAba] = useState<Aba>(abaInicial);
  return (
    <section className="admin" data-testid="admin-cadastros">
      <nav className="tabs" aria-label="Cadastros">
        {ABAS.map((a) => (
          <button key={a.id} type="button" role="tab" aria-selected={aba === a.id} className={aba === a.id ? "ativa" : ""} onClick={() => setAba(a.id)}>{a.rotulo}</button>
        ))}
      </nav>
      {aba === "resumo" && <ResumoAdmin />}
      {aba === "usuarios" && <UsuariosConvites />}
      {aba === "seguranca" && <LogsSeguranca />}
      {aba === "funcionarios" && <Funcionarios />}
      {aba === "vistos" && <Vistos />}
      {(aba === "cargos" || aba === "areas" || aba === "fiscais" || aba === "pacotes") && (
        <CadastroSimples key={aba} recurso={aba} rotulo={ABAS.find((a) => a.id === aba)!.rotulo} />
      )}
    </section>
  );
}

/** Carrega a lista do recurso e expoe recarregar(); erros aparecem no painel. */
function useLista<T>(recurso: string) {
  const [itens, setItens] = useState<T[]>([]);
  const [erro, setErro] = useState("");
  const recarregar = useCallback(async () => {
    try {
      setItens((await api<{ itens: T[] }>(`/api/admin/${recurso}`)).itens);
      setErro("");
    } catch (e) {
      setErro((e as Error).message);
    }
  }, [recurso]);
  useEffect(() => { void recarregar(); }, [recarregar]);
  return { itens, erro, setErro, recarregar };
}

const Situacao = ({ ativo }: { ativo: boolean }) => <span className={`status ${ativo ? "done" : "revoked"}`}>{ativo ? "Ativo" : "Inativo"}</span>;

// ------------------------------------------------- cargos, áreas, fiscais, pacotes

interface ItemSimples { id: string; nome: string; ativo: boolean }

function CadastroSimples({ recurso, rotulo }: { recurso: string; rotulo: string }) {
  const { itens, erro, setErro, recarregar } = useLista<ItemSimples>(recurso);
  const [novo, setNovo] = useState("");
  const [editando, setEditando] = useState<{ id: string; nome: string } | null>(null);

  const executar = async (acao: () => Promise<unknown>) => {
    try { await acao(); setErro(""); await recarregar(); return true; }
    catch (e) { setErro((e as Error).message); return false; }
  };
  const criar = async (e: FormEvent) => {
    e.preventDefault();
    if (await executar(() => enviar("POST", `/api/admin/${recurso}`, { nome: novo }))) setNovo("");
  };

  return (
    <div className="panel wide">
      <div className="panel-title"><h2>{rotulo}</h2><span>{itens.length}</span></div>
      <form className="inline-form" onSubmit={criar} aria-label={`Novo registro de ${rotulo}`}>
        <label>Nome<input value={novo} maxLength={150} onChange={(e) => setNovo(e.target.value)} required /></label>
        <button className="button primary" type="submit">Adicionar</button>
      </form>
      {erro && <p className="message" role="alert">{erro}</p>}
      <ul className="cadastro-lista">
        {itens.map((item) => (
          <li key={item.id}>
            {editando?.id === item.id ? (
              <form className="inline-form" onSubmit={async (e) => { e.preventDefault(); if (await executar(() => enviar("PATCH", `/api/admin/${recurso}/${item.id}`, { nome: editando.nome }))) setEditando(null); }}>
                <input aria-label="Nome" value={editando.nome} maxLength={150} onChange={(e) => setEditando({ id: item.id, nome: e.target.value })} required />
                <button type="submit" className="secundario">Salvar</button>
                <button type="button" className="text-button" onClick={() => setEditando(null)}>Cancelar</button>
              </form>
            ) : (
              <>
                <span className="nome">{item.nome}</span>
                <Situacao ativo={item.ativo} />
                <span className="acoes">
                  <button type="button" className="secundario" onClick={() => setEditando({ id: item.id, nome: item.nome })}>Editar</button>
                  <button type="button" className="secundario" onClick={() => executar(() => enviar("PATCH", `/api/admin/${recurso}/${item.id}`, { ativo: !item.ativo }))}>{item.ativo ? "Inativar" : "Reativar"}</button>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      {itens.length === 0 && !erro && <p className="muted">Nenhum registro cadastrado.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- funcionários

interface Funcionario { id: string; matricula: string; nome: string; cargoId: string; cargoNome: string; nivelAcesso: "N1" | "N2" | "N3"; ativo: boolean; usuarioPerfil: string | null }
const VAZIO = { matricula: "", nome: "", cargoId: "", nivelAcesso: "N1" };

function Funcionarios() {
  const { itens, erro, setErro, recarregar } = useLista<Funcionario>("funcionarios");
  const [cargos, setCargos] = useState<ItemSimples[]>([]);
  const [form, setForm] = useState(VAZIO);
  const [editando, setEditando] = useState<string | null>(null);

  useEffect(() => {
    api<{ itens: ItemSimples[] }>("/api/admin/cargos").then((d) => setCargos(d.itens.filter((c) => c.ativo))).catch((e: Error) => setErro(e.message));
  }, [setErro]);

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    try {
      if (editando) await enviar("PATCH", `/api/admin/funcionarios/${editando}`, form);
      else await enviar("POST", "/api/admin/funcionarios", form);
      setForm(VAZIO); setEditando(null); setErro(""); await recarregar();
    } catch (err) { setErro((err as Error).message); }
  };
  const alternar = async (f: Funcionario) => {
    try { await enviar("PATCH", `/api/admin/funcionarios/${f.id}`, { ativo: !f.ativo }); setErro(""); await recarregar(); }
    catch (err) { setErro((err as Error).message); }
  };

  return (
    <div className="panel wide">
      <div className="panel-title"><h2>Funcionários e níveis de acesso</h2><span>{itens.length}</span></div>
      <p className="muted">N1 e N2 compõem a equipe do RDO; N3 é o responsável líder. O nível de quem já tem conta não pode ficar incompatível com o perfil.</p>
      <form onSubmit={salvar} className="form-grid" aria-label={editando ? "Editar funcionário" : "Novo funcionário"}>
        <label>Matrícula<input value={form.matricula} maxLength={30} onChange={(e) => setForm({ ...form, matricula: e.target.value })} required /></label>
        <label>Nome<input value={form.nome} maxLength={150} onChange={(e) => setForm({ ...form, nome: e.target.value })} required /></label>
        <label>Cargo
          <select value={form.cargoId} onChange={(e) => setForm({ ...form, cargoId: e.target.value })} required>
            <option value="">Selecione</option>
            {cargos.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </label>
        <label>Nível de acesso
          <select value={form.nivelAcesso} onChange={(e) => setForm({ ...form, nivelAcesso: e.target.value })}>
            <option value="N1">N1 · Executante</option><option value="N2">N2 · Encarregado</option><option value="N3">N3 · Supervisor / responsável</option>
          </select>
        </label>
        {erro && <p className="message full" role="alert">{erro}</p>}
        <div className="acoes full">
          <button className="button primary" type="submit">{editando ? "Salvar alterações" : "Adicionar funcionário"}</button>
          {editando && <button type="button" className="text-button" onClick={() => { setEditando(null); setForm(VAZIO); }}>Cancelar edição</button>}
        </div>
      </form>
      <ul className="cadastro-lista">
        {itens.map((f) => (
          <li key={f.id}>
            <span className="nome">{f.nome}<small>{f.matricula} · {f.cargoNome}{f.usuarioPerfil ? ` · conta ${f.usuarioPerfil}` : ""}</small></span>
            <span className="status">{f.nivelAcesso}</span>
            <Situacao ativo={f.ativo} />
            <span className="acoes">
              <button type="button" className="secundario" onClick={() => { setEditando(f.id); setForm({ matricula: f.matricula, nome: f.nome, cargoId: f.cargoId, nivelAcesso: f.nivelAcesso }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Editar</button>
              <button type="button" className="secundario" onClick={() => alternar(f)}>{f.ativo ? "Inativar" : "Reativar"}</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------- vistos

interface VistoCad { id: string; nomeResponsavel: string; tipoVisto: VistoTipo; ativo: boolean }

function Vistos() {
  const { itens, erro, setErro, recarregar } = useLista<VistoCad>("vistos");
  const [form, setForm] = useState<{ nomeResponsavel: string; tipoVisto: VistoTipo }>({ nomeResponsavel: "", tipoVisto: "ENCARREGADO" });
  const executar = async (acao: () => Promise<unknown>) => {
    try { await acao(); setErro(""); await recarregar(); return true; }
    catch (e) { setErro((e as Error).message); return false; }
  };
  return (
    <div className="panel wide">
      <div className="panel-title"><h2>Vistos cadastrados</h2><span>{itens.length}</span></div>
      <form className="inline-form" aria-label="Novo visto" onSubmit={async (e) => { e.preventDefault(); if (await executar(() => enviar("POST", "/api/admin/vistos", form))) setForm({ ...form, nomeResponsavel: "" }); }}>
        <label>Responsável<input value={form.nomeResponsavel} maxLength={150} onChange={(e) => setForm({ ...form, nomeResponsavel: e.target.value })} required /></label>
        <label>Tipo
          <select value={form.tipoVisto} onChange={(e) => setForm({ ...form, tipoVisto: e.target.value as VistoTipo })}>
            {VISTO_TIPOS.map((t) => <option key={t} value={t}>{ROTULO_VISTO[t]}</option>)}
          </select>
        </label>
        <button className="button primary" type="submit">Adicionar</button>
      </form>
      {erro && <p className="message" role="alert">{erro}</p>}
      <ul className="cadastro-lista">
        {itens.map((v) => (
          <li key={v.id}>
            <span className="nome">{v.nomeResponsavel}</span>
            <span className="status">{ROTULO_VISTO[v.tipoVisto]}</span>
            <Situacao ativo={v.ativo} />
            <span className="acoes">
              <button type="button" className="secundario" onClick={() => executar(() => enviar("PATCH", `/api/admin/vistos/${v.id}`, { ativo: !v.ativo }))}>{v.ativo ? "Inativar" : "Reativar"}</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
