import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cliente, criarBanco, criarCenario, iniciarApi } from "./testeBanco.js";

describe("cadastros administrativos (PostgreSQL real, sessao real)", () => {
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

  const recursos = ["cargos", "areas", "fiscais", "pacotes", "funcionarios", "vistos"];

  it("sem sessao: 401 em todos os cadastros", async () => {
    for (const r of recursos) assert.equal((await como(null)("GET", `/api/admin/${r}`)).status, 401, r);
  });

  it("somente ADMINISTRADOR acessa; demais perfis recebem 403 em leitura e escrita", async () => {
    for (const perfil of ["emitente", "n3a", "planejamento"]) {
      for (const r of recursos) {
        assert.equal((await como(c.s[perfil])("GET", `/api/admin/${r}`)).status, 403, `${perfil} GET ${r}`);
      }
      assert.equal((await como(c.s[perfil])("POST", "/api/admin/areas", { nome: "Invasora" })).status, 403, perfil);
      assert.equal((await como(c.s[perfil])("PATCH", `/api/admin/areas/${c.cad.area}`, { ativo: false })).status, 403, perfil);
    }
    const area = await pool.query("SELECT ativo FROM areas WHERE id = $1", [c.cad.area]);
    assert.equal(area.rows[0].ativo, true);
  });

  it("ignora perfil enviado pelo cliente (cabecalho e corpo): vale a sessao", async () => {
    const res = await fetch(`${api.url}/api/admin/areas`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: c.s.emitente.cookie, "x-usuario-perfil": "ADMINISTRADOR" },
      body: JSON.stringify({ nome: "Forjada", perfil: "ADMINISTRADOR" }),
    });
    assert.equal(res.status, 403);
    const existe = await pool.query("SELECT 1 FROM areas WHERE nome = 'Forjada'");
    assert.equal(existe.rowCount, 0);
  });

  it("area/fiscal/pacote/cargo: cria, rejeita duplicado ativo, edita e inativa (sem exclusao fisica)", async () => {
    const admin = como(c.s.admin);
    for (const r of ["areas", "fiscais", "pacotes", "cargos"]) {
      const criado = await admin("POST", `/api/admin/${r}`, { nome: `  Novo ${r}  ` });
      assert.equal(criado.status, 201, r);
      assert.equal(criado.corpo.nome, `Novo ${r}`);
      assert.equal(criado.corpo.ativo, true);

      const duplicado = await admin("POST", `/api/admin/${r}`, { nome: `Novo ${r}` });
      assert.equal(duplicado.status, 409, r);
      assert.equal(duplicado.corpo.codigo, "NOME_DUPLICADO");

      const editado = await admin("PATCH", `/api/admin/${r}/${criado.corpo.id}`, { nome: `Editado ${r}` });
      assert.equal(editado.corpo.nome, `Editado ${r}`);

      const inativo = await admin("PATCH", `/api/admin/${r}/${criado.corpo.id}`, { ativo: false });
      assert.equal(inativo.corpo.ativo, false);

      // inativo libera o nome e continua listado
      assert.equal((await admin("POST", `/api/admin/${r}`, { nome: `Editado ${r}` })).status, 201);
      const lista = await admin("GET", `/api/admin/${r}`);
      assert.ok(lista.corpo.itens.some((i) => i.id === criado.corpo.id && i.ativo === false));
    }
  });

  it("valida entrada: nome vazio/longo, id invalido, corpo vazio", async () => {
    const admin = como(c.s.admin);
    assert.equal((await admin("POST", "/api/admin/areas", { nome: "   " })).status, 422);
    assert.equal((await admin("POST", "/api/admin/areas", { nome: "x".repeat(151) })).status, 422);
    assert.equal((await admin("PATCH", "/api/admin/areas/nao-e-uuid", { nome: "x" })).status, 404);
    assert.equal((await admin("PATCH", `/api/admin/areas/${c.cad.area}`, {})).status, 422);
    assert.equal((await admin("PATCH", "/api/admin/areas/00000000-0000-4000-8000-000000000000", { nome: "x" })).status, 404);
  });

  it("cargo com funcionarios ativos nao pode ser inativado", async () => {
    const res = await como(c.s.admin)("PATCH", `/api/admin/cargos/${c.cargo}`, { ativo: false });
    assert.equal(res.status, 409);
    assert.equal(res.corpo.codigo, "CARGO_EM_USO");
  });

  it("funcionarios: cria com cargo e nivel, valida matricula unica, cargo e nivel", async () => {
    const admin = como(c.s.admin);
    const base = { matricula: "NOVO-1", nome: "Fulano de Tal", cargoId: c.cargo, nivelAcesso: "N1" };
    const criado = await admin("POST", "/api/admin/funcionarios", base);
    assert.equal(criado.status, 201);
    assert.equal(criado.corpo.nivelAcesso, "N1");
    assert.equal(criado.corpo.ativo, true);
    assert.equal(criado.corpo.cargoNome, "Técnico de acesso por cordas");

    const dup = await admin("POST", "/api/admin/funcionarios", base);
    assert.equal(dup.status, 409);
    assert.equal(dup.corpo.codigo, "MATRICULA_DUPLICADA");

    assert.equal((await admin("POST", "/api/admin/funcionarios", { ...base, matricula: "NOVO-2", nivelAcesso: "N9" })).status, 422);
    assert.equal((await admin("POST", "/api/admin/funcionarios", { ...base, matricula: "NOVO-3", cargoId: "00000000-0000-4000-8000-000000000000" })).status, 422);
    assert.equal((await admin("POST", "/api/admin/funcionarios", { ...base, matricula: "NOVO-4", ativo: false })).corpo.ativo, true);

    const promovido = await admin("PATCH", `/api/admin/funcionarios/${criado.corpo.id}`, { nivelAcesso: "N2", nome: "Fulano Promovido" });
    assert.equal(promovido.corpo.nivelAcesso, "N2");
    assert.equal(promovido.corpo.nome, "Fulano Promovido");
  });

  it("funcionario com conta ativa nao pode ficar incompativel com o perfil", async () => {
    const admin = como(c.s.admin);
    const rebaixar = await admin("PATCH", `/api/admin/funcionarios/${c.f.n2}`, { nivelAcesso: "N1" });
    assert.equal(rebaixar.status, 409);
    assert.equal(rebaixar.corpo.codigo, "FUNCIONARIO_COM_CONTA");
    assert.equal((await admin("PATCH", `/api/admin/funcionarios/${c.f.n3a}`, { ativo: false })).status, 409);
    const intacto = await pool.query("SELECT nivel_acesso FROM funcionarios WHERE id = $1", [c.f.n2]);
    assert.equal(intacto.rows[0].nivel_acesso, "N2");
  });

  it("vistos: cria, valida tipo, edita e inativa", async () => {
    const admin = como(c.s.admin);
    const criado = await admin("POST", "/api/admin/vistos", { nomeResponsavel: "Maria Supervisora", tipoVisto: "SUPERVISOR" });
    assert.equal(criado.status, 201);
    assert.equal(criado.corpo.tipoVisto, "SUPERVISOR");
    assert.equal((await admin("POST", "/api/admin/vistos", { nomeResponsavel: "X", tipoVisto: "OUTRO" })).status, 422);
    const inativo = await admin("PATCH", `/api/admin/vistos/${criado.corpo.id}`, { ativo: false, nomeResponsavel: "Maria S." });
    assert.equal(inativo.corpo.ativo, false);
    assert.equal(inativo.corpo.nomeResponsavel, "Maria S.");
  });
});
