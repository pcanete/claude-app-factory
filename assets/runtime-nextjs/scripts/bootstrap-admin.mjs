import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import pg from "pg";
import { databaseConfig } from "./db-connection.mjs";

const { Client } = pg;
const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
// Corre en cada publicación: a quien ya está no le cambia nada. Nombrar titular a alguien que ya
// existe, o devolverle el acceso, se pide a propósito: `pnpm auth:bootstrap --titular`.
const nombrarTitular = process.argv.includes("--titular");
const displayName = process.env.BOOTSTRAP_ADMIN_NAME?.trim() || email;

if (!email || !/^\S+@\S+\.\S+$/.test(email)) throw new Error("Falta BOOTSTRAP_ADMIN_EMAIL válido.");

const spec = JSON.parse(await readFile(resolve("app-spec.json"), "utf8"));

/**
 * El rol del primer administrador sale de la AppSpec, no de un nombre fijo: una
 * aplicación neutral no tiene por qué llamar `admin` a nadie. Se elige el rol que
 * declara la capacidad `manage_users`; si la AppSpec no declara capacidades, el
 * que tiene todos los permisos sobre todas las entidades, que es la misma
 * heurística que aplica el runtime.
 */
function administratorRole() {
  const configured = process.env.BOOTSTRAP_ADMIN_ROLE?.trim();
  if (configured) {
    if (!spec.roles.some((role) => role.key === configured)) {
      throw new Error(`BOOTSTRAP_ADMIN_ROLE=${configured} no es un rol de la AppSpec.`);
    }
    return configured;
  }

  const declared = spec.roles.find((role) => role.capabilities?.includes("manage_users"));
  if (declared) return declared.key;

  const actions = ["list", "read", "create", "update", "delete"];
  const inferred = spec.roles.find((role) =>
    spec.entities.every((entity) =>
      actions.every((action) => (entity.permissions?.[role.key] ?? []).includes(action)),
    ),
  );
  if (inferred) return inferred.key;

  throw new Error(
    `Ningún rol puede administrar usuarios. Declará la capacidad manage_users en la AppSpec, ` +
      `o elegí uno con BOOTSTRAP_ADMIN_ROLE (disponibles: ${spec.roles.map((r) => r.key).join(", ")}).`,
  );
}

const roleKey = administratorRole();

const client = new Client(databaseConfig({ direct: true }));
await client.connect();
try {
  const role = await client.query("SELECT 1 FROM app_role WHERE key = $1", [roleKey]);
  if (!role.rowCount) {
    throw new Error(`El rol ${roleKey} no existe en la base: aplicá las migraciones antes de crear el administrador.`);
  }
  const [espacio] = (await client.query("SELECT id FROM app_space ORDER BY created_at, id LIMIT 1")).rows;
  const [hay] = (await client.query(
    "SELECT count(*)::int AS gente, coalesce(bool_or(owner), FALSE) AS titular FROM app_membership WHERE space_id = $1",
    [espacio.id],
  )).rows;
  if (nombrarTitular && hay.titular) throw new Error("El espacio ya tiene titular.");
  /** El primero en llegar a un espacio vacío queda como titular. */
  const sumar = (id) => client.query(
    `INSERT INTO app_membership (space_id, user_id, role_key, owner) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [espacio.id, id, roleKey, hay.gente === 0],
  );
  const existing = await client.query(
    `SELECT id, email, auth_subject, active
       FROM app_user
      WHERE lower(email) = $1
      LIMIT 1`,
    [email],
  );
  if (existing.rowCount) {
    const id = existing.rows[0].id;
    if (nombrarTitular || hay.gente === 0) await sumar(id);
    if (nombrarTitular) {
      await client.query("UPDATE app_user SET active = TRUE WHERE id = $1", [id]);
      await client.query(
        "UPDATE app_membership SET owner = TRUE, active = TRUE, role_key = $3, updated_at = now() WHERE space_id = $1 AND user_id = $2",
        [espacio.id, id, roleKey],
      );
    }
    console.log(JSON.stringify({ status: nombrarTitular ? "titular" : "exists", user: existing.rows[0] }, null, 2));
  } else {
    const created = await client.query(
      `INSERT INTO app_user (auth_subject, email, display_name, role_key, active)
       VALUES ($1, $2, $3, $4, TRUE)
       RETURNING id, email, auth_subject, role_key, active`,
      [`pending:${randomUUID()}`, email, displayName, roleKey],
    );
    await sumar(created.rows[0].id);
    if (nombrarTitular) await client.query("UPDATE app_membership SET owner = TRUE WHERE space_id = $1 AND user_id = $2", [espacio.id, created.rows[0].id]);
    console.log(JSON.stringify({ status: "created", user: created.rows[0] }, null, 2));
  }
} finally {
  await client.end();
}
