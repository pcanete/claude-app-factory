import { Pool, types, type PoolClient, type QueryResultRow } from "pg";
import { databaseConfig } from "@/lib/connection";
import { espacioFijado, idDeEspacio } from "@/platform/spaces/context";

// Una columna `date` guarda una fecha civil: no tiene hora ni zona horaria.
// El parser por defecto de pg la convierte a Date usando la zona del proceso,
// así que el mismo valor cae en un día distinto según dónde corra el servidor
// (en Vercel corre en UTC). La devolvemos como texto YYYY-MM-DD para que una
// fecha sin hora no dependa del entorno.
types.setTypeParser(types.builtins.DATE, (value) => value);

const globalForDb = globalThis as unknown as { appPool?: Pool };

function createPool() {
  const configuredMax = Number(process.env.DATABASE_POOL_MAX);
  const max = Number.isInteger(configuredMax) && configuredMax > 0
    ? configuredMax
    : process.env.VERCEL
      ? 3
      : 10;
  return new Pool({ ...databaseConfig(), max });
}

export function getPool() {
  globalForDb.appPool ??= createPool();
  return globalForDb.appPool;
}

/**
 * El espacio de esta operación: el que fijó `enEspacio`, o el de la sesión. Se importa al usarlo
 * porque la sesión también consulta la base. Fuera de un pedido web no hay sesión y falla.
 */
export async function espacioActual() {
  const fijado = espacioFijado();
  if (fijado) return fijado;
  const { espacioDeLaSesion } = await import("@/lib/auth");
  const espacio = await espacioDeLaSesion();
  if (!espacio) throw new Error("La consulta llegó sin espacio.");
  return idDeEspacio(espacio);
}

async function transaccion<T>(apertura: string, callback: (client: PoolClient) => Promise<T>) {
  const client = await getPool().connect();
  let rota: Error | undefined;
  try {
    await client.query(apertura);
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    // Si no se pudo deshacer, la conexión no vuelve al grupo: podría seguir con el rol puesto.
    await client.query("ROLLBACK").catch((fallo: Error) => { rota = fallo; });
    throw error;
  } finally {
    client.release(rota);
  }
}

/**
 * Todo lo de un espacio. La base aplica sus políticas porque la transacción cambia de rol: una
 * consulta que se olvide de filtrar igual ve sólo lo suyo (`database/platform/250_espacios.sql`).
 */
export async function withTransaction<T>(callback: (client: PoolClient) => Promise<T>) {
  const espacio = await espacioActual();
  return transaccion(`BEGIN; SET LOCAL ROLE app_space_member; SET LOCAL app.space = '${espacio}'`, callback);
}

export async function sql<T extends QueryResultRow = QueryResultRow>(text: string, values: unknown[] = []) {
  return withTransaction((client) => transactionSql<T>(client, text, values));
}

export async function transactionSql<T extends QueryResultRow = QueryResultRow>(
  client: PoolClient,
  text: string,
  values: unknown[] = [],
) {
  const result = await client.query<T>(text, values);
  return result.rows;
}

/**
 * Sin espacio: ve toda la instalación. Sólo para averiguar quién entra y a dónde, y para
 * administrar personas y espacios. `scripts/test-espacios-codigo.mjs` tiene la lista de archivos
 * que pueden usarlo; sumar uno es una decisión, no un descuido.
 */
export async function sqlSistema<T extends QueryResultRow = QueryResultRow>(text: string, values: unknown[] = []) {
  const result = await getPool().query<T>(text, values);
  return result.rows;
}

/** Con `espacio`, lo que se inserta queda en él y `app_current_space()` lo devuelve. No filtra. */
export async function transaccionSistema<T>(callback: (client: PoolClient) => Promise<T>, espacio?: string) {
  return transaccion(espacio ? `BEGIN; SET LOCAL app.space = '${idDeEspacio(espacio)}'` : "BEGIN", callback);
}
