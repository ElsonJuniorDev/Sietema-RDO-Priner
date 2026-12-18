import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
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

describe("AdminCadastros", () => {
  it("lista funcionários com nível e cria um novo enviando cargo e nível", async () => {
    const chamadas = rotas({
      "GET /api/admin/funcionarios": { itens: [{ id: "f1", matricula: "M1", nome: "Ana", cargoId: "c1", cargoNome: "Técnica", nivelAcesso: "N2", ativo: true, usuarioPerfil: "EMITENTE" }] },
      "GET /api/admin/cargos": { itens: [{ id: "c1", nome: "Técnica", ativo: true }] },
      "POST /api/admin/funcionarios": { id: "f2" },
    });
    render(<AdminCadastros abaInicial="funcionarios" />);
    expect(await screen.findByText("Ana")).toBeInTheDocument();
    expect(screen.getByText(/conta EMITENTE/)).toBeInTheDocument();
    const form = screen.getByRole("form", { name: "Novo funcionário" });
    await userEvent.type(within(form).getByLabelText("Matrícula"), "M9");
    await userEvent.type(within(form).getByLabelText("Nome"), "Bruno");
    await userEvent.selectOptions(await within(form).findByLabelText("Cargo"), "c1");
    await userEvent.selectOptions(within(form).getByLabelText("Nível de acesso"), "N3");
    await userEvent.click(within(form).getByRole("button", { name: "Adicionar funcionário" }));
    await waitFor(() => expect(chamadas.some((c) => c.init?.method === "POST")).toBe(true));
    const post = chamadas.find((c) => c.init?.method === "POST")!;
    expect(JSON.parse(post.init!.body as string)).toEqual({ matricula: "M9", nome: "Bruno", cargoId: "c1", nivelAcesso: "N3" });
  });

  it("exibe a mensagem do servidor quando a regra de negócio recusa a alteração", async () => {
    rotas({
      "GET /api/admin/funcionarios": { itens: [{ id: "f1", matricula: "M1", nome: "Ana", cargoId: "c1", cargoNome: "Técnica", nivelAcesso: "N2", ativo: true, usuarioPerfil: "EMITENTE" }] },
      "GET /api/admin/cargos": { itens: [] },
      "PATCH /api/admin/funcionarios/f1": new Error("Este funcionário tem conta de Emitente ativa."),
    });
    render(<AdminCadastros abaInicial="funcionarios" />);
    await userEvent.click(await screen.findByRole("button", { name: "Inativar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("conta de Emitente ativa");
  });

  it("cadastros simples alternam entre abas e inativam em vez de excluir", async () => {
    const chamadas = rotas({
      "GET /api/admin/funcionarios": { itens: [] },
      "GET /api/admin/cargos": { itens: [] },
      "GET /api/admin/areas": { itens: [{ id: "a1", nome: "Área 1", ativo: true }] },
      "PATCH /api/admin/areas/a1": { id: "a1", nome: "Área 1", ativo: false },
    });
    render(<AdminCadastros abaInicial="funcionarios" />);
    await userEvent.click(screen.getByRole("tab", { name: "Áreas" }));
    await userEvent.click(await screen.findByRole("button", { name: "Inativar" }));
    await waitFor(() => expect(chamadas.some((c) => c.init?.method === "PATCH")).toBe(true));
    expect(JSON.parse(chamadas.find((c) => c.init?.method === "PATCH")!.init!.body as string)).toEqual({ ativo: false });
    expect(chamadas.some((c) => c.init?.method === "DELETE")).toBe(false);
  });
});
