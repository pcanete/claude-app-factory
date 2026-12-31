import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { recordAuditEvent } from "@/lib/audit";
import { sqlSistema, transactionSql, transaccionSistema } from "@/lib/db";

/**
 * Los espacios de la instalación. Esto no es de ningún espacio: lo usa sólo quien administra la
 * instalación, que es el titular del primero (`administraInstalacion`).
 */
export type Espacio = { id: string; slug: string; name: string; active: boolean; titular: string | null; personas: number };

export async function administraInstalacion(personaId: string) {
  const [fila] = await sqlSistema<{ si: boolean }>(
    `SELECT m.owner AND m.active AS si FROM app_membership m
      WHERE m.user_id = $1 AND m.space_id = (SELECT id FROM app_space ORDER BY created_at, id LIMIT 1)`,
    [personaId],
  );
  return fila?.si === true;
}

/** Nombre, titular y cuánta gente. Nada de lo que hay adentro. */
export async function listarEspacios() {
  return sqlSistema<Espacio>(
    `SELECT s.id, s.slug, s.name, s.active,
            (SELECT u.email FROM app_membership m JOIN app_user u ON u.id = m.user_id WHERE m.space_id = s.id AND m.owner) AS titular,
            (SELECT count(*)::int FROM app_membership m WHERE m.space_id = s.id AND m.active) AS personas
       FROM app_space s ORDER BY s.created_at, s.id`,
  );
}

/** El espacio al que pertenece un registro, para lo que llega con una llave firmada y sin sesión. */
export async function espacioDelRegistro(tabla: "iteracion" | "app_order_link", id: string): Promise<string | null> {
  const [fila] = await sqlSistema<{ id: string }>(
    `SELECT s.id FROM "${tabla}" r JOIN app_space s ON s.id = r.space_id WHERE r.id = $1 AND s.active`,
    [id],
  );
  return fila?.id ?? null;
}

/** La persona de ese correo, o una nueva que queda pendiente de entrar por primera vez. */
export async function personaPorCorreo(client: PoolClient, entrada: { email: string; displayName: string; roleKey: string }) {
  const [creada] = await transactionSql<{ id: string }>(
    client,
    `INSERT INTO app_user (auth_subject, email, display_name, role_key) VALUES ($1, $2, $3, $4)
     ON CONFLICT DO NOTHING RETURNING id`,
    [`pending:${randomUUID()}`, entrada.email, entrada.displayName, entrada.roleKey],
  );
  if (creada) return { id: creada.id, nueva: true };
  const [existente] = await transactionSql<{ id: string }>(client, "SELECT id FROM app_user WHERE lower(email) = $1", [entrada.email]);
  if (!existente) throw new Error("No se pudo crear la persona.");
  // Desactivada antes de que hubiera espacios: entra a éste. Donde la desactivaron sigue afuera,
  // porque eso lo dice su membresía.
  await client.query("UPDATE app_user SET active = TRUE WHERE id = $1 AND NOT active", [existente.id]);
  return { id: existente.id, nueva: false };
}

export async function crearEspacio(entrada: {
  slug: string;
  name: string;
  titular: { email: string; displayName: string; roleKey: string };
  /** Quien lo crea. Entra sólo si `rolDeQuienCrea` lo dice, y el titular lo ve en Usuarios. */
  creador: string;
  rolDeQuienCrea: string | null;
}) {
  return transaccionSistema(async (client) => {
    const [espacio] = await transactionSql<{ id: string }>(
      client,
      "INSERT INTO app_space (slug, name) VALUES ($1, $2) RETURNING id",
      [entrada.slug, entrada.name],
    );
    await client.query("SELECT set_config('app.space', $1, true)", [espacio.id]);
    const titular = await personaPorCorreo(client, entrada.titular);
    const sumar = (persona: string, rol: string, owner: boolean) => transactionSql(
      client,
      "INSERT INTO app_membership (space_id, user_id, role_key, owner) VALUES ($1, $2, $3, $4)",
      [espacio.id, persona, rol, owner],
    );
    await sumar(titular.id, entrada.titular.roleKey, true);
    const entraQuienCrea = entrada.rolDeQuienCrea && titular.id !== entrada.creador;
    if (entraQuienCrea) await sumar(entrada.creador, entrada.rolDeQuienCrea!, false);
    await recordAuditEvent(client, {
      actorId: entrada.creador,
      entityKey: "app_space",
      recordId: espacio.id,
      action: "user_create",
      changes: { espacio: entrada.name, titular: entrada.titular.email, quien_lo_creo_entra_con: entraQuienCrea ? entrada.rolDeQuienCrea : null },
    });
    return { id: espacio.id, titular };
  });
}

export async function slugDelEspacio(id: string) {
  const [fila] = await sqlSistema<{ slug: string }>("SELECT slug FROM app_space WHERE id = $1", [id]);
  return fila?.slug ?? null;
}

export async function espacioTieneTitular(id: string) {
  const [fila] = await sqlSistema<{ si: boolean }>("SELECT EXISTS (SELECT 1 FROM app_membership WHERE space_id = $1 AND owner) AS si", [id]);
  return fila.si;
}
