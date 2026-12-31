import type { PoolClient } from "pg";
import { espacioActual, sql, transactionSql, transaccionSistema } from "@/lib/db";
import { personaPorCorreo } from "@/platform/spaces/store";

export type ManagedUser = {
  id: string;
  authSubject: string;
  email: string;
  displayName: string;
  roleKey: string;
  roleLabel: string;
  active: boolean;
  /** Titular del espacio: sólo él cambia lo suyo. */
  owner: boolean;
  /** Está también en otro espacio: su nombre y su correo no los cambia ninguno de los dos. */
  shared: boolean;
  createdAt: Date;
  updatedAt: Date;
};

type ManagedUserRow = {
  id: string;
  auth_subject: string;
  email: string;
  display_name: string;
  role_key: string;
  role_label: string;
  active: boolean;
  owner: boolean;
  shared: boolean;
  created_at: Date;
  updated_at: Date;
};

export type ManagedUserInput = {
  email: string;
  displayName: string;
  roleKey: string;
  active: boolean;
};

/**
 * Las personas del espacio en curso. El espacio va escrito en cada consulta porque las que
 * cambian personas corren como sistema, donde la base no filtra.
 */
const EN_ESTE_ESPACIO = `FROM app_user AS users
                       JOIN app_membership AS m ON m.user_id = users.id AND m.space_id = app_current_space()`;

const USER_SELECT = `SELECT users.id,
                            users.auth_subject,
                            users.email,
                            users.display_name,
                            m.role_key,
                            roles.label AS role_label,
                            (m.active AND users.active) AS active,
                            m.owner,
                            users.created_at,
                            users.updated_at
                       ${EN_ESTE_ESPACIO}
                       JOIN app_role AS roles ON roles.key = m.role_key`;

