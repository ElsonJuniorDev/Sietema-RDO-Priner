import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import type { Rdo, RdoTipo, UsuarioAtual } from "./domain/rdo";
import { CaixaResponsavelPage } from "./pages/CaixaResponsavelPage";
import { DetalheRdoPage } from "./pages/DetalheRdoPage";

interface User extends UsuarioAtual { nome: string; email: string }

async function api(path: string, init: RequestInit = {}) {
  const response = await fetch(path, {
    ...init,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...init.headers },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error?.message ?? body.erro ?? "Não foi possível concluir a operação.");
  }
  return response.status === 204 ? null : response.json();
}

function Brand() {
  return <div className="brand"><span className="brand-mark">P</span><span>PRINER</span></div>;
}

function AccessLayout({ children }: { children: ReactNode }) {
  return (
    <main className="access-layout">
      <aside className="access-copy">
        <span className="eyebrow">Sistema de RDO Digital</span>
        <h1>RDO mais ágil,<br />processo mais seguro.</h1>
        <p>Emissão e acompanhamento de Registros Diários de Obra para Acesso por Cordas.</p>
      </aside>
      <section className="access-card">{children}</section>
    </main>
  );
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [rdos, setRdos] = useState<Rdo[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  const refresh = async () => {
    const data = await api("/api/rdos");
    setRdos(data.rdos);
  };

  useEffect(() => {
    api("/api/auth/me").then((data) => setUser(data.user)).catch(() => {}).finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    if (user) refresh().catch((e) => setError(e.message));
  }, [user]);

  const login = async (email: string, password: string) => {
    try {
      const data = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      setUser(data.user);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (loading) return <main className="loading">Carregando o Sistema de RDO...</main>;
  if (!user) return <Login onLogin={login} error={error} />;

  return (
    <main className="dashboard">
      <header>
        <Brand />
        <div className="user-menu"><span>{user.nome} · {user.perfil}</span><button className="text-button" onClick={async () => {
          try { await api("/api/auth/logout", { method: "POST" }); setUser(null); setRdos([]); }
          catch (e) { setError((e as Error).message); }
        }}>Sair</button></div>
      </header>
      <section className="dashboard-heading">
        <p className="section-label">Sistema de RDO Digital</p>
        <h1>Registros Diários de Obra</h1>
        <p>Acompanhe os RDOs disponíveis para o seu perfil.</p>
      </section>
      {error && <p className="message" role="alert">{error}</p>}
      <Routes>
        <Route path="/responsavel" element={<>
          <CreateRdo user={user} onCreated={async (id) => { await refresh(); navigate(`/rdos/${id}`); }} />
          <CaixaResponsavelPage usuario={user} rdos={rdos} onAbrir={(id) => navigate(`/rdos/${id}`)} />
          <section className="panel"><div className="panel-title"><h2>Meus RDOs</h2><span>{rdos.length}</span></div>
            {rdos.length === 0 ? <p className="muted">Nenhum RDO disponível.</p> : <ul className="rdo-list">{rdos.map((rdo) => <li key={rdo.id}><button className="rdo-link" onClick={() => navigate(`/rdos/${rdo.id}`)}>{rdo.numero ?? "Rascunho"}<small>{rdo.tipo} · {rdo.status}</small></button></li>)}</ul>}
          </section>
        </>} />
        <Route path="/rdos/:id/*" element={<RdoDetail user={user} rdos={rdos} refresh={refresh} />} />
        <Route path="*" element={<Navigate to="/responsavel" replace />} />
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
    if (user.perfil === "EMITENTE" || user.perfil === "ADMINISTRADOR") {
      api("/api/rdos/responsaveis").then((data) => { setLeaders(data.responsaveis); setLeader(data.responsaveis[0]?.id ?? ""); }).catch((e) => setError(e.message));
    }
  }, [user.perfil]);
  if (!["EMITENTE", "ADMINISTRADOR"].includes(user.perfil)) return null;
  return <section className="panel"><h2>Novo RDO</h2>
    {leaders.length === 0 ? <p className="muted">Nenhum responsável ativo cadastrado no banco.</p> : <form onSubmit={async (event) => {
      event.preventDefault(); setError("");
      try { const data = await api("/api/rdos", { method: "POST", body: JSON.stringify({ tipo, responsavelLiderId: leader }) }); await onCreated(data.id); }
      catch (e) { setError((e as Error).message); }
    }}>
      <label>Tipo<select value={tipo} onChange={(event) => setTipo(event.target.value as RdoTipo)}>{["ISOLAMENTO_TORRES", "ISOLAMENTO_TUBULACOES", "PINTURA_TORRES", "PINTURA_TUBULACOES"].map((value) => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}</select></label>
      <label>Responsável<select required value={leader} onChange={(event) => setLeader(event.target.value)}>{leaders.map((item) => <option key={item.id} value={item.id}>{item.nome}</option>)}</select></label>
      {error && <p className="message" role="alert">{error}</p>}
      <button className="button primary" type="submit">Criar rascunho <span>→</span></button>
    </form>}
  </section>;
}

function RdoDetail({ user, rdos, refresh }: { user: User; rdos: Rdo[]; refresh: () => Promise<void> }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const rdo = rdos.find((item) => item.id === id);
  if (!rdo) return <p className="muted">Carregando RDO…</p>;
  const act = async (path: string, body?: unknown) => { await api(path, { method: body ? "POST" : "POST", ...(body ? { body: JSON.stringify(body) } : {}) }); await refresh(); };
  return <><button className="back-button" onClick={() => navigate("/responsavel")}>← Voltar à lista</button><DetalheRdoPage rdo={rdo} usuario={user}
    onEmitir={() => act(`/api/rdos/${rdo.id}/emitir`)}
    onAprovar={() => act(`/api/rdos/${rdo.id}/revisar`, { decisao: "APROVADO" })}
    onDevolver={async () => { const observacao = window.prompt("Informe o motivo da devolução:"); if (observacao) await act(`/api/rdos/${rdo.id}/revisar`, { decisao: "DEVOLVIDO", observacao }); }}
    onArquivar={() => act(`/api/rdos/${rdo.id}/arquivar`)}
    onTipoChange={async (tipo) => { await api(`/api/rdos/${rdo.id}`, { method: "PATCH", body: JSON.stringify({ tipo }) }); await refresh(); }}
  /></>;
}
