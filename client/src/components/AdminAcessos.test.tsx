import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AceitarConvite } from "./AceitarConvite";
import { AdminCadastros } from "./AdminCadastros";

afterEach(() => vi.restoreAllMocks());

function rotas(tabela: Record<string, unknown>) {
  const chamadas: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    chamadas.push({ url, init });
    const chave = `${init?.method ?? "GET"} ${url}`;
    if (!(chave in tabela)) return { ok: false, status: 404, json: async () => ({ erro: "sem rota" }) } as Response;
    const corpo = tabela[chave];
    const erro = corpo instanceof Error;
    return { ok: !erro, status: erro ? 409 : 200, json: async () => (erro ? { erro: corpo.message } : corpo) } as Response;
  }));
  return chamadas;
}

const funcionarios = { itens: [
  { id: "f2", matricula: "M2", nome: "Encarregado Livre", nivelAcesso: "N2", ativo: true, usuarioPerfil: null },
  { id: "f3", matricula: "M3", nome: "Encarregado Com Conta", nivelAcesso: "N2", ativo: true, usuarioPerfil: "EMITENTE" },
  { id: "f4", matricula: "M4", nome: "Supervisor Livre", nivelAcesso: "N3", ativo: true, usuarioPerfil: null },
] };

describe("Administração de acessos", () => {
  it("resumo mostra contagens e pendências operacionais", async () => {
    rotas({ "GET /api/admin/resumo": { usuariosAtivos: { EMITENTE: 2 }, convites: { PENDENTE: 1 }, rdosPorStatus: { RASCUNHO: 3 }, cadastrosAtivos: { areas: 1 }, pendencias: ["1 funcionário(s) N3 ativo(s) sem conta de Responsável."] } });
    render(<AdminCadastros />);
    expect(await screen.findByTestId("resumo-admin")).toBeInTheDocument();
    expect(screen.getByText(/N3 ativo\(s\) sem conta/)).toBeInTheDocument();
    expect(screen.getByText("RASCUNHO")).toBeInTheDocument();
  });

  it("gera convite oferecendo só funcionários do nível certo e sem conta, e exibe o link uma vez", async () => {
    const chamadas = rotas({
      "GET /api/admin/usuarios": { itens: [] },
      "GET /api/admin/convites": { itens: [] },
      "GET /api/admin/funcionarios": funcionarios,
      "POST /api/admin/convites": { id: "c1", email: "novo@x.com", perfilDestino: "EMITENTE", funcionarioNome: "Encarregado Livre", status: "PENDENTE", expiraEm: "2030-01-01T00:00:00Z", token: "a".repeat(64), validadeHoras: 48 },
    });
    render(<AdminCadastros abaInicial="usuarios" />);
    const form = await screen.findByRole("form", { name: "Novo convite" });
    const select = await within(form).findByLabelText(/Funcionário N2/);
    expect(within(select).queryByText(/Com Conta/)).toBeNull();
    expect(within(select).queryByText(/Supervisor Livre/)).toBeNull();
    await userEvent.type(within(form).getByLabelText("E-mail"), "novo@x.com");
    await userEvent.selectOptions(select, "f2");
    await userEvent.click(within(form).getByRole("button", { name: "Gerar convite" }));
    const campo = await screen.findByLabelText("Link do convite");
    expect(campo).toHaveValue(`${window.location.origin}/convite/${"a".repeat(64)}`);
    const post = chamadas.find((c) => c.init?.method === "POST")!;
    expect(JSON.parse(post.init!.body as string)).toEqual({ email: "novo@x.com", perfilDestino: "EMITENTE", funcionarioId: "f2" });
  });

  it("planejamento não pede funcionário; reenviar e revogar chamam a API; aceito não tem ações", async () => {
    const chamadas = rotas({
      "GET /api/admin/usuarios": { itens: [{ id: "u1", nome: "Ana", email: "ana@x.com", perfil: "EMITENTE", ativo: true, funcionarioNome: "Ana", matricula: "M1", ultimoLoginEm: null }] },
      "GET /api/admin/convites": { itens: [
        { id: "c1", email: "p@x.com", perfilDestino: "PLANEJAMENTO", funcionarioNome: null, status: "PENDENTE", expiraEm: "2030-01-01T00:00:00Z" },
        { id: "c2", email: "ok@x.com", perfilDestino: "EMITENTE", funcionarioNome: "Ana", status: "ACEITO", expiraEm: "2030-01-01T00:00:00Z" },
      ] },
      "GET /api/admin/funcionarios": funcionarios,
      "POST /api/admin/convites/c1/revogar": { id: "c1" },
      "PATCH /api/admin/usuarios/u1": { id: "u1", ativo: false },
    });
    render(<AdminCadastros abaInicial="usuarios" />);
    await userEvent.selectOptions(await screen.findByLabelText("Perfil"), "PLANEJAMENTO");
    expect(screen.queryByLabelText(/Funcionário N/)).toBeNull();
    expect(screen.getAllByRole("button", { name: "Reenviar" })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Revogar" }));
    await userEvent.click(screen.getByRole("button", { name: "Desativar" }));
    await waitFor(() => expect(chamadas.some((c) => c.url === "/api/admin/usuarios/u1" && c.init?.method === "PATCH")).toBe(true));
    expect(chamadas.some((c) => c.url === "/api/admin/convites/c1/revogar")).toBe(true);
  });

  it("log de segurança lista eventos e filtra pelo servidor", async () => {
    const chamadas = rotas({
      "GET /api/admin/logs-seguranca?limite=100": { itens: [{ id: "l1", evento: "LOGIN_OK", usuarioNome: "Ana", email: null, ip: "1.2.3.4", ocorridoEm: "2030-01-01T10:00:00Z" }] },
      "GET /api/admin/logs-seguranca?limite=100&evento=CONTA_DESATIVADA": { itens: [] },
    });
    render(<AdminCadastros abaInicial="seguranca" />);
    expect(await screen.findByText("LOGIN_OK")).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Evento"), "CONTA_DESATIVADA");
    await waitFor(() => expect(chamadas.some((c) => c.url.endsWith("evento=CONTA_DESATIVADA"))).toBe(true));
  });
});

describe("AceitarConvite", () => {
  it("valida o convite, exige senhas iguais e cria a conta sem iniciar sessão", async () => {
    const chamadas = rotas({
      [`GET /api/convites/${"b".repeat(64)}`]: { email: "n@x.com", perfilDestino: "RESPONSAVEL", nomeSugerido: "Beto" },
      [`POST /api/convites/${"b".repeat(64)}/aceitar`]: { ok: true },
    });
    const concluir = vi.fn();
    render(<AceitarConvite token={"b".repeat(64)} onConcluir={concluir} />);
    const form = await screen.findByRole("form", { name: "Criar senha" });
    expect(within(form).getByLabelText("Nome")).toHaveValue("Beto");
    await userEvent.type(within(form).getByLabelText(/^Senha/), "uma-senha-bem-longa");
    await userEvent.type(within(form).getByLabelText("Confirmar senha"), "outra-senha-bem-longa");
    await userEvent.click(within(form).getByRole("button", { name: /Criar senha/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("não conferem");
    expect(chamadas.some((c) => c.init?.method === "POST")).toBe(false);

    await userEvent.clear(within(form).getByLabelText("Confirmar senha"));
    await userEvent.type(within(form).getByLabelText("Confirmar senha"), "uma-senha-bem-longa");
    await userEvent.click(within(form).getByRole("button", { name: /Criar senha/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Ir para o login" }));
    expect(concluir).toHaveBeenCalled();
    const post = chamadas.find((c) => c.init?.method === "POST")!;
    expect(JSON.parse(post.init!.body as string)).toEqual({ nome: "Beto", senha: "uma-senha-bem-longa" });
  });

  it("convite inválido mostra a mensagem do servidor e não exibe formulário", async () => {
    rotas({ [`GET /api/convites/${"c".repeat(64)}`]: new Error("Convite inválido, expirado ou já utilizado.") });
    render(<AceitarConvite token={"c".repeat(64)} onConcluir={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Convite inválido");
    expect(screen.queryByRole("form", { name: "Criar senha" })).toBeNull();
  });
});
