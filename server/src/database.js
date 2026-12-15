import pg from "pg";

const { Pool } = pg;

export function createDatabasePool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) {
    throw new Error("DATABASE_URL nao esta configurada.");
  }

  const pool = new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    keepAlive: true,
  });

  pool.on("error", (error) => {
    console.error("Erro inesperado no pool PostgreSQL:", error.message);
  });

  return pool;
}
