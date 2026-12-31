import "server-only";
import type { PoolClient } from "pg";
import { recordAuditEvent } from "@/lib/audit";
import { withTransaction } from "@/lib/db";
import { getRecord, listRecords } from "@/lib/repository";
import { applicationUrl } from "@/platform/auth/config";
import type { AgentPrincipal } from "@/platform/mcp/store";
import { familiaDe, nombreDeFamilia, validarDefinicion } from "@/platform/processes/definition";
import { autoria, cargarFamilia, exigirAlcance, exigirQueAdministre, identidad, motorDisponible, nombresDePersonas, type Identidad } from "@/platform/processes/engine";
import { almacenConfigurado, claveDeEnlaces } from "@/platform/storage/almacen";
import { archivosDelRegistro } from "@/platform/storage/archivos";
import { firmarEnlace } from "@/platform/pedidos/enlace";
import {
  anularEnlaces,
  cambiarEstado,
  cuentaPorProceso,
  enlaceVigente,
  guardarEntrega,
  guardarPropuesta,
  insertarEnlace,
  insertarMensaje,
  mensajesDelPedido,
  pedidoPorId,
  pedidosDeProcesos,
  type EstadoDePedido,
  type Pedido,
} from "@/platform/pedidos/store";

/**
 * Los pedidos, del lado del equipo.
 *
 * La regla que no se negocia: el cliente sólo recibe lo que una persona mandó desde el panel.
 * Una IA puede ver los pedidos, tomarlos y presentar lo que hizo (`tools.ts`); preguntarle
 * algo al cliente, entregar y cancelar están sólo acá abajo, en funciones que llama el panel.
 *
 * Un pedido se ve si se ve su proceso: no tiene permisos propios.
 */
export function pedidosDisponibles() {
  return motorDisponible() && almacenConfigurado();
}

function exigirPedidos() {
  if (!pedidosDisponibles()) throw new Error("Los pedidos necesitan procesos y el almacén propio de la aplicación.");
}

type Escritura = { agent: AgentPrincipal; quien: Identidad; client: PoolClient };

async function auditar(escritura: Escritura, proceso: string, accion: string, detalle: Record<string, unknown> = {}) {
  await recordAuditEvent(escritura.client, { ...autoria(escritura), entityKey: "proceso", recordId: proceso, action: "update", changes: { source: "pedidos", accion, ...detalle } });
}

// ---------------------------------------------------------------------------------------
// El enlace del cliente
// ---------------------------------------------------------------------------------------

const direccion = (id: string) => `${applicationUrl()}/pedido/${firmarEnlace(claveDeEnlaces(), id)}`;

/** La dirección vigente para el cliente, sólo para quien administra. */
export async function enlaceDelProceso(agent: AgentPrincipal, proceso: string) {
  if (!pedidosDisponibles() || !identidad(agent).administra) return null;
  const enlace = await enlaceVigente(proceso);
  return enlace ? { url: direccion(enlace.id), desde: enlace.created_at } : null;
}

export async function crearEnlace(agent: AgentPrincipal, familia: string) {
  exigirPedidos();
  exigirAlcance(agent, "records:write");
  const { quien, actual, definicion } = await cargarFamilia(agent, familia);
  exigirQueAdministre(quien);
  if (actual.estado === "retirado") throw new Error("Está retirado: reactivalo antes de darle un enlace al cliente.");
  if (!definicion.pide) throw new Error("Primero decí qué le pide al cliente: editá el proceso y completá esa parte.");
  const proceso = String(actual.id);
  await withTransaction(async (client) => {
    await insertarEnlace(client, proceso, quien.persona);
    await auditar({ agent, quien, client }, proceso, "crear_enlace");
  });
  return { mensaje: "El enlace está listo. Quien lo tenga puede pedir y ver los pedidos de este proceso, sin usuario: mandáselo sólo al cliente." };
}

