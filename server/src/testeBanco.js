// Apoio aos testes: PostgreSQL em memoria (PGlite) com o schema oficial e uma interface compativel com pg.Pool.
// Nao ha dados de demonstracao: cada teste cria apenas o que precisa, com identificadores aleatorios.
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { createApp } from "./app.js";
import { sha256 } from "./auth.js";
import { createPostgresRdoStore } from "./rdoStore.js";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "../..");

export async function criarBanco() {
  const db = new PGlite();
  // pgcrypto nao e necessario: gen_random_uuid() e nativo desde o PostgreSQL 13.
  const schema = readFileSync(join(raiz, "schema/001_init.sql"), "utf8").replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/, "");
  await db.exec(schema);
  // Migracoes posteriores ao 001 que afetam o fluxo do RDO (idempotentes).
  await db.exec(readFileSync(join(raiz, "schema/004_corrige_exclusao_linha_emitida.sql"), "utf8"));

  // Uma unica conexao: serializa transacoes para imitar o isolamento que o pool real oferece.
  // O PGlite nao devolve rowCount como o pg; o adaptador o calcula.
  const executar = async (texto, params) => {
    const resultado = await db.query(texto, params);
    return { ...resultado, rowCount: resultado.rows.length || resultado.affectedRows || 0 };
  };
  let fila = Promise.resolve();
  const pool = {
    query: executar,
    connect: async () => {
      let liberar;
      const anterior = fila;
      fila = new Promise((resolve) => (liberar = resolve));
      await anterior;
      return { query: executar, release: () => liberar() };
    },
    end: () => db.close(),
  };
  return { db, pool };
}

export async function iniciarApi(pool) {
  const app = createApp(createPostgresRdoStore(pool), pool);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    fechar: () => new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

/** Cria um usuario e uma sessao valida direto no banco (sem senha), devolvendo o cookie. */
export async function criarSessao(pool, { perfil, funcionarioId = null, nome = perfil }) {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO usuarios (id, funcionario_id, nome, email, perfil) VALUES ($1, $2, $3, $4, $5)`,
    [id, funcionarioId, nome, `${id}@teste.local`, perfil]
  );
  const token = randomBytes(32).toString("hex");
  await pool.query(`INSERT INTO sessoes (usuario_id, token_hash, expira_em) VALUES ($1, $2, now() + interval '1 hour')`, [id, sha256(token)]);
  return { id, perfil, funcionarioId, cookie: `rdo_session=${token}` };
}

export function cliente(url, sessao) {
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${url}${caminho}`, {
      method: metodo,
      headers: { "content-type": "application/json", ...(sessao ? { cookie: sessao.cookie } : {}) },
      body: corpo === undefined || metodo === "GET" ? undefined : JSON.stringify(corpo),
    });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  };
}

export async function inserir(pool, tabela, campos) {
  const colunas = Object.keys(campos);
  const r = await pool.query(
    `INSERT INTO ${tabela} (${colunas.join(", ")}) VALUES (${colunas.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
    Object.values(campos)
  );
  return r.rows[0].id;
}

/** Cenario minimo para exercitar o fluxo completo. Todos os dados sao descartaveis e criados no proprio teste. */
export async function criarCenario(pool) {
  const cargo = await inserir(pool, "cargos", { nome: "Técnico de acesso por cordas" });
  const funcionario = (matricula, nome, nivel) =>
    inserir(pool, "funcionarios", { matricula, nome, cargo_id: cargo, nivel_acesso: nivel });
  const f = {
    n2: await funcionario("T-N2-A", "Encarregado A", "N2"),
    n2b: await funcionario("T-N2-B", "Encarregado B", "N2"),
    n1a: await funcionario("T-N1-A", "Executante A", "N1"),
    n1b: await funcionario("T-N1-B", "Executante B", "N1"),
    n3a: await funcionario("T-N3-A", "Supervisor A", "N3"),
    n3b: await funcionario("T-N3-B", "Supervisor B", "N3"),
  };
  const s = {
    admin: await criarSessao(pool, { perfil: "ADMINISTRADOR" }),
    emitente: await criarSessao(pool, { perfil: "EMITENTE", funcionarioId: f.n2 }),
    emitenteB: await criarSessao(pool, { perfil: "EMITENTE", funcionarioId: f.n2b }),
    n3a: await criarSessao(pool, { perfil: "RESPONSAVEL", funcionarioId: f.n3a }),
    n3b: await criarSessao(pool, { perfil: "RESPONSAVEL", funcionarioId: f.n3b }),
    planejamento: await criarSessao(pool, { perfil: "PLANEJAMENTO" }),
  };
  const cad = {
    area: await inserir(pool, "areas", { nome: "Área 1" }),
    fiscal: await inserir(pool, "fiscais", { nome: "Fiscal 1" }),
    pacote: await inserir(pool, "pacotes", { nome: "Pacote 1" }),
    vistoEnc: await inserir(pool, "vistos_cadastrados", { nome_responsavel: "Encarregado Visto", tipo_visto: "ENCARREGADO" }),
    vistoEnc2: await inserir(pool, "vistos_cadastrados", { nome_responsavel: "Outro Encarregado", tipo_visto: "ENCARREGADO" }),
    vistoCli: await inserir(pool, "vistos_cadastrados", { nome_responsavel: "Cliente Visto", tipo_visto: "CLIENTE" }),
  };
  return { cargo, f, s, cad };
}
