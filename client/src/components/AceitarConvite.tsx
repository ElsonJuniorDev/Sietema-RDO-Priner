import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, enviar } from "../api";
import { AccessLayout } from "./AccessLayout";

interface Previa { email: string; perfilDestino: string; nomeSugerido: string }
const ROTULO_PERFIL: Record<string, string> = { EMITENTE: "Emitente", RESPONSAVEL: "Responsável", PLANEJAMENTO: "Planejamento" };

/** AC02: tela publica. Valida o convite, confirma o nome e cria a senha. Nao inicia sessao. */
export function AceitarConvite({ token, onConcluir }: { token: string; onConcluir: () => void }) {
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [erro, setErro] = useState("");
  const [nome, setNome] = useState("");
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [concluido, setConcluido] = useState(false);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    api<Previa>(`/api/convites/${token}`).then((p) => { setPrevia(p); setNome(p.nomeSugerido); }).catch((e: Error) => setErro(e.message));
  }, [token]);

  const submeter = async (e: FormEvent) => {
    e.preventDefault();
    if (senha !== confirmacao) return setErro("As senhas não conferem.");
    setErro("");
    setEnviando(true);
    try {
      await enviar("POST", `/api/convites/${token}/aceitar`, { nome, senha });
      setConcluido(true);
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <AccessLayout>
      <div data-testid="aceitar-convite">
        <h1>Ativar acesso</h1>
        {concluido ? (
          <>
            <p role="status">Conta criada. Entre com seu e-mail e a senha que você definiu.</p>
            <button className="button primary" type="button" onClick={onConcluir}>Ir para o login</button>
          </>
        ) : !previa ? (
          erro ? <p className="message" role="alert">{erro}</p> : <p className="muted">Validando convite…</p>
        ) : (
          <form onSubmit={submeter} aria-label="Criar senha">
            <p className="muted">Convite para <strong>{previa.email}</strong> · perfil {ROTULO_PERFIL[previa.perfilDestino] ?? previa.perfilDestino}</p>
            <label>Nome<input value={nome} maxLength={120} onChange={(e) => setNome(e.target.value)} required autoComplete="name" /></label>
            <label>Senha (mínimo de 12 caracteres)<input type="password" minLength={12} maxLength={128} value={senha} onChange={(e) => setSenha(e.target.value)} required autoComplete="new-password" /></label>
            <label>Confirmar senha<input type="password" minLength={12} maxLength={128} value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} required autoComplete="new-password" /></label>
            {erro && <p className="message" role="alert">{erro}</p>}
            <button className="button primary" type="submit" disabled={enviando}>{enviando ? "Criando..." : "Criar senha e ativar"}</button>
          </form>
        )}
      </div>
    </AccessLayout>
  );
}
