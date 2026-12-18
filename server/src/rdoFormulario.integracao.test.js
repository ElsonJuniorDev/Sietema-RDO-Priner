import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cliente, criarBanco, criarCenario, iniciarApi } from "./testeBanco.js";

const anoAtualSp = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(new Date());

describe("formulario do RDO: rascunho ate a emissao (PostgreSQL real, sessao real)", () => {
  let pool, api, c, como;

  before(async () => {
    ({ pool } = await criarBanco());
    api = await iniciarApi(pool);
    c = await criarCenario(pool);
    como = (sessao) => cliente(api.url, sessao);
  });
  after(async () => {
    await api.fechar();
    await pool.end();
  });

  const novoRascunho = async (tipo = "ISOLAMENTO_TORRES", sessao = c.s.emitente, lider = c.f.n3a) => {
    const res = await como(sessao)("POST", "/api/rdos", { tipo, responsavelLiderId: lider });
    assert.equal(res.status, 201, JSON.stringify(res.corpo));
    return res.corpo;
  };
  const eventos = async (id) => (await pool.query("SELECT evento, detalhes FROM rdo_historicos WHERE rdo_id = $1 ORDER BY ocorrido_em, id", [id])).rows;

  const cabecalhoCompleto = () => ({
    dataServico: "2026-03-10",
    turno: "DIURNO",
    inicioServicoEm: "2026-03-10T07:00",
    fimServicoEm: "2026-03-10T17:00",
    climaManha: "BOM",
    climaTarde: "NUBLADO",
    areaId: c.cad.area,
    fiscalId: c.cad.fiscal,
    pacoteId: c.cad.pacote,
    observacaoPriner: "Sem intercorrências.",
    observacaoFiscalizacao: "De acordo.",
  });

  /** Preenche tudo o que a regra de emissao exige e devolve o RDO completo. */
  async function rdoPronto(tipo = "ISOLAMENTO_TORRES") {
    const emit = como(c.s.emitente);
    const rdo = await novoRascunho(tipo);
    assert.equal((await emit("PATCH", `/api/rdos/${rdo.id}`, cabecalhoCompleto())).status, 200);
    const s = await emit("POST", `/api/rdos/${rdo.id}/servicos`, {
      rec: "REC-1", tag: "TORRE-01", numeroPt: "PT-100",
      ptSolicitadaEm: "2026-03-10T06:00", ptLiberadaEm: "2026-03-10T06:30", ptEncerradaEm: "2026-03-10T17:30",
    });
    const servicoId = s.corpo.servicos[0].id;
    const eq = await emit("POST", `/api/rdos/${rdo.id}/equipe`, { funcionarioId: c.f.n1a, entradaEm: "2026-03-10T07:00", saidaEm: "2026-03-10T17:00" });
    const obrigatorio = eq.corpo.equipe.find((e) => e.obrigatorio);
    await emit("PATCH", `/api/rdos/${rdo.id}/equipe/${obrigatorio.id}`, { entradaEm: "2026-03-10T07:00", saidaEm: "2026-03-10T17:00" });
    await emit("PUT", `/api/rdos/${rdo.id}/vistos`, { vistoCadastradoId: c.cad.vistoEnc });
    const final = await emit("GET", `/api/rdos/${rdo.id}`);
    return { rdo: final.corpo, servicoId, obrigatorioId: obrigatorio.id, outroId: eq.corpo.equipe.find((e) => !e.obrigatorio).id };
  }

  describe("criacao e autorizacao", () => {
    it("somente EMITENTE cria; o emitente entra na equipe como obrigatorio", async () => {
      for (const perfil of ["admin", "n3a", "planejamento"]) {
        const res = await como(c.s[perfil])("POST", "/api/rdos", { tipo: "ISOLAMENTO_TORRES", responsavelLiderId: c.f.n3a });
        assert.equal(res.status, 403, perfil);
      }
      const rdo = await novoRascunho();
      assert.equal(rdo.status, "RASCUNHO");
      assert.equal(rdo.numero, null);
      assert.equal(rdo.emitidoPorUsuarioId, c.s.emitente.id);
      assert.equal(rdo.equipe.length, 1);
      assert.equal(rdo.equipe[0].funcionarioId, c.f.n2);
      assert.equal(rdo.equipe[0].obrigatorio, true);
      assert.equal(rdo.equipe[0].nome, "Encarregado A");
      assert.deepEqual((await eventos(rdo.id)).map((e) => e.evento), ["CRIADO"]);
    });

    it("responsavel precisa ser N3 ativo com usuario RESPONSAVEL", async () => {
      const res = await como(c.s.emitente)("POST", "/api/rdos", { tipo: "PINTURA_TORRES", responsavelLiderId: c.f.n1a });
      assert.equal(res.status, 422);
      assert.equal(res.corpo.codigo, "RESPONSAVEL_INVALIDO");
    });

    it("outro emitente nao ve nem edita (404); N3 nao ve rascunho; admin le mas nao escreve", async () => {
      const rdo = await novoRascunho();
      const alvo = `/api/rdos/${rdo.id}`;
      assert.equal((await como(c.s.emitenteB)("GET", alvo)).status, 404);
      assert.equal((await como(c.s.emitenteB)("PATCH", alvo, { observacaoPriner: "x" })).status, 404);
      assert.equal((await como(c.s.emitenteB)("POST", `${alvo}/servicos`, { rec: "x" })).status, 404);
      assert.equal((await como(c.s.n3a)("GET", alvo)).status, 404);
      assert.equal((await como(c.s.planejamento)("GET", alvo)).status, 404);
      assert.equal((await como(c.s.admin)("GET", alvo)).status, 200);
      assert.equal((await como(c.s.admin)("PATCH", alvo, { observacaoPriner: "x" })).status, 403);
      assert.equal((await como(c.s.admin)("POST", `${alvo}/servicos`, { rec: "x" })).status, 403);
      assert.equal((await como(c.s.n3a)("POST", `${alvo}/servicos`, { rec: "x" })).status, 403);
      const lista = await como(c.s.n3a)("GET", "/api/rdos");
      assert.ok(!lista.corpo.rdos.some((r) => r.id === rdo.id));
    });

    it("sem sessao: 401 nas rotas de RDO", async () => {
      assert.equal((await como(null)("GET", "/api/rdos")).status, 401);
      assert.equal((await como(null)("POST", "/api/rdos/x/servicos", {})).status, 401);
    });

    it("o dono vem da sessao: campos de identidade no corpo sao ignorados", async () => {
      const rdo = await novoRascunho();
      const res = await como(c.s.emitente)("PATCH", `/api/rdos/${rdo.id}`, {
        observacaoPriner: "ok", emitidoPorUsuarioId: c.s.emitenteB.id, status: "LIBERADO", numero: "RDO-2026-999999",
      });
      assert.equal(res.status, 200);
      assert.equal(res.corpo.emitidoPorUsuarioId, c.s.emitente.id);
      assert.equal(res.corpo.status, "RASCUNHO");
      assert.equal(res.corpo.numero, null);
    });
  });

  describe("cabecalho", () => {
    it("salva todos os campos e devolve horarios no mesmo formato enviado", async () => {
      const rdo = await novoRascunho();
      const res = await como(c.s.emitente)("PATCH", `/api/rdos/${rdo.id}`, cabecalhoCompleto());
      assert.equal(res.status, 200);
      const r = res.corpo;
      assert.equal(r.dataServico, "2026-03-10");
      assert.equal(r.turno, "DIURNO");
      assert.equal(r.inicioServicoEm, "2026-03-10T07:00");
      assert.equal(r.fimServicoEm, "2026-03-10T17:00");
      assert.equal(r.climaManha, "BOM");
      assert.equal(r.climaTarde, "NUBLADO");
      assert.equal(r.areaNome, "Área 1");
      assert.equal(r.fiscalNome, "Fiscal 1");
      assert.equal(r.pacoteNome, "Pacote 1");
      assert.equal(r.observacaoFiscalizacao, "De acordo.");
      const banco = await pool.query("SELECT inicio_servico_em FROM rdos WHERE id = $1", [rdo.id]);
      assert.equal(banco.rows[0].inicio_servico_em.toISOString(), "2026-03-10T10:00:00.000Z"); // 07:00 em Sao Paulo (UTC-3)
    });

    it("turno noturno pode virar o dia; termino deve ser posterior ao inicio", async () => {
      const rdo = await novoRascunho();
      const emit = como(c.s.emitente);
      const virada = await emit("PATCH", `/api/rdos/${rdo.id}`, { turno: "NOTURNO", inicioServicoEm: "2026-03-10T19:00", fimServicoEm: "2026-03-11T05:00" });
      assert.equal(virada.status, 200);
      const invertido = await emit("PATCH", `/api/rdos/${rdo.id}`, { fimServicoEm: "2026-03-10T18:00" });
      assert.equal(invertido.status, 422);
      assert.match(invertido.corpo.erro, /posterior ao início/);
    });

    it("rejeita dados invalidos sem gravar nada", async () => {
      const rdo = await novoRascunho();
      const emit = como(c.s.emitente);
      const ruim = await emit("PATCH", `/api/rdos/${rdo.id}`, { turno: "TARDE", climaManha: "NEVE", dataServico: "2026-02-31", observacaoPriner: "nao deve gravar" });
      assert.equal(ruim.status, 422);
      const depois = (await emit("GET", `/api/rdos/${rdo.id}`)).corpo;
      assert.equal(depois.observacaoPriner, null);
      assert.equal(depois.turno, null);
    });

    it("area/fiscal/pacote precisam existir e estar ativos; N3 precisa ser valido", async () => {
      const rdo = await novoRascunho();
      const emit = como(c.s.emitente);
      const inativa = await pool.query("INSERT INTO areas (nome, ativo) VALUES ('Área velha', FALSE) RETURNING id");
      assert.equal((await emit("PATCH", `/api/rdos/${rdo.id}`, { areaId: inativa.rows[0].id })).status, 422);
      assert.equal((await emit("PATCH", `/api/rdos/${rdo.id}`, { fiscalId: "00000000-0000-4000-8000-000000000000" })).status, 422);
      assert.equal((await emit("PATCH", `/api/rdos/${rdo.id}`, { pacoteId: c.cad.area })).status, 422); // id de outra tabela
      assert.equal((await emit("PATCH", `/api/rdos/${rdo.id}`, { responsavelLiderId: c.f.n1a })).status, 422);
      assert.equal((await emit("PATCH", `/api/rdos/${rdo.id}`, { responsavelLiderId: null })).status, 422);
    });

    it("registra no historico quais campos mudaram e nao registra no-op", async () => {
      const rdo = await novoRascunho();
      const emit = como(c.s.emitente);
      await emit("PATCH", `/api/rdos/${rdo.id}`, { turno: "DIURNO", observacaoPriner: "a" });
      await emit("PATCH", `/api/rdos/${rdo.id}`, { turno: "DIURNO" }); // sem mudanca
      const ev = await eventos(rdo.id);
      const atualizados = ev.filter((e) => e.evento === "ATUALIZADO");
      assert.equal(atualizados.length, 1);
      assert.deepEqual(atualizados[0].detalhes.campos.sort(), ["observacaoPriner", "turno"]);
      assert.equal(atualizados[0].detalhes.tabela, "rdos");
      assert.ok(!JSON.stringify(ev).includes("cookie"));
    });

    it("troca de isolamento para pintura so e permitida sem itens executados", async () => {
      const { rdo, servicoId } = await rdoPronto("ISOLAMENTO_TORRES");
      const emit = como(c.s.emitente);
      const item = await emit("POST", `/api/rdos/${rdo.id}/itens`, { servicoId, cml: "CML-1", situacao: "EM_ANDAMENTO", remocao: true });
      assert.equal(item.status, 201);
      assert.equal((await emit("PATCH", `/api/rdos/${rdo.id}`, { tipo: "PINTURA_TORRES" })).corpo.codigo, "TIPO_COM_ITENS");
      assert.equal((await emit("PATCH", `/api/rdos/${rdo.id}`, { tipo: "ISOLAMENTO_TUBULACOES" })).status, 200);
    });
  });

  describe("servicos, equipe, PTs e itens", () => {
    it("servicos: numeracao sequencial, ordem da PT, edicao e exclusao com renumeracao", async () => {
      const rdo = await novoRascunho();
      const emit = como(c.s.emitente);
      for (const n of [1, 2, 3]) {
        const res = await emit("POST", `/api/rdos/${rdo.id}/servicos`, { rec: `REC-${n}`, tag: `T-${n}` });
        assert.equal(res.status, 201);
        assert.equal(res.corpo.servicos.at(-1).numeroItem, n);
      }
      const ordem = await emit("POST", `/api/rdos/${rdo.id}/servicos`, { rec: "R", ptSolicitadaEm: "2026-03-10T10:00", ptLiberadaEm: "2026-03-10T09:00" });
      assert.equal(ordem.status, 422);
      assert.match(ordem.corpo.erro, /liberação da PT/);

      const atual = (await emit("GET", `/api/rdos/${rdo.id}`)).corpo;
      const [s1, s2] = atual.servicos;
      const editado = await emit("PATCH", `/api/rdos/${rdo.id}/servicos/${s1.id}`, { observacao: "obs", numeroPt: "PT-9" });
      assert.equal(editado.corpo.servicos[0].numeroPt, "PT-9");
      const apagado = await emit("DELETE", `/api/rdos/${rdo.id}/servicos/${s2.id}`);
      assert.equal(apagado.status, 200);
      assert.deepEqual(apagado.corpo.servicos.map((s) => [s.numeroItem, s.rec]), [[1, "REC-1"], [2, "REC-3"]]);
    });

    it("equipe: so N1/N2 ativos, sem duplicar, emitente nao sai, horarios em ordem", async () => {
      const rdo = await novoRascunho();
      const emit = como(c.s.emitente);
      const base = `/api/rdos/${rdo.id}/equipe`;
      assert.equal((await emit("POST", base, { funcionarioId: c.f.n3a })).corpo.codigo, "FUNCIONARIO_INVALIDO");
      const ok = await emit("POST", base, { funcionarioId: c.f.n1a });
      assert.equal(ok.status, 201);
      assert.equal(ok.corpo.equipe.length, 2);
      assert.equal((await emit("POST", base, { funcionarioId: c.f.n1a })).status, 409);
      assert.equal((await emit("POST", base, { funcionarioId: c.f.n2 })).status, 409); // o emitente ja esta
      assert.equal((await emit("POST", base, { funcionarioId: c.f.n1b, entradaEm: "2026-03-10T10:00", saidaEm: "2026-03-10T09:00" })).status, 422);

      const eu = ok.corpo.equipe.find((e) => e.obrigatorio);
      const remover = await emit("DELETE", `${base}/${eu.id}`);
      assert.equal(remover.status, 409);
      assert.equal(remover.corpo.codigo, "EQUIPE_OBRIGATORIA");

      const outro = ok.corpo.equipe.find((e) => !e.obrigatorio);
      const removido = await emit("DELETE", `${base}/${outro.id}`);
      assert.equal(removido.corpo.equipe.length, 1);
    });

    it("vincula pessoa a servicos e PTs; efetivo e calculado; falha parcial nao deixa lixo", async () => {
      const rdo = await novoRascunho();
      const emit = como(c.s.emitente);
      const s1 = (await emit("POST", `/api/rdos/${rdo.id}/servicos`, { rec: "A", tag: "T1" })).corpo.servicos[0];
      const s2 = (await emit("POST", `/api/rdos/${rdo.id}/servicos`, { rec: "B", tag: "T2" })).corpo.servicos[1];
      const eu = (await emit("GET", `/api/rdos/${rdo.id}`)).corpo.equipe[0];
      const outra = (await emit("POST", `/api/rdos/${rdo.id}/equipe`, { funcionarioId: c.f.n1a })).corpo.equipe.find((e) => !e.obrigatorio);

      const url = (id) => `/api/rdos/${rdo.id}/equipe/${id}/servicos`;
      await emit("PUT", url(eu.id), { servicos: [{ servicoId: s1.id, emitentePt: true }, { servicoId: s2.id }] });
      const r = await emit("PUT", url(outra.id), { servicos: [{ servicoId: s1.id }] });
      assert.equal(r.status, 200);
      assert.deepEqual(r.corpo.servicos.map((s) => s.efetivo), [2, 1]);
      const euDepois = r.corpo.equipe.find((e) => e.id === eu.id);
      assert.deepEqual(euDepois.servicos.map((v) => [v.servicoId, v.emitentePt]).sort(), [[s1.id, true], [s2.id, false]].sort());

      const ruim = await emit("PUT", url(outra.id), { servicos: [{ servicoId: s2.id }, { servicoId: "00000000-0000-4000-8000-000000000000" }] });
      assert.equal(ruim.status, 422);
      const preservado = (await emit("GET", `/api/rdos/${rdo.id}`)).corpo.equipe.find((e) => e.id === outra.id);
      assert.deepEqual(preservado.servicos.map((v) => v.servicoId), [s1.id]); // transacao desfeita

      // servico de outro RDO nao pode ser vinculado
      const outroRdo = await novoRascunho();
      const alheio = (await emit("POST", `/api/rdos/${outroRdo.id}/servicos`, { rec: "X", tag: "TX" })).corpo.servicos[0];
      assert.equal((await emit("PUT", url(outra.id), { servicos: [{ servicoId: alheio.id }] })).status, 422);
    });

    it("itens: identificacao copia o TAG do servico e acompanha mudancas do TAG", async () => {
      const rdo = await novoRascunho();
      const emit = como(c.s.emitente);
      const semTag = (await emit("POST", `/api/rdos/${rdo.id}/servicos`, { rec: "A" })).corpo.servicos[0];
      const recusa = await emit("POST", `/api/rdos/${rdo.id}/itens`, { servicoId: semTag.id, cml: "1" });
      assert.equal(recusa.corpo.codigo, "SERVICO_SEM_TAG");

      await emit("PATCH", `/api/rdos/${rdo.id}/servicos/${semTag.id}`, { tag: "TORRE-7" });
      const item = await emit("POST", `/api/rdos/${rdo.id}/itens`, { servicoId: semTag.id, cml: "CML-7", situacao: "CONCLUIDO", identificacaoEquipamento: "digitado-pelo-cliente", larguraMm: 120.5, alturaMm: "80" });
      assert.equal(item.status, 201);
      assert.equal(item.corpo.itens[0].identificacaoEquipamento, "TORRE-7");
      assert.equal(item.corpo.itens[0].larguraMm, 120.5);
      assert.equal(item.corpo.itens[0].alturaMm, 80);
      assert.equal(item.corpo.itens[0].numeroItem, 1);

      const renomeado = await emit("PATCH", `/api/rdos/${rdo.id}/servicos/${semTag.id}`, { tag: "TORRE-8" });
      assert.equal(renomeado.corpo.itens[0].identificacaoEquipamento, "TORRE-8");
      const limpar = await emit("PATCH", `/api/rdos/${rdo.id}/servicos/${semTag.id}`, { tag: "" });
      assert.equal(limpar.corpo.codigo, "TAG_EM_USO");
      const excluir = await emit("DELETE", `/api/rdos/${rdo.id}/servicos/${semTag.id}`);
      assert.equal(excluir.corpo.codigo, "SERVICO_COM_ITENS");
    });

    it("etapas respeitam o tipo: isolamento x pintura, largura/altura positivas", async () => {
      const iso = await rdoPronto("ISOLAMENTO_TORRES");
      const emit = como(c.s.emitente);
      const proibido = await emit("POST", `/api/rdos/${iso.rdo.id}/itens`, { servicoId: iso.servicoId, tratamento: true });
      assert.equal(proibido.status, 422);
      assert.match(proibido.corpo.erro, /isolamento não pode ter etapas de pintura/);
      assert.equal((await emit("POST", `/api/rdos/${iso.rdo.id}/itens`, { servicoId: iso.servicoId, larguraMm: -5 })).status, 422);
      assert.equal((await emit("POST", `/api/rdos/${iso.rdo.id}/itens`, { servicoId: iso.servicoId, larguraMm: "abc" })).status, 422);

      const pin = await rdoPronto("PINTURA_TUBULACOES");
      const p1 = await emit("POST", `/api/rdos/${pin.rdo.id}/itens`, { servicoId: pin.servicoId, remocao: true });
      assert.equal(p1.status, 422);
      assert.equal((await emit("POST", `/api/rdos/${pin.rdo.id}/itens`, { servicoId: pin.servicoId, larguraMm: 10 })).status, 422);
      const bom = await emit("POST", `/api/rdos/${pin.rdo.id}/itens`, { servicoId: pin.servicoId, cml: "P-1", situacao: "EM_ANDAMENTO", tratamento: true, fundoIntermediaria: true });
      assert.equal(bom.status, 201);
      assert.equal(bom.corpo.itens[0].tratamento, true);
    });

    it("vistos: um por tipo (substitui), apenas cadastrados ativos, remocao", async () => {
      const rdo = await novoRascunho();
      const emit = como(c.s.emitente);
      const url = `/api/rdos/${rdo.id}/vistos`;
      assert.equal((await emit("PUT", url, { vistoCadastradoId: c.cad.vistoEnc })).corpo.vistos.length, 1);
      const trocado = await emit("PUT", url, { vistoCadastradoId: c.cad.vistoEnc2 });
      assert.deepEqual(trocado.corpo.vistos.map((v) => v.nomeResponsavel), ["Outro Encarregado"]);
      assert.equal((await emit("PUT", url, { vistoCadastradoId: c.cad.vistoCli })).corpo.vistos.length, 2);
      const inativo = await pool.query("INSERT INTO vistos_cadastrados (nome_responsavel, tipo_visto, ativo) VALUES ('Antigo', 'SUPERVISOR', FALSE) RETURNING id");
      assert.equal((await emit("PUT", url, { vistoCadastradoId: inativo.rows[0].id })).status, 422);
      assert.equal((await emit("PUT", url, { vistoCadastradoId: "x" })).status, 422);
      assert.equal((await emit("DELETE", `${url}/CLIENTE`)).corpo.vistos.length, 1);
      assert.equal((await emit("DELETE", `${url}/CLIENTE`)).status, 404);
      assert.equal((await emit("DELETE", `${url}/INVALIDO`)).status, 422);
    });

    it("linhas editadas ficam no historico com tabela, id e campos", async () => {
      const rdo = await novoRascunho();
      const emit = como(c.s.emitente);
      const s = (await emit("POST", `/api/rdos/${rdo.id}/servicos`, { rec: "R", tag: "T" })).corpo.servicos[0];
      await emit("PATCH", `/api/rdos/${rdo.id}/servicos/${s.id}`, { numeroPt: "PT-1" });
      const linhas = (await eventos(rdo.id)).filter((e) => e.detalhes.tabela === "rdo_servicos");
      assert.deepEqual(linhas.map((e) => e.detalhes.acao), ["INCLUIDA", "ALTERADA"]);
      assert.equal(linhas[1].detalhes.id, s.id);
      assert.deepEqual(linhas[1].detalhes.campos, ["numeroPt"]);
    });
  });

  describe("prontidao e emissao", () => {
    it("lista as pendencias exigidas e so libera quando tudo esta preenchido", async () => {
      const rdo = await novoRascunho();
      const emit = como(c.s.emitente);
      const vazio = (await emit("GET", `/api/rdos/${rdo.id}`)).corpo;
      for (const trecho of ["data do serviço", "turno", "início do serviço", "término do serviço", "área", "fiscal", "pacote", "serviço", "visto", "entrada", "saída"]) {
        assert.ok(vazio.pendenciasEmissao.some((p) => p.toLowerCase().includes(trecho)), `faltou pendencia: ${trecho}`);
      }
      const recusa = await emit("POST", `/api/rdos/${rdo.id}/emitir`);
      assert.equal(recusa.status, 422);
      assert.equal(recusa.corpo.codigo, "EMISSAO_INVALIDA");
      assert.ok(recusa.corpo.faltando.length > 5);
      const aindaRascunho = await pool.query("SELECT status, numero FROM rdos WHERE id = $1", [rdo.id]);
      assert.deepEqual(aindaRascunho.rows[0], { status: "RASCUNHO", numero: null });

      const { rdo: pronto } = await rdoPronto();
      assert.deepEqual(pronto.pendenciasEmissao, []);
    });

    it("clima exigido conforme o turno; PT e equipe incompletas bloqueiam", async () => {
      const { rdo, servicoId } = await rdoPronto();
      const emit = como(c.s.emitente);
      await emit("PATCH", `/api/rdos/${rdo.id}`, { climaTarde: null });
      let atual = (await emit("GET", `/api/rdos/${rdo.id}`)).corpo;
      assert.deepEqual(atual.pendenciasEmissao, ["Informe o clima da tarde."]);
      await emit("PATCH", `/api/rdos/${rdo.id}`, { turno: "NOTURNO", inicioServicoEm: "2026-03-10T19:00", fimServicoEm: "2026-03-11T05:00" });
      atual = (await emit("GET", `/api/rdos/${rdo.id}`)).corpo;
      assert.deepEqual(atual.pendenciasEmissao, ["Informe o clima da noite."]);
      await emit("PATCH", `/api/rdos/${rdo.id}`, { climaNoite: "CHUVA" });
      await emit("PATCH", `/api/rdos/${rdo.id}/servicos/${servicoId}`, { numeroPt: null });
      atual = (await emit("GET", `/api/rdos/${rdo.id}`)).corpo;
      assert.deepEqual(atual.pendenciasEmissao, ["Serviço 1: informe o número da PT."]);
    });

    it("item executado sem CML ou situacao bloqueia a emissao; sem itens e permitido", async () => {
      const { rdo, servicoId } = await rdoPronto();
      const emit = como(c.s.emitente);
      assert.deepEqual(rdo.itens, []);
      const comItem = await emit("POST", `/api/rdos/${rdo.id}/itens`, { servicoId });
      assert.deepEqual(comItem.corpo.pendenciasEmissao, ["Item executado 1: informe o CML.", "Item executado 1: informe a situação (em andamento ou concluído)."]);
    });

    it("area desativada depois do preenchimento bloqueia a emissao", async () => {
      const { rdo } = await rdoPronto();
      await pool.query("UPDATE areas SET ativo = FALSE WHERE id = $1", [c.cad.area]);
      try {
        const res = await como(c.s.emitente)("POST", `/api/rdos/${rdo.id}/emitir`);
        assert.equal(res.status, 422);
        assert.deepEqual(res.corpo.faltando, ["A área selecionada está inativa."]);
      } finally {
        await pool.query("UPDATE areas SET ativo = TRUE WHERE id = $1", [c.cad.area]);
      }
    });

    it("emite: numero do ano, snapshots, linhas marcadas e historico; depois so leitura", async () => {
      const { rdo, servicoId, outroId } = await rdoPronto();
      const emit = como(c.s.emitente);
      await emit("POST", `/api/rdos/${rdo.id}/itens`, { servicoId, cml: "CML-1", situacao: "EM_ANDAMENTO", remocao: true });
      const res = await emit("POST", `/api/rdos/${rdo.id}/emitir`);
      assert.equal(res.status, 200, JSON.stringify(res.corpo));
      assert.equal(res.corpo.status, "AGUARDANDO_RESPONSAVEL");
      assert.match(res.corpo.numero, new RegExp(`^RDO-${anoAtualSp}-\\d{6}$`));
      assert.ok(res.corpo.servicos.every((s) => s.emitido));
      assert.ok(res.corpo.equipe.every((e) => e.emitido));
      assert.ok(res.corpo.itens.every((i) => i.emitido));

      const snap = (await pool.query("SELECT area_nome_snapshot, fiscal_nome_snapshot, pacote_nome_snapshot, responsavel_lider_nome_snapshot, emitido_em FROM rdos WHERE id = $1", [rdo.id])).rows[0];
      assert.deepEqual([snap.area_nome_snapshot, snap.fiscal_nome_snapshot, snap.pacote_nome_snapshot, snap.responsavel_lider_nome_snapshot], ["Área 1", "Fiscal 1", "Pacote 1", "Supervisor A"]);
      assert.ok(snap.emitido_em);
      const eq = (await pool.query("SELECT nome_snapshot, matricula_snapshot, cargo_nome_snapshot, nivel_acesso_snapshot, incluido_em_versao FROM rdo_equipes WHERE rdo_id = $1 ORDER BY matricula_snapshot", [rdo.id])).rows;
      assert.deepEqual(eq.map((e) => [e.matricula_snapshot, e.nivel_acesso_snapshot, e.incluido_em_versao]), [["T-N1-A", "N1", 1], ["T-N2-A", "N2", 1]]);

      const ev = await eventos(rdo.id);
      assert.equal(ev.at(-1).evento, "EMITIDO");
      assert.equal(ev.at(-1).detalhes.versao, 1);

      // bloqueios apos a emissao
      assert.equal((await emit("PATCH", `/api/rdos/${rdo.id}`, { observacaoPriner: "tarde" })).corpo.codigo, "RDO_NAO_EDITAVEL");
      assert.equal((await emit("POST", `/api/rdos/${rdo.id}/servicos`, { rec: "novo" })).status, 409);
      assert.equal((await emit("DELETE", `/api/rdos/${rdo.id}/equipe/${outroId}`)).status, 409);
      assert.equal((await emit("PATCH", `/api/rdos/${rdo.id}`, { tipo: "PINTURA_TORRES" })).corpo.codigo, "TIPO_IMUTAVEL");
      assert.equal((await emit("POST", `/api/rdos/${rdo.id}/emitir`)).status, 422);
    });

    it("emissao simultanea gera um unico numero (bloqueio de linha)", async () => {
      const { rdo } = await rdoPronto();
      const emit = como(c.s.emitente);
      const [a, b] = await Promise.all([emit("POST", `/api/rdos/${rdo.id}/emitir`), emit("POST", `/api/rdos/${rdo.id}/emitir`)]);
      assert.deepEqual([a.status, b.status].sort(), [200, 422]);
      const emitidos = (await eventos(rdo.id)).filter((e) => e.evento === "EMITIDO");
      assert.equal(emitidos.length, 1);
    });
  });

  describe("devolucao e reemissao", () => {
    async function emitidoEDevolvido() {
      const base = await rdoPronto();
      const emit = como(c.s.emitente);
      await emit("POST", `/api/rdos/${base.rdo.id}/emitir`);
      const devolucao = await como(c.s.n3a)("POST", `/api/rdos/${base.rdo.id}/revisar`, { decisao: "DEVOLVIDO", observacao: "Corrigir a PT." });
      assert.equal(devolucao.status, 200, JSON.stringify(devolucao.corpo));
      return base;
    }

    it("devolvido: edita campos, inclui linhas novas, nao exclui linhas ja emitidas", async () => {
      const { rdo, servicoId, outroId } = await emitidoEDevolvido();
      const emit = como(c.s.emitente);
      const url = `/api/rdos/${rdo.id}`;

      const lido = (await emit("GET", url)).corpo;
      assert.equal(lido.status, "DEVOLVIDO");
      assert.equal(lido.ultimaDevolucao, "Corrigir a PT.");

      assert.equal((await emit("PATCH", `${url}/servicos/${servicoId}`, { numeroPt: "PT-CORRIGIDA" })).status, 200);
      const novo = await emit("POST", `${url}/servicos`, { rec: "REC-2", tag: "TORRE-02" });
      assert.equal(novo.status, 201);
      assert.equal(novo.corpo.servicos[1].emitido, false);

      const bloqueado = await emit("DELETE", `${url}/servicos/${servicoId}`);
      assert.equal(bloqueado.status, 409);
      assert.equal(bloqueado.corpo.codigo, "LINHA_EMITIDA");
      assert.equal((await emit("DELETE", `${url}/equipe/${outroId}`)).corpo.codigo, "LINHA_EMITIDA");
      assert.equal((await emit("DELETE", `${url}/servicos/${novo.corpo.servicos[1].id}`)).status, 200); // linha nova pode sair
    });

    it("troca do N3 em DEVOLVIDO gera RESPONSAVEL_ALTERADO com anterior e novo", async () => {
      const { rdo } = await emitidoEDevolvido();
      const emit = como(c.s.emitente);
      const res = await emit("PATCH", `/api/rdos/${rdo.id}`, { responsavelLiderId: c.f.n3b });
      assert.equal(res.status, 200);
      assert.equal(res.corpo.responsavelLiderNome, "Supervisor B");
      const alterado = (await eventos(rdo.id)).find((e) => e.evento === "RESPONSAVEL_ALTERADO");
      assert.equal(alterado.detalhes.anterior.id, c.f.n3a);
      assert.equal(alterado.detalhes.anterior.nome, "Supervisor A");
      assert.equal(alterado.detalhes.novo.id, c.f.n3b);
    });

    it("em rascunho a troca do N3 e silenciosa (sem RESPONSAVEL_ALTERADO)", async () => {
      const rdo = await novoRascunho();
      await como(c.s.emitente)("PATCH", `/api/rdos/${rdo.id}`, { responsavelLiderId: c.f.n3b });
      assert.ok(!(await eventos(rdo.id)).some((e) => e.evento === "RESPONSAVEL_ALTERADO"));
    });

    it("reemite com o mesmo numero, versao 2, e marca somente as linhas novas", async () => {
      const { rdo } = await emitidoEDevolvido();
      const emit = como(c.s.emitente);
      const numero = (await emit("GET", `/api/rdos/${rdo.id}`)).corpo.numero;
      await emit("POST", `/api/rdos/${rdo.id}/servicos`, {
        rec: "REC-2", tag: "TORRE-02", numeroPt: "PT-2",
        ptSolicitadaEm: "2026-03-10T08:00", ptLiberadaEm: "2026-03-10T08:10", ptEncerradaEm: "2026-03-10T16:00",
      });
      const res = await emit("POST", `/api/rdos/${rdo.id}/emitir`);
      assert.equal(res.status, 200, JSON.stringify(res.corpo));
      assert.equal(res.corpo.numero, numero);
      assert.equal(res.corpo.status, "AGUARDANDO_RESPONSAVEL");
      const versoes = (await pool.query("SELECT incluido_em_versao AS v FROM rdo_servicos WHERE rdo_id = $1 ORDER BY numero_item", [rdo.id])).rows.map((r) => r.v);
      assert.deepEqual(versoes, [1, 2]);
      const ev = (await eventos(rdo.id)).filter((e) => ["EMITIDO", "REEMITIDO"].includes(e.evento));
      assert.deepEqual(ev.map((e) => [e.evento, e.detalhes.versao]), [["EMITIDO", 1], ["REEMITIDO", 2]]);
      const emitidoEm = await pool.query("SELECT emitido_em FROM rdos WHERE id = $1", [rdo.id]);
      assert.ok(emitidoEm.rows[0].emitido_em); // preservado da primeira emissao
    });

    it("so o N3 do cabecalho ve o RDO emitido; outro N3 e planejamento nao", async () => {
      const { rdo } = await emitidoEDevolvido();
      assert.equal((await como(c.s.n3a)("GET", `/api/rdos/${rdo.id}`)).status, 200);
      assert.equal((await como(c.s.n3b)("GET", `/api/rdos/${rdo.id}`)).status, 404);
      assert.equal((await como(c.s.planejamento)("GET", `/api/rdos/${rdo.id}`)).status, 404);
    });
  });

  describe("opcoes do formulario", () => {
    it("lista somente cadastros ativos e N1/N2; restrito ao Emitente", async () => {
      const res = await como(c.s.emitente)("GET", "/api/rdos/opcoes");
      assert.equal(res.status, 200);
      assert.ok(res.corpo.areas.every((a) => a.nome !== "Área velha"));
      assert.ok(res.corpo.funcionarios.every((f) => ["N1", "N2"].includes(f.nivelAcesso)));
      assert.deepEqual(res.corpo.responsaveis.map((r) => r.nome).sort(), ["Supervisor A", "Supervisor B"]);
      assert.ok(res.corpo.vistos.every((v) => v.nomeResponsavel !== "Antigo"));
      assert.equal((await como(c.s.n3a)("GET", "/api/rdos/opcoes")).status, 403);
      assert.equal((await como(c.s.admin)("GET", "/api/rdos/opcoes")).status, 403);
    });
  });
});
