export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...init.headers },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const detalhes: string[] = Array.isArray(body.faltando) ? body.faltando : [];
    const mensagem = body.error?.message ?? body.erro ?? "Não foi possível concluir a operação.";
    throw new Error(detalhes.length ? `${mensagem} ${detalhes.join(" ")}` : mensagem);
  }
  return (response.status === 204 ? null : await response.json()) as T;
}

export const enviar = <T = any>(metodo: "POST" | "PATCH" | "PUT" | "DELETE", caminho: string, corpo?: unknown) =>
  api<T>(caminho, { method: metodo, ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }) });
