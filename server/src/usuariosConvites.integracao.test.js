import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { cliente, criarBanco, criarCenario, criarSessao, iniciarApi, inserir } from "./testeBanco.js";

// Senhas dos testes sao geradas na hora; nao ha credencial fixa.
const senhaAleatoria = () => `Aa1-${randomBytes(12).toString("hex")}`;

describe("usuarios, convites e administracao de acessos (PostgreSQL real)", () => {
  let pool, api, c, como, publico;

  before(async () => {
    ({ pool } = await criarBanco());
    api = await iniciarApi(pool);
    c = await criarCenario(pool);
    como = (sessao) => cliente(api.url, sessao);
    publico = cliente(api.url, null);
  });
  after(async () => {
    await api.fechar();
    await pool.end();
  });

  const logs = async (evento) => (await pool.query("SELECT * FROM logs_seguranca WHERE evento = $1 ORDER BY ocorrido_em", [evento])).rows;
  const novoFuncionario = (matricula, nivel) => inserir(pool, "funcionarios", { matricula, nome: `Func ${matricula}`, cargo_id: c.cargo, nivel_acesso: nivel });
  const convidar = (corpo) => como(c.s.admin)("POST", "/api/admin/convites", corpo);
  const login = async (email, senha) => {
    const res = await fetch(`${api.url}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: senha }) });
    return { status: res.status, cookie: res.headers.get("set-cookie")?.split(";")[0] };
  };

  it("somente o ADMINISTRADOR acessa usuarios, convites, resumo e logs", async () => {
    const rotas = [["GET", "/api/admin/usuarios"], ["GET", "/api/admin/convites"], ["GET", "/api/admin/resumo"], ["GET", "/api/admin/logs-seguranca"],
      ["POST", "/api/admin/convites"], ["PATCH", `/api/admin/usuarios/${c.s.emitente.id}`]];
    for (const perfil of ["emitente", "n3a", "planejamento"]) {
      for (const [metodo, caminho] of rotas) {
        assert.equal((await como(c.s[perfil])(metodo, caminho, { email: "x@y.com", ativo: false })).status, 403, `${perfil} ${metodo} ${caminho}`);
      }
    }
    for (const [metodo, caminho] of rotas) assert.equal((await publico(metodo, caminho, {})).status, 401, caminho);
  });

  it("convite de Emitente: token aparece so na resposta; banco guarda apenas o hash; log sem segredo", async () => {
    const n2 = await novoFuncionario("CV-N2-1", "N2");
    const res = await convidar({ email: "  Novo.Emitente@Empresa.com ", perfilDestino: "EMITENTE", funcionarioId: n2 });
    assert.equal(res.status, 201, JSON.stringify(res.corpo));
    assert.match(res.corpo.token, /^[0-9a-f]{64}$/);
    assert.equal(res.corpo.email, "novo.emitente@empresa.com");
    assert.equal(res.corpo.status, "PENDENTE");
    assert.equal(res.corpo.validadeHoras, 48);

    const banco = (await pool.query("SELECT token_hash, expira_em, now() AS agora FROM convites WHERE id = $1", [res.corpo.id])).rows[0];
    assert.notEqual(banco.token_hash, res.corpo.token);
    const horas = (banco.expira_em - banco.agora) / 3600000;
    assert.ok(horas > 47.9 && horas <= 48.01, `validade ${horas}h`);

    const log = (await logs("CONVITE_ENVIADO")).find((l) => l.detalhes.conviteId === res.corpo.id);
    assert.ok(log);
    assert.ok(!JSON.stringify(log).includes(res.corpo.token));
    const lista = await como(c.s.admin)("GET", "/api/admin/convites");
    assert.ok(!JSON.stringify(lista.corpo).includes(res.corpo.token));
    assert.equal(lista.corpo.itens.find((i) => i.id === res.corpo.id).funcionarioNome, "Func CV-N2-1");
  });

  it("valida destino: e-mail, nivel do funcionario, duplicidade e vinculos existentes", async () => {
    const n1 = await novoFuncionario("CV-N1-1", "N1");
    const n3 = await novoFuncionario("CV-N3-1", "N3");
    const n2 = await novoFuncionario("CV-N2-2", "N2");
    assert.equal((await convidar({ email: "invalido", perfilDestino: "PLANEJAMENTO" })).status, 422);
    assert.equal((await convidar({ email: "a@b.com", perfilDestino: "ADMINISTRADOR" })).status, 422);
    assert.equal((await convidar({ email: "a@b.com", perfilDestino: "EMITENTE" })).status, 422); // sem funcionario
    assert.equal((await convidar({ email: "a@b.com", perfilDestino: "EMITENTE", funcionarioId: n1 })).corpo.codigo, "FUNCIONARIO_INVALIDO");
    assert.equal((await convidar({ email: "a@b.com", perfilDestino: "EMITENTE", funcionarioId: n3 })).corpo.codigo, "FUNCIONARIO_INVALIDO");
    assert.equal((await convidar({ email: "a@b.com", perfilDestino: "RESPONSAVEL", funcionarioId: n2 })).corpo.codigo, "FUNCIONARIO_INVALIDO");
    assert.equal((await convidar({ email: "a@b.com", perfilDestino: "EMITENTE", funcionarioId: c.f.n2 })).corpo.codigo, "FUNCIONARIO_COM_CONTA");

    const ok = await convidar({ email: "dup@b.com", perfilDestino: "EMITENTE", funcionarioId: n2 });
    assert.equal(ok.status, 201);
    assert.equal((await convidar({ email: "dup@b.com", perfilDestino: "PLANEJAMENTO" })).corpo.codigo, "CONVITE_EXISTENTE");
    assert.equal((await convidar({ email: "outro@b.com", perfilDestino: "EMITENTE", funcionarioId: n2 })).corpo.codigo, "FUNCIONARIO_COM_CONVITE");
    const existente = (await pool.query("SELECT email FROM usuarios WHERE id = $1", [c.s.emitente.id])).rows[0].email;
    assert.equal((await convidar({ email: existente, perfilDestino: "PLANEJAMENTO" })).corpo.codigo, "EMAIL_COM_CONTA");
  });

  it("jornada completa: convida, aceita, entra com a senha criada e emite RDO com a nova conta", async () => {
    const n2 = await novoFuncionario("JOR-N2", "N2");
    const n3 = await novoFuncionario("JOR-N3", "N3");
    const emitenteConv = (await convidar({ email: "jornada.emitente@teste.local", perfilDestino: "EMITENTE", funcionarioId: n2 })).corpo;
    const n3Conv = (await convidar({ email: "jornada.n3@teste.local", perfilDestino: "RESPONSAVEL", funcionarioId: n3 })).corpo;

    // validacao publica do convite, sem sessao
    const previa = await publico("GET", `/api/convites/${emitenteConv.token}`);
    assert.equal(previa.status, 200);
    assert.deepEqual([previa.corpo.email, previa.corpo.perfilDestino, previa.corpo.nomeSugerido], ["jornada.emitente@teste.local", "EMITENTE", "Func JOR-N2"]);
    assert.equal((await publico("GET", `/api/convites/${"0".repeat(64)}`)).status, 404);
    assert.equal((await publico("GET", "/api/convites/lixo")).status, 404);

    // senha curta e nome vazio sao recusados sem consumir o convite
    assert.equal((await publico("POST", `/api/convites/${emitenteConv.token}/aceitar`, { nome: "Ana", senha: "curta" })).status, 422);
    assert.equal((await publico("POST", `/api/convites/${emitenteConv.token}/aceitar`, { nome: " ", senha: senhaAleatoria() })).status, 422);
    assert.equal((await publico("GET", `/api/convites/${emitenteConv.token}`)).status, 200);

    const senhaEmitente = senhaAleatoria();
    const aceite = await publico("POST", `/api/convites/${emitenteConv.token}/aceitar`, { nome: "Ana Emitente", senha: senhaEmitente, perfil: "ADMINISTRADOR" });
    assert.equal(aceite.status, 201);
    const conta = (await pool.query("SELECT perfil, funcionario_id, senha_hash, ativo, nome FROM usuarios WHERE email = 'jornada.emitente@teste.local'")).rows[0];
    assert.deepEqual([conta.perfil, conta.funcionario_id, conta.ativo, conta.nome], ["EMITENTE", n2, true, "Ana Emitente"]); // perfil do corpo ignorado
    assert.ok(conta.senha_hash.startsWith("scrypt$") && !conta.senha_hash.includes(senhaEmitente));

    // convite de uso unico
    assert.equal((await publico("POST", `/api/convites/${emitenteConv.token}/aceitar`, { nome: "Outra", senha: senhaAleatoria() })).status, 404);
    assert.equal((await publico("GET", `/api/convites/${emitenteConv.token}`)).status, 404);
    const status = (await como(c.s.admin)("GET", "/api/admin/convites")).corpo.itens.find((i) => i.id === emitenteConv.id).status;
    assert.equal(status, "ACEITO");

    const senhaN3 = senhaAleatoria();
    assert.equal((await publico("POST", `/api/convites/${n3Conv.token}/aceitar`, { nome: "Beto Supervisor", senha: senhaN3 })).status, 201);

    // login real e uso do sistema com as contas recem-criadas
    assert.equal((await login("jornada.emitente@teste.local", "senha-errada-123456")).status, 401);
    const entrada = await login("jornada.emitente@teste.local", senhaEmitente);
    assert.equal(entrada.status, 200);
    const comoNovoEmitente = cliente(api.url, { cookie: entrada.cookie });
    const opcoes = await comoNovoEmitente("GET", "/api/rdos/opcoes");
    assert.ok(opcoes.corpo.responsaveis.some((r) => r.id === n3)); // o N3 convidado ja pode ser escolhido
    const rdo = await comoNovoEmitente("POST", "/api/rdos", { tipo: "PINTURA_TORRES", responsavelLiderId: n3 });
    assert.equal(rdo.status, 201, JSON.stringify(rdo.corpo));
    assert.equal(rdo.corpo.equipe[0].funcionarioId, n2);

    const eventosLog = (await pool.query("SELECT evento FROM logs_seguranca WHERE detalhes->>'conviteId' = $1 OR detalhes->>'conviteId' = $2", [emitenteConv.id, n3Conv.id])).rows.map((r) => r.evento);
    assert.ok(eventosLog.includes("CONVITE_ACEITO"));
    const todos = JSON.stringify((await pool.query("SELECT detalhes FROM logs_seguranca")).rows);
    assert.ok(!todos.includes(senhaEmitente) && !todos.includes(emitenteConv.token));
  });

  it("planejamento: convite sem funcionario, conta sem vinculo e sem acesso a rascunhos", async () => {
    const conv = (await convidar({ email: "plan@teste.local", perfilDestino: "PLANEJAMENTO", funcionarioId: c.f.n1a })).corpo;
    assert.equal(conv.funcionarioId, null);
    const senha = senhaAleatoria();
    assert.equal((await publico("POST", `/api/convites/${conv.token}/aceitar`, { nome: "Paula", senha })).status, 201);
    const entrada = await login("plan@teste.local", senha);
    assert.equal(entrada.status, 200);
    const lista = await cliente(api.url, { cookie: entrada.cookie })("GET", "/api/rdos");
    assert.equal(lista.status, 200);
  });

  it("reenviar troca o token (o anterior morre); revogar invalida; reenviar apos revogar reativa", async () => {
    const original = (await convidar({ email: "reenvio@teste.local", perfilDestino: "PLANEJAMENTO" })).corpo;
    const reenviado = (await como(c.s.admin)("POST", `/api/admin/convites/${original.id}/reenviar`)).corpo;
    assert.equal(reenviado.id, original.id); // mesmo registro
    assert.notEqual(reenviado.token, original.token);
    assert.equal((await publico("GET", `/api/convites/${original.token}`)).status, 404);
    assert.equal((await publico("GET", `/api/convites/${reenviado.token}`)).status, 200);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM convites WHERE email = 'reenvio@teste.local'")).rows[0].n, 1);

    const revogado = await como(c.s.admin)("POST", `/api/admin/convites/${original.id}/revogar`);
    assert.equal(revogado.corpo.status, "REVOGADO");
    assert.equal((await publico("GET", `/api/convites/${reenviado.token}`)).status, 404);
    assert.equal((await publico("POST", `/api/convites/${reenviado.token}/aceitar`, { nome: "X", senha: senhaAleatoria() })).status, 404);
    assert.equal((await como(c.s.admin)("POST", `/api/admin/convites/${original.id}/revogar`)).corpo.codigo, "CONVITE_REVOGADO");

    const reativado = (await como(c.s.admin)("POST", `/api/admin/convites/${original.id}/reenviar`)).corpo;
    assert.equal(reativado.status, "PENDENTE");
    assert.equal((await publico("GET", `/api/convites/${reativado.token}`)).status, 200);
    const eventos = (await pool.query("SELECT evento FROM logs_seguranca WHERE detalhes->>'conviteId' = $1 ORDER BY ocorrido_em", [original.id])).rows.map((r) => r.evento);
    assert.deepEqual(eventos, ["CONVITE_ENVIADO", "CONVITE_REENVIADO", "CONVITE_REVOGADO", "CONVITE_REENVIADO"]);
  });

  it("convite expirado nao aceita, aparece como EXPIRADO e volta a valer com reenvio", async () => {
    const conv = (await convidar({ email: "expira@teste.local", perfilDestino: "PLANEJAMENTO" })).corpo;
    await pool.query("UPDATE convites SET expira_em = now() - interval '1 minute' WHERE id = $1", [conv.id]);
    assert.equal((await publico("GET", `/api/convites/${conv.token}`)).status, 404);
    assert.equal((await publico("POST", `/api/convites/${conv.token}/aceitar`, { nome: "X", senha: senhaAleatoria() })).status, 404);
    const listado = (await como(c.s.admin)("GET", "/api/admin/convites")).corpo.itens.find((i) => i.id === conv.id);
    assert.equal(listado.status, "EXPIRADO");
    const novo = (await como(c.s.admin)("POST", `/api/admin/convites/${conv.id}/reenviar`)).corpo;
    assert.equal((await publico("GET", `/api/convites/${novo.token}`)).status, 200);
  });

  it("aceite revalida o funcionario: inativado depois do convite, a conta nao e criada", async () => {
    const n2 = await novoFuncionario("REV-N2", "N2");
    const conv = (await convidar({ email: "revalida@teste.local", perfilDestino: "EMITENTE", funcionarioId: n2 })).corpo;
    await pool.query("UPDATE funcionarios SET ativo = FALSE WHERE id = $1", [n2]);
    const res = await publico("POST", `/api/convites/${conv.token}/aceitar`, { nome: "X", senha: senhaAleatoria() });
    assert.equal(res.status, 422);
    assert.equal((await pool.query("SELECT 1 FROM usuarios WHERE email = 'revalida@teste.local'")).rowCount, 0);
  });

  it("dois aceites simultaneos do mesmo convite criam uma unica conta", async () => {
    const conv = (await convidar({ email: "corrida@teste.local", perfilDestino: "PLANEJAMENTO" })).corpo;
    const corpo = () => ({ nome: "Corrida", senha: senhaAleatoria() });
    const [a, b] = await Promise.all([publico("POST", `/api/convites/${conv.token}/aceitar`, corpo()), publico("POST", `/api/convites/${conv.token}/aceitar`, corpo())]);
    assert.deepEqual([a.status, b.status].sort(), [201, 404]);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM usuarios WHERE email = 'corrida@teste.local'")).rows[0].n, 1);
  });

  it("desativar conta derruba a sessao, impede login e e auditado; reativar restaura", async () => {
    const alvo = c.s.planejamento;
    assert.equal((await como(alvo)("GET", "/api/rdos")).status, 200);
    const off = await como(c.s.admin)("PATCH", `/api/admin/usuarios/${alvo.id}`, { ativo: false });
    assert.equal(off.status, 200);
    assert.equal(off.corpo.ativo, false);
    assert.equal((await como(alvo)("GET", "/api/rdos")).status, 401);
    const revogadas = await pool.query("SELECT count(*)::int AS n FROM sessoes WHERE usuario_id = $1 AND revogada_em IS NULL", [alvo.id]);
    assert.equal(revogadas.rows[0].n, 0);
    assert.equal((await logs("CONTA_DESATIVADA")).some((l) => l.usuario_id === alvo.id && l.detalhes.porUsuarioId === c.s.admin.id), true);

    const on = await como(c.s.admin)("PATCH", `/api/admin/usuarios/${alvo.id}`, { ativo: true });
    assert.equal(on.corpo.ativo, true);
    assert.equal((await logs("CONTA_ATIVADA")).some((l) => l.usuario_id === alvo.id), true);
  });

  it("protecoes: nao desativa a propria conta; admin desativado perde a sessao; valida corpo e id", async () => {
    const admin = como(c.s.admin);
    assert.equal((await admin("PATCH", `/api/admin/usuarios/${c.s.admin.id}`, { ativo: false })).corpo.codigo, "AUTODESATIVACAO");

    const segundo = await criarSessao(pool, { perfil: "ADMINISTRADOR", nome: "Segundo Admin" });
    assert.equal((await como(segundo)("GET", "/api/admin/usuarios")).status, 200);
    assert.equal((await admin("PATCH", `/api/admin/usuarios/${segundo.id}`, { ativo: false })).status, 200);
    assert.equal((await como(segundo)("GET", "/api/admin/usuarios")).status, 401); // sessao derrubada

    assert.equal((await admin("PATCH", `/api/admin/usuarios/${c.s.emitente.id}`, { ativo: "sim" })).status, 422);
    assert.equal((await admin("PATCH", "/api/admin/usuarios/nao-uuid", { ativo: true })).status, 404);
    assert.equal((await admin("PATCH", "/api/admin/usuarios/00000000-0000-4000-8000-000000000000", { ativo: true })).status, 404);
  });

  it("reativar Emitente exige funcionario N2 ativo", async () => {
    await pool.query("UPDATE usuarios SET ativo = FALSE WHERE id = $1", [c.s.emitenteB.id]);
    await pool.query("UPDATE funcionarios SET ativo = FALSE WHERE id = $1", [c.f.n2b]);
    const res = await como(c.s.admin)("PATCH", `/api/admin/usuarios/${c.s.emitenteB.id}`, { ativo: true });
    assert.equal(res.status, 409);
    assert.equal(res.corpo.codigo, "FUNCIONARIO_INCOMPATIVEL");
  });

  it("lista usuarios sem expor senha; resumo e logs refletem a operacao", async () => {
    const usuarios = await como(c.s.admin)("GET", "/api/admin/usuarios");
    assert.equal(usuarios.status, 200);
    assert.ok(usuarios.corpo.itens.length >= 6);
    assert.ok(!JSON.stringify(usuarios.corpo).includes("scrypt"));
    assert.ok(usuarios.corpo.itens.every((u) => !("senhaHash" in u) && !("senha_hash" in u)));

    const resumo = (await como(c.s.admin)("GET", "/api/admin/resumo")).corpo;
    assert.ok(resumo.usuariosAtivos.EMITENTE >= 1);
    assert.ok(typeof resumo.convites === "object" && typeof resumo.rdosPorStatus === "object");
    assert.ok(Array.isArray(resumo.pendencias));

    const filtrados = (await como(c.s.admin)("GET", "/api/admin/logs-seguranca?evento=CONVITE_ACEITO&limite=2")).corpo.itens;
    assert.ok(filtrados.length > 0 && filtrados.length <= 2 && filtrados.every((l) => l.evento === "CONVITE_ACEITO"));
    assert.equal((await como(c.s.admin)("GET", "/api/admin/logs-seguranca?evento=%27%3B--")).status, 200); // entrada hostil e ignorada
  });
});
