import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FormularioRdo } from "./FormularioRdo";
import { EmitirRdo } from "./EmitirRdo";
import type { OpcoesRdo, RdoCompleto } from "../domain/rdo";

const opcoes: OpcoesRdo = {
  areas: [{ id: "a1", nome: "Área 1" }],
  fiscais: [{ id: "f1", nome: "Fiscal 1" }],
  pacotes: [{ id: "p1", nome: "Pacote 1" }],
  funcionarios: [{ id: "n1", matricula: "M1", nome: "Executante", cargo: "Técnico", nivelAcesso: "N1" }],
  responsaveis: [{ id: "n3", nome: "Supervisor" }],
  vistos: [{ id: "v1", nomeResponsavel: "Maria", tipoVisto: "ENCARREGADO" }],
};

function rdo(parcial: Partial<RdoCompleto> = {}): RdoCompleto {
  return {
    id: "rdo-1", numero: null, tipo: "ISOLAMENTO_TORRES", status: "RASCUNHO", responsavelLiderId: "n3", emitidoPorUsuarioId: "u1",
    dataServico: null, turno: null, inicioServicoEm: null, fimServicoEm: null, climaManha: null, climaTarde: null, climaNoite: null,
    areaId: null, fiscalId: null, pacoteId: null, areaNome: null, fiscalNome: null, pacoteNome: null, responsavelLiderNome: "Supervisor",
    observacaoPriner: null, observacaoFiscalizacao: null,
    servicos: [], itens: [], vistos: [], pendenciasEmissao: [],
    equipe: [{ id: "e1", funcionarioId: "n2", obrigatorio: true, matricula: "M2", nome: "Encarregado", cargo: "Líder", nivelAcesso: "N2", entradaEm: null, saidaEm: null, emitido: false, servicos: [] }],
    ...parcial,
  };
}

const servico = { id: "s1", numeroItem: 1, rec: "R", tag: "T-1", numeroPt: null, ptSolicitadaEm: null, ptLiberadaEm: null, ptEncerradaEm: null, observacao: null, efetivo: 0, emitido: false };

afterEach(() => vi.restoreAllMocks());

function mockFetch(resposta: unknown, ok = true) {
  const fn = vi.fn(async () => ({ ok, status: ok ? 200 : 422, json: async () => resposta }) as Response);
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("FormularioRdo", () => {
  it("salva o cabeçalho com PATCH e repassa o RDO devolvido pela API", async () => {
    const atualizado = rdo({ turno: "DIURNO" });
    const fetchFn = mockFetch(atualizado);
    const onAtualizado = vi.fn();
    render(<FormularioRdo rdo={rdo()} opcoes={opcoes} onAtualizado={onAtualizado} />);
    const form = screen.getByRole("form", { name: "Cabeçalho do RDO" });
    await userEvent.selectOptions(within(form).getByLabelText("Turno"), "DIURNO");
    await userEvent.selectOptions(within(form).getByLabelText("Área"), "a1");
    await userEvent.click(within(form).getByRole("button", { name: "Salvar cabeçalho" }));
    await waitFor(() => expect(onAtualizado).toHaveBeenCalledWith(atualizado));
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/rdos/rdo-1");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toMatchObject({ turno: "DIURNO", areaId: "a1", responsavelLiderId: "n3" });
  });

  it("mostra o erro da API sem perder o que foi digitado", async () => {
    mockFetch({ erro: "O término do serviço deve ser posterior ao início." }, false);
    render(<FormularioRdo rdo={rdo()} opcoes={opcoes} onAtualizado={vi.fn()} />);
    const form = screen.getByRole("form", { name: "Cabeçalho do RDO" });
    await userEvent.type(within(form).getByLabelText("Observações da Priner"), "texto");
    await userEvent.click(within(form).getByRole("button", { name: "Salvar cabeçalho" }));
    expect(await screen.findByText(/término do serviço deve ser posterior/)).toBeInTheDocument();
    expect(within(form).getByLabelText("Observações da Priner")).toHaveValue("texto");
  });

  it("emitente obrigatório não pode ser removido; linha emitida não pode ser excluída", () => {
    render(<FormularioRdo rdo={rdo({ servicos: [{ ...servico, emitido: true }, { ...servico, id: "s2", numeroItem: 2 }] })} opcoes={opcoes} onAtualizado={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Remover" })).toBeDisabled();
    const excluir = screen.getAllByRole("button", { name: "Excluir" });
    expect(excluir[0]).toBeDisabled();
    expect(excluir[1]).toBeEnabled();
  });

  it("etapas e dimensões seguem o tipo do RDO", () => {
    const { unmount } = render(<FormularioRdo rdo={rdo({ servicos: [servico] })} opcoes={opcoes} onAtualizado={vi.fn()} />);
    const novoItem = screen.getByRole("form", { name: "Novo item executado" });
    expect(within(novoItem).getByLabelText("Remoção")).toBeInTheDocument();
    expect(within(novoItem).getByLabelText("Largura (mm)")).toBeInTheDocument();
    expect(within(novoItem).queryByLabelText("Tratamento")).toBeNull();
    unmount();
    render(<FormularioRdo rdo={rdo({ tipo: "PINTURA_TORRES", servicos: [servico] })} opcoes={opcoes} onAtualizado={vi.fn()} />);
    const pintura = screen.getByRole("form", { name: "Novo item executado" });
    expect(within(pintura).getByLabelText("Tratamento")).toBeInTheDocument();
    expect(within(pintura).queryByLabelText("Largura (mm)")).toBeNull();
    expect(within(pintura).queryByLabelText("Remoção")).toBeNull();
  });

  it("escolher um visto chama PUT com o visto cadastrado", async () => {
    const fetchFn = mockFetch(rdo());
    render(<FormularioRdo rdo={rdo()} opcoes={opcoes} onAtualizado={vi.fn()} />);
    await userEvent.selectOptions(screen.getByLabelText("Encarregado"), "v1");
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/rdos/rdo-1/vistos");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body as string)).toEqual({ vistoCadastradoId: "v1" });
  });
});

describe("EmitirRdo com pendências do servidor", () => {
  const base = { servicos: [{ id: "s", numeroItem: 1 }], equipe: [{ id: "e", funcionarioId: "f", obrigatorio: true }], vistos: [{ id: "v", tipoVisto: "CLIENTE" as const }], status: "RASCUNHO" as const };

  it("bloqueia a emissão e lista o que falta no cabeçalho", () => {
    render(<EmitirRdo rdo={base} pendencias={["Informe a data do serviço."]} />);
    expect(screen.getByText("Informe a data do serviço.")).toBeInTheDocument();
    expect(screen.getByTestId("botao-emitir")).toBeDisabled();
  });

  it("habilita quando o servidor não aponta pendências", () => {
    render(<EmitirRdo rdo={base} pendencias={[]} />);
    expect(screen.getByTestId("botao-emitir")).toBeEnabled();
  });
});
