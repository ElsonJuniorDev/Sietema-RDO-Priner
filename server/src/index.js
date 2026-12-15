import { createApp } from "./app.js";
import { createDatabasePool } from "./database.js";
import { createPostgresRdoStore } from "./rdoStore.js";

const port = Number(process.env.PORT ?? 3001);
const databasePool = createDatabasePool();

try {
  await databasePool.query("SELECT 1");
  console.log("Conexao com PostgreSQL estabelecida.");

  const app = createApp(createPostgresRdoStore(databasePool), databasePool);
  const server = app.listen(port, () => {
    console.log(`API RDO em http://localhost:${port}`);
  });

  const shutdown = () => {
    server.close(() => {
      databasePool.end().finally(() => process.exit(0));
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
} catch (error) {
  console.error("Nao foi possivel conectar ao PostgreSQL:", error.message);
  await databasePool.end();
  process.exitCode = 1;
}
