import { useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { api, enviar } from "./api";
import { AccessLayout } from "./components/AccessLayout";
import { AceitarConvite } from "./components/AceitarConvite";
import { AdminCadastros } from "./components/AdminCadastros";
import { FormularioRdo } from "./components/FormularioRdo";
import { ResumoRdo } from "./components/ResumoRdo";
import { RDO_TIPOS, ROTULOS_TIPO, type OpcoesRdo, type RdoCompleto, type RdoResumo, type RdoTipo, type UsuarioAtual } from "./domain/rdo";
import { CaixaResponsavelPage } from "./pages/CaixaResponsavelPage";
import { DetalheRdoPage } from "./pages/DetalheRdoPage";

interface User extends UsuarioAtual { nome: string; email: string }

function Brand() {
  return <div className="brand"><span className="brand-mark">P</span><span>PRINER</span></div>;
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [rdos, setRdos] = useState<RdoResumo[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();
  const location = useLocation();

  const refresh = useCallback(async () => {
    const data = await api<{ rdos: RdoResumo[] }>("/api/rdos");
    setRdos(data.rdos);
  }, []);

  useEffect(() => {
    api("/api/auth/me").then((data) => setUser(data.user)).catch(() => {}).finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    if (user) refresh().catch((e) => setError(e.message));
  }, [user, refresh]);

  const login = async (email: string, password: string) => {
    try {
      const data = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      setUser(data.user);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const convite = /^\/convite\/([0-9a-fA-F]{64})\/?$/.exec(location.pathname);
  if (convite) return <AceitarConvite token={convite[1]} onConcluir={() => navigate("/")} />;
  if (loading) return <main className="loading">Carregando o Sistema de RDO...</main>;
  if (!user) return <Login onLogin={login} error={error} />;

  const admin = user.perfil === "ADMINISTRADOR";
  return (
    <main className="dashboard">
      <header>
        <Brand />
        <nav className="main-nav" aria-label="Principal">
          <button type="button" className="text-button" onClick={() => navigate("/responsavel")}>RDOs</button>
          {admin && <button type="button" className="text-button" onClick={() => navigate("/admin")}>Cadastros</button>}
        </nav>
        <div className="user-menu"><span>{user.nome} · {user.perfil}</span><button className="text-button" onClick={async () => {
          try { await api("/api/auth/logout", { method: "POST" }); setUser(null); setRdos([]); }
          catch (e) { setError((e as Error).message); }
        }}>Sair</button></div>
      </header>
      <section className="dashboard-heading">
        <p className="section-label">Sistema de RDO Digital</p>
        <h1>{admin ? "Cadastros e RDOs" : "Registros Diários de Obra"}</h1>
        <p>{admin ? "Mantenha funcionários, áreas, fiscais, pacotes e vistos usados no preenchimento dos RDOs." : "Acompanhe os RDOs disponíveis para o seu perfil."}</p>
      </section>
      {error && <p className="message" role="alert">{error}</p>}
      <Routes>
        <Route path="/admin" element={admin ? <AdminCadastros /> : <Navigate to="/responsavel" replace />} />
        <Route path="/responsavel" element={<>
          <CreateRdo user={user} onCreated={async (id) => { await refresh(); navigate(`/rdos/${id}`); }} />
          <CaixaResponsavelPage usuario={user} rdos={rdos} onAbrir={(id) => navigate(`/rdos/${id}`)} />
          <section className="panel"><div className="panel-title"><h2>Meus RDOs</h2><span>{rdos.length}</span></div>
            {rdos.length === 0 ? <p className="muted">Nenhum RDO disponível.</p> : <ul className="rdo-list">{rdos.map((rdo) => <li key={rdo.id}><button className="rdo-link" onClick={() => navigate(`/rdos/${rdo.id}`)}>{rdo.numero ?? "Rascunho"}<small>{ROTULOS_TIPO[rdo.tipo]}{rdo.dataServico ? ` · ${rdo.dataServico}` : ""} · {rdo.status}</small></button></li>)}</ul>}
          </section>
        </>} />
        <Route path="/rdos/:id/*" element={<RdoDetail user={user} refresh={refresh} />} />
        <Route path="*" element={<Navigate to={admin ? "/admin" : "/responsavel"} replace />} />
      </Routes>
    </main>
  );
}

function Login({ onLogin, error }: { onLogin: (email: string, password: string) => Promise<void>; error: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  return (
    <AccessLayout>
      <Brand />
      <p className="section-label">Acesso restrito</p>
      <h2>Bem-vindo de volta.</h2>
      <p className="muted">Entre com sua conta para continuar.</p>
      <form onSubmit={async (event) => { event.preventDefault(); setSubmitting(true); await onLogin(email, password); setSubmitting(false); }}>
        <label>E-mail<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" required /></label>
        <label>Senha<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>
        {error && <p className="message" role="alert">{error}</p>}
        <button className="button primary" type="submit" disabled={submitting}>{submitting ? "Entrando..." : "Entrar"}<span>→</span></button>
      </form>
      <p className="fine-print">Contas são criadas pelo administrador do sistema.</p>
    </AccessLayout>
  );
}

function CreateRdo({ user, onCreated }: { user: User; onCreated: (id: string) => Promise<void> }) {
  const [leaders, setLeaders] = useState<{ id: string; nome: string }[]>([]);
  const [tipo, setTipo] = useState<RdoTipo>("ISOLAMENTO_TORRES");
  const [leader, setLeader] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (user.perfil === "EMITENTE") {
      api<{ responsaveis: { id: string; nome: string }[] }>("/api/rdos/responsaveis").then((data) => { setLeaders(data.responsaveis); setLeader(data.responsaveis[0]?.id ?? ""); }).catch((e) => setError(e.message));
    }
  }, [user.perfil]);
  if (user.perfil !== "EMITENTE") return null;
  return <section className="panel"><h2>Novo RDO</h2>
    {leaders.length === 0 ? <p className="muted">Nenhum responsável ativo cadastrado no banco.</p> : <form onSubmit={async (event) => {
      event.preventDefault(); setError("");
      try { const data = await enviar<RdoCompleto>("POST", "/api/rdos", { tipo, responsavelLiderId: leader }); await onCreated(data.id); }
      catch (e) { setError((e as Error).message); }
    }}>
      <label>Tipo<select value={tipo} onChange={(event) => setTipo(event.target.value as RdoTipo)}>{RDO_TIPOS.map((value) => <option key={value} value={value}>{ROTULOS_TIPO[value]}</option>)}</select></label>
      <label>Responsável<select required value={leader} onChange={(event) => setLeader(event.target.value)}>{leaders.map((item) => <option key={item.id} value={item.id}>{item.nome}</option>)}</select></label>
      {error && <p className="message" role="alert">{error}</p>}
      <button className="button primary" type="submit">Criar rascunho <span>→</span></button>
    </form>}
  </section>;
}

function RdoDetail({ user, refresh }: { user: User; refresh: () => Promise<void> }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [rdo, setRdo] = useState<RdoCompleto | null>(null);
  const [opcoes, setOpcoes] = useState<OpcoesRdo | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let ativo = true;
    setRdo(null);
    api<RdoCompleto>(`/api/rdos/${id}`).then((data) => { if (ativo) setRdo(data); }).catch((e) => { if (ativo) setError(e.message); });
    return () => { ativo = false; };
  }, [id]);
  useEffect(() => {
    if (user.perfil === "EMITENTE") api<OpcoesRdo>("/api/rdos/opcoes").then(setOpcoes).catch((e) => setError(e.message));
  }, [user.perfil]);

  const voltar = <button className="back-button" onClick={() => navigate("/responsavel")}>← Voltar à lista</button>;
  if (error && !rdo) return <>{voltar}<p className="message" role="alert">{error}</p></>;
  if (!rdo) return <p className="muted">Carregando RDO…</p>;

  const aplicar = async (promessa: Promise<RdoCompleto | null>) => {
    try { setError(""); const novo = await promessa; if (novo) setRdo(novo); await refresh(); }
    catch (e) { setError((e as Error).message); }
  };
  const aposGravar = (novo: RdoCompleto) => { setRdo(novo); void refresh().catch(() => {}); };
  const editavel = user.perfil === "EMITENTE" && rdo.emitidoPorUsuarioId === user.id && (rdo.status === "RASCUNHO" || rdo.status === "DEVOLVIDO");

  return <>
    {voltar}
    {error && <p className="message" role="alert">{error}</p>}
    <DetalheRdoPage rdo={rdo} usuario={user}
      onEmitir={() => aplicar(enviar<RdoCompleto>("POST", `/api/rdos/${rdo.id}/emitir`))}
      onAprovar={() => aplicar(enviar("POST", `/api/rdos/${rdo.id}/revisar`, { decisao: "APROVADO" }).then(() => api<RdoCompleto>(`/api/rdos/${rdo.id}`)))}
      onDevolver={async () => { const observacao = window.prompt("Informe o motivo da devolução:"); if (observacao) await aplicar(enviar("POST", `/api/rdos/${rdo.id}/revisar`, { decisao: "DEVOLVIDO", observacao }).then(() => api<RdoCompleto>(`/api/rdos/${rdo.id}`))); }}
      onArquivar={() => aplicar(enviar("POST", `/api/rdos/${rdo.id}/arquivar`).then(() => api<RdoCompleto>(`/api/rdos/${rdo.id}`)))}
      onTipoChange={(tipo: RdoTipo) => aplicar(enviar<RdoCompleto>("PATCH", `/api/rdos/${rdo.id}`, { tipo }))}
    />
    {rdo.status === "DEVOLVIDO" && rdo.ultimaDevolucao && editavel && <p className="message panel wide" role="status">Devolvido pelo responsável: {rdo.ultimaDevolucao}</p>}
    {editavel && opcoes ? <FormularioRdo rdo={rdo} opcoes={opcoes} onAtualizado={aposGravar} /> : editavel ? <p className="muted">Carregando formulário…</p> : <ResumoRdo rdo={rdo} />}
  </>;
}
