import "server-only";
import type { PoolClient } from "pg";
import { sql, transactionSql } from "@/lib/db";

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

const COLUMNAS = "id, link_id, proceso_id, numero, titulo, solicitante, datos, estado, iteracion_id, propuesta, entrega, tomado_por, entregado_at, created_at, updated_at";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------------------
// Enlaces
// ---------------------------------------------------------------------------------------

export async function enlaceVigente(procesoId: string) {
  const [fila] = await sql<{ id: string; created_at: Date }>("SELECT id, created_at FROM app_order_link WHERE proceso_id = $1 AND revoked_at IS NULL", [procesoId]);
  return fila ?? null;
}

/**
 * El proceso de un enlace que sigue vigente, o null. Quien entra con un enlace no tiene
 * identidad, así que no pasa por el repositorio: lo autoriza el enlace mismo, y por eso la
 * consulta sale de él y trae sólo lo que hace falta para abrir la página.
 */
export async function procesoDelEnlace(id: string) {
  const [fila] = await sql<{ id: string; estado: string; definicion: unknown }>(
    "SELECT p.id, p.estado, p.definicion FROM app_order_link l JOIN proceso p ON p.id = l.proceso_id WHERE l.id = $1 AND l.revoked_at IS NULL",
    [id],
  );
  return fila ?? null;
}

/** Crea el enlace del proceso, o devuelve el que ya tiene. */
export async function insertarEnlace(client: PoolClient, procesoId: string, persona: string) {
  await transactionSql(client, "INSERT INTO app_order_link (proceso_id, created_by) VALUES ($1, $2) ON CONFLICT (proceso_id) WHERE revoked_at IS NULL DO NOTHING", [procesoId, persona]);
  const [fila] = await transactionSql<{ id: string }>(client, "SELECT id FROM app_order_link WHERE proceso_id = $1 AND revoked_at IS NULL", [procesoId]);
  return fila.id;
}

export async function anularEnlaces(client: PoolClient, procesoId: string) {
  return (await transactionSql(client, "UPDATE app_order_link SET revoked_at = now() WHERE proceso_id = $1 AND revoked_at IS NULL RETURNING id", [procesoId])).length;
}

/** Saca los enlaces de un proceso que se borra, con sus pedidos y mensajes. */
export async function soltarPedidosDelProceso(client: PoolClient, procesoId: string) {
  // Una aplicación que todavía no aplicó la migración no tiene nada que soltar.
  const [existe] = await transactionSql<{ existe: boolean }>(client, "SELECT to_regclass('app_order_link') IS NOT NULL AS existe");
  if (existe?.existe) await transactionSql(client, "DELETE FROM app_order_link WHERE proceso_id = $1", [procesoId]);
}

// ---------------------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------------------

/** Cuántos pedidos admite un enlace por día. Un enlace que se filtró no puede llenar la aplicación. */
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
}): Promise<{ numero: number } | { rechazo: "enlace" | "limite" }> {
  // El bloqueo del enlace ordena los pedidos simultáneos: numeran de a uno y cuentan bien.
  const [enlace] = await transactionSql<{ proceso_id: string }>(client, "SELECT proceso_id FROM app_order_link WHERE id = $1 AND revoked_at IS NULL FOR UPDATE", [entrada.enlace]);
  if (!enlace) return { rechazo: "enlace" };
  const [repetido] = await transactionSql<{ numero: number }>(client, "SELECT numero FROM app_order WHERE link_id = $1 AND envio = $2", [entrada.enlace, entrada.envio]);
  if (repetido) return { numero: repetido.numero };
  const [{ hoy, ultimo }] = await transactionSql<{ hoy: number; ultimo: number }>(
    client,
    `SELECT (count(*) FILTER (WHERE created_at > now() - interval '1 day'))::int AS hoy, coalesce(max(numero), 0)::int AS ultimo
       FROM app_order WHERE proceso_id = $1`,
    [enlace.proceso_id],
  );
  if (hoy >= PEDIDOS_POR_DIA) return { rechazo: "limite" };
  await transactionSql(
    client,
    `INSERT INTO app_order (link_id, proceso_id, numero, envio, titulo, solicitante, datos) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [entrada.enlace, enlace.proceso_id, ultimo + 1, entrada.envio, entrada.titulo, entrada.solicitante, JSON.stringify(entrada.datos)],
  );
  return { numero: ultimo + 1 };
}

export async function pedidosDeProcesos(procesos: string[], limite = 200) {
  if (!procesos.length) return [];
  return sql<Pedido>(`SELECT ${COLUMNAS} FROM app_order WHERE proceso_id = ANY($1::uuid[]) ORDER BY created_at DESC LIMIT $2`, [procesos, limite]);
}

export async function pedidoPorNumero(procesoId: string, numero: number) {
  const [fila] = await sql<Pedido>(`SELECT ${COLUMNAS} FROM app_order WHERE proceso_id = $1 AND numero = $2`, [procesoId, numero]);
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
  await transactionSql(client, "INSERT INTO app_order_message (order_id, de, texto, autor) VALUES ($1, $2, $3, $4)", [pedido, de, texto, autor]);
}

export async function mensajesDelClienteHoy(client: PoolClient, pedido: string) {
  const [fila] = await transactionSql<{ total: number }>(
    client,
    "SELECT count(*)::int AS total FROM app_order_message WHERE order_id = $1 AND de = 'cliente' AND created_at > now() - interval '1 day'",
    [pedido],
  );
  return fila.total;
}
