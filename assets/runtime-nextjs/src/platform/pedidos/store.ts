import "server-only";
import type { PoolClient } from "pg";
import { sql, transactionSql } from "@/lib/db";
import { ADJUNTOS_POR_DIA, ADJUNTOS_POR_ENVIO, BYTES_POR_DIA, type Adjunto } from "@/platform/pedidos/adjuntos";

/**
 * Los pedidos en la base, sin reglas de quién puede qué: eso lo decide `motor.ts` para el
 * equipo y `cliente.ts` para quien entra con el enlace.
 */
export type EstadoDePedido = "recibido" | "esperando_cliente" | "en_curso" | "en_revision" | "entregado" | "cancelado";

/** Lo que se presenta para revisar y lo que se entrega: archivos de una iteración y un texto. */
export type Resultado = { iteracion: string; archivos: string[]; texto: string };

export type Pedido = {
  id: string;
  link_id: string;
  /** El nombre que el equipo le puso a quien tiene el enlace. Puede estar vacío. */
  cliente: string;
  proceso_id: string;
  numero: number;
  titulo: string;
  solicitante: string;
  datos: Record<string, string>;
  estado: EstadoDePedido;
  iteracion_id: string | null;
  propuesta: Resultado | null;
  entrega: Resultado | null;
  tomado_por: string | null;
  entregado_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

export type Mensaje = { id: string; de: "cliente" | "equipo" | "interno"; texto: string; autor: string | null; created_at: Date };

const COLUMNAS = "id, link_id, (SELECT l.nombre FROM app_order_link l WHERE l.id = link_id) AS cliente, proceso_id, numero, titulo, solicitante, datos, estado, iteracion_id, propuesta, entrega, tomado_por, entregado_at, created_at, updated_at";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------------------
// Enlaces
// ---------------------------------------------------------------------------------------

/** Un cliente del proceso: su nombre, desde cuándo y la dirección vigente, si tiene. */
export type Destino = { destino: string; nombre: string; enlace: string | null; desde: Date; pedidos: number };

export async function destinosDelProceso(procesoId: string) {
  return sql<Destino>(
    `SELECT l.destino, (array_agg(l.nombre ORDER BY l.created_at DESC))[1] AS nombre,
            (array_agg(l.id) FILTER (WHERE l.revoked_at IS NULL))[1] AS enlace, min(l.created_at) AS desde,
            (SELECT count(*)::int FROM app_order o JOIN app_order_link x ON x.id = o.link_id WHERE x.destino = l.destino) AS pedidos
       FROM app_order_link l WHERE l.proceso_id = $1 GROUP BY l.destino ORDER BY min(l.created_at), l.destino`,
    [procesoId],
  );
}

/**
 * El proceso de un enlace que sigue vigente, o null. Quien entra con un enlace no tiene
 * identidad, así que no pasa por el repositorio: lo autoriza el enlace mismo, y por eso la
 * consulta sale de él y trae sólo lo que hace falta para abrir la página.
 */
export async function procesoDelEnlace(id: string) {
  const [fila] = await sql<{ id: string; estado: string; definicion: unknown; destino: string }>(
    "SELECT p.id, p.estado, p.definicion, l.destino FROM app_order_link l JOIN proceso p ON p.id = l.proceso_id WHERE l.id = $1 AND l.revoked_at IS NULL",
    [id],
  );
  return fila ?? null;
}

/** Ordena lo que cambia los enlaces o numera los pedidos de un proceso: de a uno por vez. */
async function bloquearProceso(client: PoolClient, procesoId: string) {
  await transactionSql(client, "SELECT pg_advisory_xact_lock(hashtextextended('pedidos:' || $1, 0))", [procesoId]);
}

/** Un cliente nuevo con su enlace. False si ese nombre ya está en el proceso. */
export async function insertarDestino(client: PoolClient, procesoId: string, nombre: string, persona: string) {
  await bloquearProceso(client, procesoId);
  if (await nombreOcupado(client, procesoId, nombre)) return false;
  await transactionSql(client, "INSERT INTO app_order_link (proceso_id, nombre, created_by) VALUES ($1, $2, $3)", [procesoId, nombre, persona]);
  return true;
}

async function nombreOcupado(client: PoolClient, procesoId: string, nombre: string, salvo: string | null = null) {
  return (await transactionSql(
    client,
    "SELECT 1 FROM app_order_link WHERE proceso_id = $1 AND lower(nombre) = lower($2) AND ($3::uuid IS NULL OR destino <> $3) LIMIT 1",
    [procesoId, nombre, salvo],
  )).length > 0;
}

/** Le cambia el nombre a un cliente. Null si no es de ese proceso; false si el nombre ya está. */
export async function renombrarDestino(client: PoolClient, procesoId: string, destino: string, nombre: string) {
  await bloquearProceso(client, procesoId);
  if (await nombreOcupado(client, procesoId, nombre, destino)) return false;
  return (await transactionSql(client, "UPDATE app_order_link SET nombre = $3 WHERE proceso_id = $1 AND destino = $2 RETURNING id", [procesoId, destino, nombre])).length ? true : null;
}

/** Anula la dirección que tenga y, si se pide, le da otra: el cliente vuelve a ver sus pedidos. */
export async function cambiarDireccion(client: PoolClient, procesoId: string, destino: string, persona: string, nueva: boolean) {
  await bloquearProceso(client, procesoId);
  const [actual] = await transactionSql<{ nombre: string }>(client, "SELECT nombre FROM app_order_link WHERE proceso_id = $1 AND destino = $2 ORDER BY created_at DESC LIMIT 1", [procesoId, destino]);
  if (!actual) return false;
  const anulados = await transactionSql(client, "UPDATE app_order_link SET revoked_at = now() WHERE proceso_id = $1 AND destino = $2 AND revoked_at IS NULL RETURNING id", [procesoId, destino]);
  if (nueva) await transactionSql(client, "INSERT INTO app_order_link (proceso_id, destino, nombre, created_by) VALUES ($1, $2, $3, $4)", [procesoId, destino, actual.nombre, persona]);
  return nueva || anulados.length > 0;
}

/**
 * Saca los enlaces de un proceso que se borra, con sus pedidos y mensajes. Devuelve las claves
 * de lo que habían mandado los clientes, para borrarlo del almacén después de confirmar.
 */
export async function soltarPedidosDelProceso(client: PoolClient, procesoId: string): Promise<string[]> {
  // Una aplicación que todavía no aplicó la migración no tiene nada que soltar.
  const [existe] = await transactionSql<{ existe: boolean }>(client, "SELECT to_regclass('app_order_link') IS NOT NULL AS existe");
  if (!existe?.existe) return [];
  const archivos = await transactionSql<{ object_key: string }>(client, "DELETE FROM app_order_file f USING app_order_link l WHERE l.id = f.link_id AND l.proceso_id = $1 RETURNING f.object_key", [procesoId]);
  await transactionSql(client, "DELETE FROM app_order_link WHERE proceso_id = $1", [procesoId]);
  return archivos.map((a) => a.object_key);
}

// ---------------------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------------------

/** Cuántos pedidos admite cada cliente por día en un proceso. Un enlace que se filtró no puede llenar la aplicación. */
export const PEDIDOS_POR_DIA = 20;
/** Cuántos mensajes puede mandar el cliente por día en un pedido. */
export const MENSAJES_POR_DIA = 20;

/** Guarda un pedido nuevo. Repetir el envío del mismo formulario devuelve el que ya está. */
export async function insertarPedido(client: PoolClient, entrada: {
  enlace: string;
  envio: string;
  titulo: string;
  solicitante: string;
  datos: Record<string, string>;
}): Promise<{ numero: number; nuevo: string | null } | { rechazo: "enlace" | "limite" }> {
  const [enlace] = await transactionSql<{ proceso_id: string; destino: string }>(client, "SELECT proceso_id, destino FROM app_order_link WHERE id = $1 AND revoked_at IS NULL FOR UPDATE", [entrada.enlace]);
  if (!enlace) return { rechazo: "enlace" };
  // El número es del proceso y los clientes son varios: sin esto, dos a la vez se numerarían igual.
  await bloquearProceso(client, enlace.proceso_id);
  const [repetido] = await transactionSql<{ numero: number }>(client, "SELECT numero FROM app_order WHERE link_id = $1 AND envio = $2", [entrada.enlace, entrada.envio]);
  if (repetido) return { numero: repetido.numero, nuevo: null };
  const [{ hoy, ultimo }] = await transactionSql<{ hoy: number; ultimo: number }>(
    client,
    `SELECT (count(*) FILTER (WHERE o.created_at > now() - interval '1 day' AND l.destino = $2))::int AS hoy, coalesce(max(o.numero), 0)::int AS ultimo
       FROM app_order o JOIN app_order_link l ON l.id = o.link_id WHERE o.proceso_id = $1`,
    [enlace.proceso_id, enlace.destino],
  );
  if (hoy >= PEDIDOS_POR_DIA) return { rechazo: "limite" };
  const [creado] = await transactionSql<{ id: string }>(
    client,
    `INSERT INTO app_order (link_id, proceso_id, numero, envio, titulo, solicitante, datos) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb) RETURNING id`,
    [entrada.enlace, enlace.proceso_id, ultimo + 1, entrada.envio, entrada.titulo, entrada.solicitante, JSON.stringify(entrada.datos)],
  );
  return { numero: ultimo + 1, nuevo: creado.id };
}

export async function pedidosDeProcesos(procesos: string[], limite = 200) {
  if (!procesos.length) return [];
  return sql<Pedido>(`SELECT ${COLUMNAS} FROM app_order WHERE proceso_id = ANY($1::uuid[]) ORDER BY created_at DESC LIMIT $2`, [procesos, limite]);
}

/** Los de un cliente. Es el único filtro entre un cliente y otro del mismo proceso. */
const DEL_DESTINO = "link_id IN (SELECT id FROM app_order_link WHERE destino = $1)";

export async function pedidosDelDestino(destino: string, limite: number) {
  return sql<Pedido>(`SELECT ${COLUMNAS} FROM app_order WHERE ${DEL_DESTINO} ORDER BY created_at DESC LIMIT $2`, [destino, limite]);
}

export async function pedidoPorNumero(destino: string, numero: number) {
  const [fila] = await sql<Pedido>(`SELECT ${COLUMNAS} FROM app_order WHERE ${DEL_DESTINO} AND numero = $2`, [destino, numero]);
  return fila ?? null;
}

/** Con `client`, lo bloquea hasta que termine la transacción. */
export async function pedidoPorId(id: string, client?: PoolClient) {
  if (!UUID.test(id)) return null;
  const texto = `SELECT ${COLUMNAS} FROM app_order WHERE id = $1`;
  const [fila] = client ? await transactionSql<Pedido>(client, `${texto} FOR UPDATE`, [id]) : await sql<Pedido>(texto, [id]);
  return fila ?? null;
}

/** Cuántos pedidos esperan algo del equipo: tomarlos o revisarlos. */
export async function cuentaPorProceso(procesos: string[]) {
  if (!procesos.length) return [];
  return sql<{ proceso_id: string; recibidos: number; en_revision: number }>(
    `SELECT proceso_id, (count(*) FILTER (WHERE estado = 'recibido'))::int AS recibidos, (count(*) FILTER (WHERE estado = 'en_revision'))::int AS en_revision
       FROM app_order WHERE estado IN ('recibido', 'en_revision') AND proceso_id = ANY($1::uuid[]) GROUP BY proceso_id`,
    [procesos],
  );
}

export async function cambiarEstado(client: PoolClient, id: string, estado: EstadoDePedido, tomadoPor?: string) {
  await transactionSql(client, "UPDATE app_order SET estado = $2, tomado_por = coalesce($3, tomado_por), updated_at = now() WHERE id = $1", [id, estado, tomadoPor ?? null]);
}

export async function guardarPropuesta(client: PoolClient, id: string, propuesta: Resultado) {
  await transactionSql(
    client,
    "UPDATE app_order SET estado = 'en_revision', iteracion_id = $2, propuesta = $3::jsonb, updated_at = now() WHERE id = $1",
    [id, propuesta.iteracion, JSON.stringify(propuesta)],
  );
}

export async function guardarEntrega(client: PoolClient, id: string, entrega: Resultado, persona: string) {
  await transactionSql(
    client,
    "UPDATE app_order SET estado = 'entregado', entrega = $2::jsonb, entregado_por = $3, entregado_at = now(), updated_at = now() WHERE id = $1",
    [id, JSON.stringify(entrega), persona],
  );
}

// ---------------------------------------------------------------------------------------
// Mensajes
// ---------------------------------------------------------------------------------------

export async function mensajesDelPedido(id: string, conInternos: boolean) {
  return sql<Mensaje>(
    `SELECT id, de, texto, autor, created_at FROM app_order_message WHERE order_id = $1 ${conInternos ? "" : "AND de <> 'interno'"} ORDER BY created_at, id`,
    [id],
  );
}

export async function insertarMensaje(client: PoolClient, pedido: string, de: Mensaje["de"], texto: string, autor: string | null) {
  const [fila] = await transactionSql<{ id: string }>(client, "INSERT INTO app_order_message (order_id, de, texto, autor) VALUES ($1, $2, $3, $4) RETURNING id", [pedido, de, texto, autor]);
  return fila.id;
}

export async function mensajesDelClienteHoy(client: PoolClient, pedido: string) {
  const [fila] = await transactionSql<{ total: number }>(
    client,
    "SELECT count(*)::int AS total FROM app_order_message WHERE order_id = $1 AND de = 'cliente' AND created_at > now() - interval '1 day'",
    [pedido],
  );
  return fila.total;
}

// ---------------------------------------------------------------------------------------
// Archivos del cliente
// ---------------------------------------------------------------------------------------

export type ArchivoDelCliente = {
  id: string;
  order_id: string | null;
  message_id: string | null;
  campo: string;
  object_key: string;
  original_name: string;
  content_type: string;
  size_bytes: number;
  md5: string;
};

const DE_ARCHIVO = "id, order_id, message_id, campo, object_key, original_name, content_type, size_bytes::float8 AS size_bytes, md5";

/**
 * Reserva el lugar de un archivo, con los topes del formulario y del día. Bloquea el enlace:
 * varias reservas a la vez cuentan bien. De paso suelta lo que quedó de formularios que nunca
 * se mandaron; devuelve sus claves para borrarlas del almacén.
 */
export async function reservarAdjunto(client: PoolClient, entrada: {
  id: string; enlace: string; destino: string; envio: string; campo: string; clave: string; adjunto: Adjunto;
}): Promise<{ rechazo: "enlace" | "envio" | "dia" | null; soltados: string[] }> {
  const vigente = await transactionSql(client, "SELECT 1 FROM app_order_link WHERE id = $1 AND revoked_at IS NULL FOR UPDATE", [entrada.enlace]);
  if (!vigente.length) return { rechazo: "enlace", soltados: [] };
  const viejos = await transactionSql<{ object_key: string }>(
    client,
    `DELETE FROM app_order_file f USING app_order_link l
      WHERE l.id = f.link_id AND l.destino = $1 AND f.order_id IS NULL AND f.created_at < now() - interval '2 days' RETURNING f.object_key`,
    [entrada.destino],
  );
  const soltados = viejos.map((v) => v.object_key);
  const [cuenta] = await transactionSql<{ envio: number; dia: number; bytes: number }>(
    client,
    `SELECT (count(*) FILTER (WHERE f.envio = $2))::int AS envio, count(*)::int AS dia, coalesce(sum(f.size_bytes), 0)::float8 AS bytes
       FROM app_order_file f JOIN app_order_link l ON l.id = f.link_id WHERE l.destino = $1 AND f.created_at > now() - interval '1 day'`,
    [entrada.destino, entrada.envio],
  );
  // El doble del tope: sacar uno y poner otro deja reservado el primero.
  if (cuenta.envio >= 2 * ADJUNTOS_POR_ENVIO) return { rechazo: "envio", soltados };
  if (cuenta.dia >= ADJUNTOS_POR_DIA || cuenta.bytes + entrada.adjunto.tamano > BYTES_POR_DIA) return { rechazo: "dia", soltados };
  const { nombre, tipo, tamano, md5 } = entrada.adjunto;
  await transactionSql(
    client,
    `INSERT INTO app_order_file (id, link_id, envio, campo, object_key, original_name, content_type, size_bytes, md5) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [entrada.id, entrada.enlace, entrada.envio, entrada.campo, entrada.clave, nombre, tipo, tamano, md5],
  );
  return { rechazo: null, soltados };
}

/** Lo que se reservó desde ese formulario, y sólo desde ése. */
export async function adjuntosDelEnvio(enlace: string, envio: string) {
  return sql<ArchivoDelCliente>(`SELECT ${DE_ARCHIVO} FROM app_order_file WHERE link_id = $1 AND envio = $2`, [enlace, envio]);
}

/** Une los archivos a su pedido (y a su mensaje). Los que ya son de un pedido no se mueven. */
export async function unirAdjuntos(client: PoolClient, entrada: { ids: string[]; enlace: string; envio: string; pedido: string; mensaje: string | null }) {
  await transactionSql(
    client,
    "UPDATE app_order_file SET order_id = $4, message_id = $5 WHERE id = ANY($1::uuid[]) AND link_id = $2 AND envio = $3 AND order_id IS NULL",
    [entrada.ids, entrada.enlace, entrada.envio, entrada.pedido, entrada.mensaje],
  );
}

export async function adjuntosDelPedido(pedido: string) {
  return sql<ArchivoDelCliente>(`SELECT ${DE_ARCHIVO} FROM app_order_file WHERE order_id = $1 ORDER BY created_at, original_name, id`, [pedido]);
}
