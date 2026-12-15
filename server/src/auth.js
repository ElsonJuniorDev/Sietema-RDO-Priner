import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { HttpError } from "./httpErrors.js";
const scrypt = promisify(scryptCallback);
export const COOKIE = "rdo_session";
export const SESSION_SECONDS = 8 * 60 * 60;
export const sha256 = (value) => createHash("sha256").update(value).digest("hex");
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$16384$8$1$${salt.toString("hex")}$${key.toString("hex")}`;
}
export async function verifyPassword(password, encoded) {
  if (typeof encoded !== "string") return false;
  const [algorithm, n, r, p, saltHex, keyHex] = encoded.split("$");
  if (algorithm !== "scrypt" || n !== "16384" || r !== "8" || p !== "1" || !/^[0-9a-f]{32}$/i.test(saltHex ?? "") || !/^[0-9a-f]{128}$/i.test(keyHex ?? "")) return false;
  const expected = Buffer.from(keyHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return timingSafeEqual(expected, actual);
}
function cookieValue(req) {
  const item = (req.headers.cookie ?? "").split(";").map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`));
  return item ? decodeURIComponent(item.slice(COOKIE.length + 1)) : null;
}
export function createAuthMiddleware(pool) {
  return async (req, _res, next) => {
    try {
      const token = cookieValue(req);
      if (!token || !/^[0-9a-f]{64}$/i.test(token)) throw new HttpError(401, "NAO_AUTENTICADO", "Faça login para continuar.");
      const result = await pool.query(`SELECT s.id AS session_id, u.id, u.perfil, u.funcionario_id
        FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
        WHERE s.token_hash = $1 AND s.revogada_em IS NULL AND s.expira_em > now() AND u.ativo = TRUE`, [sha256(token)]);
      if (!result.rowCount) throw new HttpError(401, "NAO_AUTENTICADO", "Sessão inválida ou expirada.");
      const row = result.rows[0];
      req.usuario = { id: row.id, perfil: row.perfil, funcionarioId: row.funcionario_id };
      req.sessionId = row.session_id;
      next();
    } catch (error) { next(error); }
  };
}
export function newSessionToken() { return randomBytes(32).toString("hex"); }
