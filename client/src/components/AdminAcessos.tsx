import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, enviar } from "../api";

const ROTULO_PERFIL: Record<string, string> = { ADMINISTRADOR: "Administrador", EMITENTE: "Emitente", RESPONSAVEL: "Responsável", PLANEJAMENTO: "Planejamento" };
const quando = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR") : "—");

function useCarga<T>(caminho: string) {
  const [dados, setDados] = useState<T | null>(null);
  const [erro, setErro] = useState("");
  const recarregar = useCallback(async () => {
    try { setDados(await api<T>(caminho)); setErro(""); } catch (e) { setErro((e as Error).message); }
  }, [caminho]);
  useEffect(() => { void recarregar(); }, [recarregar]);
  return { dados, erro, setErro, recarregar };
}

// ------------------------------------------------------------ AD01: resumo

interface Resumo {
  usuariosAtivos: Record<string, number>;
  convites: Record<string, number>;
  rdosPorStatus: Record<string, number>;
  cadastrosAtivos: Record<string, number>;
  pendencias: string[];
}

export function ResumoAdmin() {
  const { dados, erro } = useCarga<Resumo>("/api/admin/resumo");
  if (erro) return <p className="message" role="alert">{erro}</p>;
  if (!dados) return <p className="muted">Carregando resumo…</p>;
  const grupo = (titulo: string, valores: Record<string, number>, rotulos?: Record<string, string>) => (
    <div className="panel resumo-card">
      <h3>{titulo}</h3>
      {Object.keys(valores).length === 0 ? <p className="muted">Nenhum registro.</p> : (
        <ul>{Object.entries(valores).map(([k, v]) => <li key={k}><span>{rotulos?.[k] ?? k.replaceAll("_", " ")}</span><strong>{v}</strong></li>)}</ul>
      )}
    </div>
  );
  return (
    <div className="resumo-admin" data-testid="resumo-admin">
      <div className="resumo-cards">
        {grupo("Usuários ativos", dados.usuariosAtivos, ROTULO_PERFIL)}
        {grupo("Convites não aceitos", dados.convites)}
        {grupo("RDOs por status", dados.rdosPorStatus)}
        {grupo("Cadastros ativos", dados.cadastrosAtivos)}
      </div>
      <div className="panel wide">
        <h3>Pendências operacionais</h3>
        {dados.pendencias.length === 0 ? <p className="muted">Nenhuma pendência.</p> : <ul>{dados.pendencias.map((p) => <li key={p}>{p}</li>)}</ul>}
      </div>
    </div>
  );
}

// ------------------------------------------------ AD02: usuários e convites

interface Usuario { id: string; nome: string; email: string; perfil: string; ativo: boolean; funcionarioNome: string | null; matricula: string | null; ultimoLoginEm: string | null }
interface Convite { id: string; email: string; perfilDestino: string; funcionarioNome: string | null; status: "PENDENTE" | "ACEITO" | "EXPIRADO" | "REVOGADO"; expiraEm: string }
interface FuncionarioLista { id: string; matricula: string; nome: string; nivelAcesso: string; ativo: boolean; usuarioPerfil: string | null }
interface ConviteComToken extends Convite { token: string; validadeHoras: number }

