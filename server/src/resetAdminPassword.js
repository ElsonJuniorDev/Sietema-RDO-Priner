import { emitKeypressEvents } from "node:readline";
import { stdin, stdout } from "node:process";
import { createDatabasePool } from "./database.js";
import { hashPassword } from "./auth.js";

function hiddenPrompt(label) {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY || !stdin.setRawMode) {
      reject(new Error("Execute em um terminal interativo para informar a senha com segurança."));
      return;
    }
    stdout.write(label);
    emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdin.resume();
    let value = "";
    const onKey = (char, key) => {
      if (key?.ctrl && key.name === "c") {
        stdin.setRawMode(false); stdin.off("keypress", onKey); stdout.write("\n");
        reject(new Error("Operação cancelada.")); return;
      }
      if (key?.name === "return") {
        stdin.setRawMode(false); stdin.off("keypress", onKey); stdout.write("\n"); resolve(value); return;
      }
      if (key?.name === "backspace") {
        if (value.length) { value = value.slice(0, -1); stdout.write("\b \b"); }
        return;
      }
      if (char && !key?.ctrl) { value += char; stdout.write("*"); }
    };
    stdin.on("keypress", onKey);
  });
}

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error("Uso: npm run reset:admin-password -- email@exemplo.com");
  process.exit(1);
}
const pool = createDatabasePool();
try {
  const first = await hiddenPrompt("Nova senha (mínimo 12 caracteres): ");
  const second = await hiddenPrompt("Confirme a nova senha: ");
  if (first.length < 12) throw new Error("A senha precisa ter pelo menos 12 caracteres.");
  if (first !== second) throw new Error("As senhas não coincidem.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      "UPDATE usuarios SET senha_hash=$1, atualizado_em=now() WHERE email=$2 AND perfil='ADMINISTRADOR' RETURNING id",
      [await hashPassword(first), email]
    );
    if (!result.rowCount) throw new Error("Administrador não encontrado para esse e-mail.");
    await client.query("UPDATE sessoes SET revogada_em=now() WHERE usuario_id=$1 AND revogada_em IS NULL", [result.rows[0].id]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
  console.log("Senha atualizada. Entre novamente com a nova senha.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally { await pool.end(); }