export async function anularEnlace(agent: AgentPrincipal, familia: string) {
  exigirPedidos();
  exigirAlcance(agent, "records:write");
  const { quien, actual } = await cargarFamilia(agent, familia);
  exigirQueAdministre(quien);
  const proceso = String(actual.id);
  await withTransaction(async (client) => {
    if (!(await anularEnlaces(client, proceso))) throw new Error("Este proceso no tiene un enlace vigente.");
    await auditar({ agent, quien, client }, proceso, "anular_enlace");
  });
  return { mensaje: "El enlace dejó de funcionar. Los pedidos siguen acá; si creás otro, el cliente los vuelve a ver." };
}

// ---------------------------------------------------------------------------------------
// Ver
// ---------------------------------------------------------------------------------------

const ABIERTOS: readonly EstadoDePedido[] = ["recibido", "esperando_cliente", "en_curso", "en_revision"];

async function procesosALaVista(quien: Identidad) {
  const procesos = await listRecords("proceso", { limit: 500, access: quien.access });
  return new Map(procesos.map((p) => [String(p.id), { nombre: nombreDeFamilia(p.nombre), familia: familiaDe(p), registro: p }]));
}

export async function listarPedidos(agent: AgentPrincipal, opciones: { proceso?: string; cerrados?: boolean } = {}) {
  exigirPedidos();
  exigirAlcance(agent, "records:read");
  const quien = identidad(agent);
  const procesos = await procesosALaVista(quien);
  const ids = opciones.proceso ? (await cargarFamilia(agent, opciones.proceso)).procesos.map((p) => String(p.id)) : [...procesos.keys()];
  const pedidos = (await pedidosDeProcesos(ids)).filter((p) => opciones.cerrados || ABIERTOS.includes(p.estado));
  const nombres = await nombresDePersonas(pedidos.map((p) => p.tomado_por));
  return pedidos.map((p) => ({
    pedido: p.id,
    numero: p.numero,
    proceso: procesos.get(p.proceso_id)?.nombre ?? "",
    titulo: p.titulo,
    solicitante: p.solicitante,
    estado: p.estado,
    lo_tiene: p.tomado_por ? nombres.get(p.tomado_por) ?? null : null,
    pedido_el: p.created_at,
    ultimo_cambio: p.updated_at,
  }));
}

/** Un pedido, si su proceso está al alcance de quien mira. */
async function pedidoALaVista(id: string, quien: Identidad, client?: PoolClient) {
  const noEsta = new Error("Ese pedido no existe o no está a tu alcance.");
  const pedido = await pedidoPorId(id, client);
  if (!pedido) throw noEsta;
  const proceso = await getRecord("proceso", pedido.proceso_id, client, false, quien.access);
  if (!proceso) throw noEsta;
  return { pedido, proceso };
}

export async function leerPedido(agent: AgentPrincipal, id: string) {
  exigirPedidos();
  exigirAlcance(agent, "records:read");
  const quien = identidad(agent);
  const { pedido, proceso } = await pedidoALaVista(id, quien);
  // Lo entregado puede ser de una iteración anterior a la que se está revisando.
  const [mensajes, archivos, anteriores] = await Promise.all([
    mensajesDelPedido(pedido.id, true),
    pedido.iteracion_id ? archivosDelRegistro("iteracion", pedido.iteracion_id) : [],
    pedido.entrega ? archivosDelRegistro("iteracion", pedido.entrega.iteracion) : [],
  ]);
  const visible = (a: { id: string; original_name: string; content_type: string; size_bytes: number }) => ({ id: a.id, nombre: a.original_name, tipo: a.content_type, tamano: a.size_bytes });
  const nombres = await nombresDePersonas([pedido.tomado_por, ...mensajes.map((m) => m.autor)]);
  const validacion = validarDefinicion(proceso.definicion);
  const preguntas = new Map((validacion.ok ? validacion.definicion.pide?.campos ?? [] : []).map((c) => [c.clave, c.pregunta]));
  return {
    pedido: pedido.id,
    numero: pedido.numero,
    proceso: nombreDeFamilia(proceso.nombre),
    familia: familiaDe(proceso),
    titulo: pedido.titulo,
    solicitante: pedido.solicitante,
    estado: pedido.estado,
    lo_tiene: pedido.tomado_por ? nombres.get(pedido.tomado_por) ?? null : null,
    pedido_el: pedido.created_at,
    entregado_el: pedido.entregado_at,
    datos: Object.entries(pedido.datos).map(([clave, valor]) => ({ clave, pregunta: preguntas.get(clave) ?? clave, valor })),
    mensajes: mensajes.map((m) => ({ de: m.de, quien: m.de === "cliente" ? pedido.solicitante : (m.autor && nombres.get(m.autor)) || "Equipo", texto: m.texto, fecha: m.created_at })),
    iteracion: pedido.iteracion_id,
    propuesta: pedido.propuesta,
    entrega: pedido.entrega,
    // Todo lo guardado en la iteración: quien revisa elige qué sale, incluso algo que no se propuso.
    archivos: archivos.map(visible),
    entregados: anteriores.filter((a) => pedido.entrega!.archivos.includes(a.id)).map(visible),
  };
}