function mapUser(row: ManagedUserRow): ManagedUser {
  return {
    id: row.id,
    authSubject: row.auth_subject,
    email: row.email,
    displayName: row.display_name,
    roleKey: row.role_key,
    roleLabel: row.role_label,
    active: row.active,
    owner: row.owner,
    shared: row.shared ?? false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function isManagedUserId(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function isLocalPreviewIdentity(authSubject: string) {
  return authSubject.startsWith("development:");
}

export function isPendingIdentity(authSubject: string) {
  return authSubject.startsWith("pending:");
}

type UserFilters = { query?: string; active?: boolean };

function userWhere(filters: UserFilters, values: unknown[]) {
  const conditions: string[] = [];
  if (filters.query) {
    values.push(`%${filters.query}%`);
    conditions.push(`(users.display_name ILIKE $${values.length} OR users.email ILIKE $${values.length})`);
  }
  if (typeof filters.active === "boolean") {
    values.push(filters.active);
    conditions.push(`(m.active AND users.active) = $${values.length}`);
  }
  return conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
}

/**
 * Los totales de la cabecera se cuentan en la base, no sobre la página que se está
 * mostrando: contar las filas traídas daría "50 usuarios" en cuanto hubiera 51.
 */
export async function userSummary() {
  const filas = await sql<{ total: number; activos: number; pendientes: number }>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE m.active AND users.active)::int AS activos,
            count(*) FILTER (WHERE users.auth_subject LIKE 'pending:%')::int AS pendientes
       ${EN_ESTE_ESPACIO}`,
  );
  return filas[0] ?? { total: 0, activos: 0, pendientes: 0 };
}

export async function countManagedUsers(filters: UserFilters = {}) {
  const values: unknown[] = [];
  const where = userWhere(filters, values);
  const filas = await sql<{ total: number }>(
    `SELECT count(*)::int AS total ${EN_ESTE_ESPACIO} ${where}`,
    values,
  );
  return filas[0]?.total ?? 0;
}

/**
 * Antes cortaba en 250 sin decirlo: el usuario 251 no aparecía y nada lo señalaba.
 * Un techo silencioso es peor que una página: al menos la página se ve.
 */
export async function listManagedUsers(
  filters: UserFilters & { limit?: number; offset?: number } = {},
) {
  const values: unknown[] = [];
  const where = userWhere(filters, values);
  values.push(filters.limit ?? 50);
  const limitPlaceholder = `$${values.length}`;
  values.push(filters.offset ?? 0);
  const offsetPlaceholder = `$${values.length}`;
  const rows = await sql<ManagedUserRow>(
    `${USER_SELECT}
      ${where}
      ORDER BY users.active DESC, users.display_name ASC
      LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
    values,
  );
  return rows.map(mapUser);
}

/** Con `shared`, que sólo se puede saber mirando fuera del espacio. */
async function leer(client: PoolClient, id: string, bloqueo: string) {
  const [fila] = await transactionSql<ManagedUserRow>(client, `${USER_SELECT} WHERE users.id = $1 ${bloqueo}`, [id]);
  if (!fila) return null;
  const [otros] = await transactionSql<{ shared: boolean }>(
    client,
    "SELECT EXISTS (SELECT 1 FROM app_membership WHERE user_id = $1 AND space_id <> app_current_space()) AS shared",
    [id],
  );
  return mapUser({ ...fila, shared: otros.shared });
}

export async function getManagedUser(id: string) {
  return transaccionSistema((client) => leer(client, id, ""), await espacioActual());
}

export async function getManagedUserForUpdate(client: PoolClient, id: string) {
  return leer(client, id, "FOR UPDATE OF users, m");
}

/**
 * Suma una persona a este espacio. Si ya usa la aplicación en otro, es la misma persona con el
 * mismo correo: se agrega la membresía y no se tocan sus datos. Null si ya estaba acá.
 */
export async function createManagedUser(client: PoolClient, input: ManagedUserInput) {
  const persona = await personaPorCorreo(client, input);
  const [membresia] = await transactionSql<{ user_id: string }>(
    client,
    `INSERT INTO app_membership (space_id, user_id, role_key, active) VALUES (app_current_space(), $1, $2, $3)
     ON CONFLICT DO NOTHING RETURNING user_id`,
    [persona.id, input.roleKey, input.active],
  );
  return membresia ? persona.id : null;
}

/**
 * El correo decide quién entra y a quién se invita, así que sólo se corrige mientras nadie entró
 * con él. Después es el que verificó la persona: si se pudiera cambiar, alguien pondría el de otro
 * y recibiría los espacios a los que inviten a ese otro.
 */
export const correoEditable = (persona: ManagedUser) => !persona.shared && isPendingIdentity(persona.authSubject);

export async function updateManagedUser(client: PoolClient, before: ManagedUser, input: ManagedUserInput) {
  if (before.email !== input.email && !correoEditable(before)) throw new Error("CORREO_VERIFICADO");
  if (!before.shared) {
    await transactionSql(
      client,
      "UPDATE app_user SET email = $2, display_name = $3, updated_at = now() WHERE id = $1",
      [before.id, input.email, input.displayName],
    );
  }
  await transactionSql(
    client,
    `UPDATE app_membership SET role_key = $2, active = $3, updated_at = now()
      WHERE user_id = $1 AND space_id = app_current_space()`,
    [before.id, input.roleKey, input.active],
  );
  // Una cuenta desactivada antes de que hubiera espacios vuelve a entrar si acá se la activa.
  if (input.active && !before.active) await transactionSql(client, "UPDATE app_user SET active = TRUE WHERE id = $1", [before.id]);
}

/**
 * Elimina una persona que nunca operó.
 *
 * Igual que con las conexiones de agente, desactivar y eliminar responden a casos
 * distintos. Quien ya trabajó en el sistema tiene auditoría a su nombre: borrarlo la
 * dejaría sin autor -- `app_audit_log.actor_id` es `ON DELETE SET NULL`, así que la
 * base lo permitiría sin quejarse y la evidencia quedaría muda. Esa persona se
 * desactiva y pierde el acceso conservando lo que hizo.
 *
 * Una invitación cargada con el correo equivocado, en cambio, no tiene nada detrás.
 * Obligar a convivir con ella para siempre es la clase de rigidez que hace que la
 * gente deje de confiar en la lista.
 */
export async function deleteManagedUser(client: PoolClient, id: string) {
  const usos = await transactionSql<{ auditoria: number; configuracion: number }>(
    client,
    `SELECT
       (SELECT count(*)::int FROM app_audit_log WHERE actor_id = $1 AND space_id = app_current_space()) AS auditoria,
       (SELECT count(*)::int FROM app_setting WHERE updated_by = $1 AND space_id = app_current_space()) AS configuracion`,
    [id],
  );
  const historial = (usos[0]?.auditoria ?? 0) + (usos[0]?.configuracion ?? 0);
  if (historial > 0) return { eliminado: false as const, historial };

  const filas = await transactionSql<{ user_id: string }>(
    client,
    "DELETE FROM app_membership WHERE user_id = $1 AND space_id = app_current_space() AND NOT owner RETURNING user_id",
    [id],
  );
  // La persona se va del todo sólo si no está en ningún otro lado y nunca hizo nada.
  await transactionSql(
    client,
    `DELETE FROM app_user u WHERE u.id = $1
        AND NOT EXISTS (SELECT 1 FROM app_membership WHERE user_id = u.id)
        AND NOT EXISTS (SELECT 1 FROM app_audit_log WHERE actor_id = u.id)`,
    [id],
  );
  return { eliminado: Boolean(filas[0]), historial: 0 };
}