export function UsuariosConvites() {
  const usuarios = useCarga<{ itens: Usuario[] }>("/api/admin/usuarios");
  const convites = useCarga<{ itens: Convite[] }>("/api/admin/convites");
  const funcionarios = useCarga<{ itens: FuncionarioLista[] }>("/api/admin/funcionarios");
  const [form, setForm] = useState({ email: "", perfilDestino: "EMITENTE", funcionarioId: "" });
  const [erro, setErro] = useState("");
  const [link, setLink] = useState<{ email: string; url: string; horas: number } | null>(null);

  const exibirLink = (c: ConviteComToken) => setLink({ email: c.email, url: `${window.location.origin}/convite/${c.token}`, horas: c.validadeHoras });
  const recarregarTudo = async () => { await Promise.all([usuarios.recarregar(), convites.recarregar(), funcionarios.recarregar()]); };
  const executar = async (acao: () => Promise<unknown>) => {
    try { await acao(); setErro(""); await recarregarTudo(); } catch (e) { setErro((e as Error).message); }
  };

  const nivelNecessario = form.perfilDestino === "EMITENTE" ? "N2" : form.perfilDestino === "RESPONSAVEL" ? "N3" : null;
  const elegiveis = (funcionarios.dados?.itens ?? []).filter((f) => f.ativo && f.nivelAcesso === nivelNecessario && !f.usuarioPerfil);

  const convidar = (e: FormEvent) => {
    e.preventDefault();
    return executar(async () => {
      const criado = await enviar<ConviteComToken>("POST", "/api/admin/convites", { email: form.email, perfilDestino: form.perfilDestino, ...(nivelNecessario ? { funcionarioId: form.funcionarioId } : {}) });
      exibirLink(criado);
      setForm({ ...form, email: "", funcionarioId: "" });
    });
  };

  return (
    <div className="panel wide" data-testid="usuarios-convites">
      <div className="panel-title"><h2>Usuários e convites</h2></div>
      <form className="form-grid" onSubmit={convidar} aria-label="Novo convite">
        <label>E-mail<input type="email" maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
        <label>Perfil
          <select value={form.perfilDestino} onChange={(e) => setForm({ ...form, perfilDestino: e.target.value, funcionarioId: "" })}>
            <option value="EMITENTE">Emitente (N2)</option><option value="RESPONSAVEL">Responsável (N3)</option><option value="PLANEJAMENTO">Planejamento</option>
          </select>
        </label>
        {nivelNecessario && (
          <label>Funcionário {nivelNecessario}
            <select value={form.funcionarioId} onChange={(e) => setForm({ ...form, funcionarioId: e.target.value })} required>
              <option value="">{elegiveis.length ? "Selecione" : `Nenhum ${nivelNecessario} ativo sem conta`}</option>
              {elegiveis.map((f) => <option key={f.id} value={f.id}>{f.matricula} · {f.nome}</option>)}
            </select>
          </label>
        )}
        {erro && <p className="message full" role="alert">{erro}</p>}
        <button className="button primary" type="submit">Gerar convite</button>
      </form>

      {link && (
        <div className="aviso-link" role="status" data-testid="link-convite">
          <strong>Link de convite para {link.email}</strong>
          <p className="muted">Válido por {link.horas} horas e de uso único. Ele é exibido somente agora: copie e envie ao convidado.</p>
          <input readOnly aria-label="Link do convite" value={link.url} onFocus={(e) => e.currentTarget.select()} />
          <div className="acoes">
            <button type="button" className="secundario" onClick={() => navigator.clipboard?.writeText(link.url)}>Copiar link</button>
            <button type="button" className="text-button" onClick={() => setLink(null)}>Ocultar</button>
          </div>
        </div>
      )}

      <h3>Convites</h3>
      <ul className="cadastro-lista">
        {(convites.dados?.itens ?? []).map((c) => (
          <li key={c.id}>
            <span className="nome">{c.email}<small>{ROTULO_PERFIL[c.perfilDestino]}{c.funcionarioNome ? ` · ${c.funcionarioNome}` : ""} · expira {quando(c.expiraEm)}</small></span>
            <span className={`status ${c.status === "ACEITO" ? "done" : c.status === "PENDENTE" ? "" : "revoked"}`}>{c.status}</span>
            {c.status !== "ACEITO" && (
              <span className="acoes">
                <button type="button" className="secundario" onClick={() => executar(async () => exibirLink(await enviar<ConviteComToken>("POST", `/api/admin/convites/${c.id}/reenviar`)))}>Reenviar</button>
                {c.status !== "REVOGADO" && <button type="button" className="perigo" onClick={() => executar(() => enviar("POST", `/api/admin/convites/${c.id}/revogar`))}>Revogar</button>}
              </span>
            )}
          </li>
        ))}
      </ul>
      {convites.dados?.itens.length === 0 && <p className="muted">Nenhum convite.</p>}

      <h3>Contas</h3>
      <ul className="cadastro-lista">
        {(usuarios.dados?.itens ?? []).map((u) => (
          <li key={u.id}>
            <span className="nome">{u.nome}<small>{u.email} · {ROTULO_PERFIL[u.perfil] ?? u.perfil}{u.funcionarioNome ? ` · ${u.matricula} ${u.funcionarioNome}` : ""} · último acesso {quando(u.ultimoLoginEm)}</small></span>
            <span className={`status ${u.ativo ? "done" : "revoked"}`}>{u.ativo ? "Ativa" : "Desativada"}</span>
            <span className="acoes">
              <button type="button" className={u.ativo ? "perigo" : "secundario"} onClick={() => executar(() => enviar("PATCH", `/api/admin/usuarios/${u.id}`, { ativo: !u.ativo }))}>{u.ativo ? "Desativar" : "Reativar"}</button>
            </span>
          </li>
        ))}
      </ul>
      {(usuarios.erro || convites.erro) && <p className="message" role="alert">{usuarios.erro || convites.erro}</p>}
    </div>
  );
}

// -------------------------------------------------------------- segurança

interface LogSeg { id: string; evento: string; usuarioNome: string | null; email: string | null; ip: string | null; ocorridoEm: string }

export function LogsSeguranca() {
  const [evento, setEvento] = useState("");
  const { dados, erro } = useCarga<{ itens: LogSeg[] }>(`/api/admin/logs-seguranca?limite=100${evento ? `&evento=${evento}` : ""}`);
  return (
    <div className="panel wide">
      <div className="panel-title"><h2>Log de segurança</h2><span>{dados?.itens.length ?? 0}</span></div>
      <label>Evento
        <select value={evento} onChange={(e) => setEvento(e.target.value)}>
          <option value="">Todos</option>
          {["LOGIN_OK", "LOGIN_FALHA", "LOGOUT", "CONVITE_ENVIADO", "CONVITE_ACEITO", "CONVITE_REVOGADO", "CONVITE_REENVIADO", "CONTA_ATIVADA", "CONTA_DESATIVADA"].map((e) => <option key={e} value={e}>{e}</option>)}
        </select>
      </label>
      {erro && <p className="message" role="alert">{erro}</p>}
      <div className="tabela-rolagem resumo">
        <table><thead><tr><th>Quando</th><th>Evento</th><th>Usuário / e-mail</th><th>IP</th></tr></thead>
          <tbody>{(dados?.itens ?? []).map((l) => <tr key={l.id}><td>{quando(l.ocorridoEm)}</td><td>{l.evento}</td><td>{l.usuarioNome ?? l.email ?? "—"}</td><td>{l.ip ?? "—"}</td></tr>)}</tbody></table>
      </div>
    </div>
  );
}