/**
 * Qué espera algo del equipo, por proceso. Sólo cuenta: lo que escribió el cliente no entra
 * en avisos ni en instrucciones de una IA.
 */
export async function pedidosPorAtender(agent: AgentPrincipal) {
  if (!pedidosDisponibles()) return [];
  const procesos = await procesosALaVista(identidad(agent));
  return (await cuentaPorProceso([...procesos.keys()])).map((c) => ({ proceso: procesos.get(c.proceso_id)!.nombre, recibidos: c.recibidos, en_revision: c.en_revision }));
}

// ---------------------------------------------------------------------------------------
// Hacer: lo que puede una persona o su IA
// ---------------------------------------------------------------------------------------

const NOMBRE_DE_ESTADO: Record<EstadoDePedido, string> = {
  recibido: "sin tomar",
  esperando_cliente: "esperando al cliente",
  en_curso: "en preparación",
  en_revision: "para revisar",
  entregado: "entregado",
  cancelado: "cancelado",
};

/** Bloquea el pedido, comprueba el estado y ejecuta el cambio con su auditoría. */
async function sobrePedido<T>(agent: AgentPrincipal, id: string, accion: string, desde: readonly EstadoDePedido[], cambio: (e: Escritura, pedido: Pedido) => Promise<T>) {
  exigirPedidos();
  exigirAlcance(agent, "records:write");
  const quien = identidad(agent);
  return withTransaction(async (client) => {
    const { pedido } = await pedidoALaVista(id, quien, client);
    if (!desde.includes(pedido.estado)) throw new Error(`El pedido n.º ${pedido.numero} está ${NOMBRE_DE_ESTADO[pedido.estado]}: no se puede ${accion}.`);
    const escritura = { agent, quien, client };
    const resultado = await cambio(escritura, pedido);
    await auditar(escritura, pedido.proceso_id, accion, { pedido: pedido.id, numero: pedido.numero, estado_anterior: pedido.estado });
    return resultado;
  });
}

export async function tomarPedido(agent: AgentPrincipal, id: string) {
  await sobrePedido(agent, id, "tomar", ["recibido"], ({ client, quien }, pedido) => cambiarEstado(client, pedido.id, "en_curso", quien.persona));
  return leerPedido(agent, id);
}

/** Los archivos elegidos, si todos están guardados en esa iteración. */
async function archivosDeIteracion(iteracion: string, elegidos: string[]) {
  const guardados = new Set((await archivosDelRegistro("iteracion", iteracion)).map((a) => a.id));
  const unicos = [...new Set(elegidos)];
  if (!unicos.length) throw new Error("Elegí al menos un archivo para el cliente.");
  if (unicos.some((a) => !guardados.has(a))) throw new Error("Alguno de esos archivos no está guardado en la iteración del pedido.");
  return unicos;
}

function textoDeEntrega(texto: string) {
  const limpio = texto.trim();
  if (limpio.length > 8000) throw new Error("El texto para el cliente es demasiado largo: hasta 8000 caracteres.");
  return limpio;
}

