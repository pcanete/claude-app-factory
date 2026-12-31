import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { databaseConfig } from "./db-connection.mjs";

const { Client } = pg;

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1]?.trim() : undefined;
}

const name = argument("name");
const roleKey = argument("role");
const spaceSlug = argument("space") ?? "principal";
const ownerEmail = argument("owner")?.toLowerCase();
const expiresDaysRaw = argument("expires-days");
const access = argument("access") ?? "read";
if (!name || !roleKey || !ownerEmail) {
  throw new Error('Uso: pnpm mcp:agent:create -- --name "Riel" --role admin --owner persona@ejemplo.com [--access read|write|full|admin] [--space principal] [--expires-days 90]');
}
if (name.length > 120 || !/^[a-z][a-z0-9_]{0,47}$/.test(roleKey)) {
  throw new Error("Nombre o rol inválido.");
}
const expiresDays = expiresDaysRaw === undefined ? null : Number(expiresDaysRaw);
if (expiresDays !== null && (!Number.isInteger(expiresDays) || expiresDays < 1 || expiresDays > 3650)) {
  throw new Error("--expires-days debe estar entre 1 y 3650.");
}
if (!new Set(["read", "write", "full", "admin"]).has(access)) {
  throw new Error("--access debe ser read, write, full o admin.");
}
// `admin` suma la configuracion del sistema, que no viene con `full`: cambiar como se
// comporta la aplicacion es otra superficie que leer y escribir sus datos.
const scopes = [
  "schema:read",
  "records:read",
  ...(access === "write" || access === "full" || access === "admin" ? ["records:write"] : []),
  ...(access === "full" || access === "admin" ? ["records:delete"] : []),
  ...(access === "admin" ? ["settings:read", "settings:write"] : []),
];


const token = `factory_mcp_${randomBytes(32).toString("base64url")}`;
const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
const client = new Client(databaseConfig({ direct: true }));
await client.connect();

try {
  const role = await client.query("SELECT key FROM app_role WHERE key = $1", [roleKey]);
  if (!role.rowCount) throw new Error(`El rol ${roleKey} no existe en AppSpec.`);
  // Un agente responde ante una persona: sin responsable activo no se emite credencial.
  const owner = await client.query(
    `SELECT u.id, (u.active AND m.active) AS active, m.space_id
       FROM app_user u JOIN app_membership m ON m.user_id = u.id JOIN app_space s ON s.id = m.space_id
      WHERE lower(u.email) = $1 AND (s.slug = $2 OR ($2 = 'principal' AND (SELECT count(*) FROM app_space) = 1))`,
    [ownerEmail, spaceSlug],
  );
  if (!owner.rowCount) throw new Error(`No hay ningún usuario con el correo ${ownerEmail} en el espacio ${spaceSlug}.`);
  if (!owner.rows[0].active) throw new Error(`${ownerEmail} está desactivado y no puede ser responsable.`);
  const expiresAt = expiresDays === null
    ? null
    : new Date(Date.now() + expiresDays * 24 * 60 * 60 * 1_000).toISOString();
  await client.query(
    `INSERT INTO app_agent (name, token_hash, role_key, scopes, expires_at, owner_user_id, created_by_user_id, space_id)
     VALUES ($1, $2, $3, $4::text[], $5, $6, $7, $8)`,
    [name, tokenHash, roleKey, scopes, expiresAt, owner.rows[0].id, owner.rows[0].id, owner.rows[0].space_id],
  );
  console.log("Agente MCP creado. Guardá este token ahora; no puede recuperarse después:");
  console.log(token);
} finally {
  await client.end();
}