/** Deja lo hecho listo para que una persona lo revise. El cliente todavía no ve nada. */
export async function presentarPedido(agent: AgentPrincipal, id: string, entrada: { iteracion: string; archivos: string[]; texto: string }) {
  const archivos = await archivosDeIteracion(entrada.iteracion, entrada.archivos);
  await sobrePedido(agent, id, "presentar", ["en_curso", "en_revision"], async ({ client, quien }, pedido) => {
    const iteracion = await getRecord("iteracion", entrada.iteracion, client, false, quien.access);
    if (!iteracion || iteracion.proceso_id !== pedido.proceso_id) throw new Error("Esa iteración no es del proceso de este pedido.");
    await guardarPropuesta(client, pedido.id, { iteracion: entrada.iteracion, archivos, texto: textoDeEntrega(entrada.texto) });
  });
  return { pedido: id, estado: "en_revision", revisar_en: `${applicationUrl()}/pedidos/${id}`, mensaje: "Quedó para revisar. El cliente no lo ve hasta que una persona lo entregue desde el panel." };
}

// ---------------------------------------------------------------------------------------
// Decidir: sólo desde el panel, y sólo quien administra
// ---------------------------------------------------------------------------------------

function mensajeValido(texto: string, que: string) {
  const limpio = texto.trim();
  if (!limpio) throw new Error(`Falta escribir ${que}.`);
  if (limpio.length > 4000) throw new Error("El mensaje es demasiado largo: hasta 4000 caracteres.");
  return limpio;
}

function decidir<T>(agent: AgentPrincipal, id: string, accion: string, desde: readonly EstadoDePedido[], cambio: (e: Escritura, pedido: Pedido) => Promise<T>) {
  return sobrePedido(agent, id, accion, desde, (escritura, pedido) => {
    exigirQueAdministre(escritura.quien);
    return cambio(escritura, pedido);
  });
}

export async function entregarPedido(agent: AgentPrincipal, id: string, entrada: { archivos: string[]; texto: string }) {
  await decidir(agent, id, "entregar", ["en_revision"], async ({ client, quien }, pedido) => {
    const iteracion = pedido.iteracion_id!;
    const archivos = await archivosDeIteracion(iteracion, entrada.archivos);
    await guardarEntrega(client, pedido.id, { iteracion, archivos, texto: textoDeEntrega(entrada.texto) }, quien.persona);
  });
  return { mensaje: "Entregado: el cliente ya lo ve en su enlace." };
}

/** Vuelve a quien lo está haciendo, con qué cambiar. El cliente no se entera. */
export async function rehacerPedido(agent: AgentPrincipal, id: string, texto: string) {
  const nota = mensajeValido(texto, "qué hay que cambiar");
  await decidir(agent, id, "devolver", ["en_revision"], async ({ client, quien }, pedido) => {
    await insertarMensaje(client, pedido.id, "interno", nota, quien.persona);
    await cambiarEstado(client, pedido.id, "en_curso");
  });
  return { mensaje: "Volvió a preparación, con tu nota." };
}

export async function preguntarAlCliente(agent: AgentPrincipal, id: string, texto: string) {
  const pregunta = mensajeValido(texto, "la pregunta");
  await decidir(agent, id, "preguntarle al cliente", ["recibido", "en_curso", "en_revision", "esperando_cliente"], async ({ client, quien }, pedido) => {
    await insertarMensaje(client, pedido.id, "equipo", pregunta, quien.persona);
    await cambiarEstado(client, pedido.id, "esperando_cliente");
  });
  return { mensaje: "La pregunta ya está en la página del cliente. Avisale: la aplicación no manda correos." };
}

export async function cancelarPedido(agent: AgentPrincipal, id: string, texto: string) {
  const motivo = mensajeValido(texto, "el motivo, que lo lee el cliente");
  await decidir(agent, id, "cancelar", ABIERTOS, async ({ client, quien }, pedido) => {
    await insertarMensaje(client, pedido.id, "equipo", motivo, quien.persona);
    await cambiarEstado(client, pedido.id, "cancelado");
  });
  return { mensaje: "Pedido cancelado, con el motivo a la vista del cliente." };
}
