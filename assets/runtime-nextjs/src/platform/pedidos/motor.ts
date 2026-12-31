import "server-only";
import type { PoolClient } from "pg";
import { recordAuditEvent } from "@/lib/audit";
import { withTransaction } from "@/lib/db";
import { getRecord, listRecords } from "@/lib/repository";
import { applicationUrl } from "@/platform/auth/config";
import type { AgentPrincipal } from "@/platform/mcp/store";
import { familiaDe, nombreDeFamilia, validarDefinicion } from "@/platform/processes/definition";
import { autoria, cargarFamilia, exigirAlcance, exigirQueAdministre, exigirQueEntregue, identidad, motorDisponible, nombresDePersonas, type Identidad } from "@/platform/processes/engine";
import { almacenConfigurado, claveDeEnlaces, direccionDeDescarga } from "@/platform/storage/almacen";
import { archivosDelRegistro } from "@/platform/storage/archivos";
import { firmarEnlace } from "@/platform/pedidos/enlace";
import {
  adjuntosDelPedido,
  cambiarDireccion,
  cambiarEstado,
  cuentaPorProceso,
  destinosDelProceso,
  guardarEntrega,
  guardarPropuesta,
  insertarDestino,
  insertarMensaje,
  mensajesDelPedido,
  pedidoPorId,
  pedidosDeProcesos,
  renombrarDestino,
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

/** Los clientes que tienen (o tuvieron) un enlace a este proceso, sólo para quien administra. */
export async function clientesDelProceso(agent: AgentPrincipal, proceso: string) {
  if (!pedidosDisponibles() || !identidad(agent).administra) return [];
  return (await destinosDelProceso(proceso)).map(({ enlace, ...cliente }) => ({ ...cliente, url: enlace ? direccion(enlace) : null }));
}

function nombreDeCliente(nombre: string) {
  const limpio = nombre.replace(/\s+/g, " ").trim();
  if (!limpio) throw new Error("Falta el nombre del cliente.");
  if (limpio.length > 120) throw new Error("El nombre es demasiado largo: hasta 120 caracteres.");
  return limpio;
}

/** Quien administra cambia algo de los enlaces de un proceso, con su auditoría. */
async function sobreEnlaces(agent: AgentPrincipal, familia: string, accion: string, detalle: Record<string, unknown>, cambio: (client: PoolClient, proceso: string, quien: Identidad) => Promise<void>, recibe = false) {
  exigirPedidos();
  exigirAlcance(agent, "records:write");
  const { quien, actual, definicion } = await cargarFamilia(agent, familia);
  exigirQueAdministre(quien);
  if (recibe && actual.estado === "retirado") throw new Error("Está retirado: reactivalo antes de darle un enlace al cliente.");
  if (recibe && !definicion.pide) throw new Error("Primero decí qué le pide al cliente: editá el proceso y completá esa parte.");
  const proceso = String(actual.id);
  await withTransaction(async (client) => {
    await cambio(client, proceso, quien);
    await auditar({ agent, quien, client }, proceso, accion, detalle);
  });
}

const DESTINO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_ES = "Ese cliente no es de este proceso.";
const YA_ESTA = "Ya hay un cliente con ese nombre en este proceso.";
function exigirDestino(destino: string) {
  if (!DESTINO.test(destino)) throw new Error(NO_ES);
}

export async function crearEnlace(agent: AgentPrincipal, familia: string, cliente: string) {
  const nombre = nombreDeCliente(cliente);
  await sobreEnlaces(agent, familia, "crear_enlace", { cliente: nombre }, async (client, proceso, quien) => {
    if (!(await insertarDestino(client, proceso, nombre, quien.persona))) throw new Error(YA_ESTA);
  }, true);
  return { mensaje: `El enlace de ${nombre} está listo. Quien lo tenga puede pedir y ver los pedidos de ${nombre}, sin usuario: mandáselo sólo a ellos.` };
}

/** Otra dirección para el mismo cliente: la anterior deja de abrir y sus pedidos siguen. */
export async function renovarEnlace(agent: AgentPrincipal, familia: string, destino: string) {
  exigirDestino(destino);
  await sobreEnlaces(agent, familia, "renovar_enlace", { destino }, async (client, proceso, quien) => {
    if (!(await cambiarDireccion(client, proceso, destino, quien.persona, true))) throw new Error(NO_ES);
  }, true);
  return { mensaje: "Tiene una dirección nueva y ve los mismos pedidos. La anterior dejó de funcionar: mandale la nueva." };
}

export async function anularEnlace(agent: AgentPrincipal, familia: string, destino: string) {
  exigirDestino(destino);
  await sobreEnlaces(agent, familia, "anular_enlace", { destino }, async (client, proceso, quien) => {
    if (!(await cambiarDireccion(client, proceso, destino, quien.persona, false))) throw new Error("Ese cliente no tiene un enlace vigente.");
  });
  return { mensaje: "El enlace dejó de funcionar. Los pedidos siguen acá; si le das otro, el cliente los vuelve a ver." };
}

export async function nombrarCliente(agent: AgentPrincipal, familia: string, destino: string, cliente: string) {
  exigirDestino(destino);
  const nombre = nombreDeCliente(cliente);
  await sobreEnlaces(agent, familia, "nombrar_cliente", { destino, cliente: nombre }, async (client, proceso) => {
    const hecho = await renombrarDestino(client, proceso, destino, nombre);
    if (!hecho) throw new Error(hecho === null ? NO_ES : YA_ESTA);
  });
  return { mensaje: "Nombre guardado." };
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
    cliente: p.cliente,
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
  const [mensajes, mandados, archivos, anteriores] = await Promise.all([
    mensajesDelPedido(pedido.id, true),
    adjuntosDelPedido(pedido.id),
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
    cliente: pedido.cliente,
    titulo: pedido.titulo,
    solicitante: pedido.solicitante,
    estado: pedido.estado,
    lo_tiene: pedido.tomado_por ? nombres.get(pedido.tomado_por) ?? null : null,
    pedido_el: pedido.created_at,
    entregado_el: pedido.entregado_at,
    datos: Object.entries(pedido.datos).map(([clave, valor]) => ({ clave, pregunta: preguntas.get(clave) ?? clave, valor })),
    mensajes: mensajes.map((m) => ({ de: m.de, quien: m.de === "cliente" ? pedido.solicitante : (m.autor && nombres.get(m.autor)) || "Equipo", texto: m.texto, fecha: m.created_at, archivos: mandados.filter((a) => a.message_id === m.id).map((a) => a.id) })),
    archivos_del_cliente: mandados.map((a) => ({ ...visible(a), pregunta: a.message_id ? null : preguntas.get(a.campo) ?? a.campo })),
    iteracion: pedido.iteracion_id,
    propuesta: pedido.propuesta,
    entrega: pedido.entrega,
    // Todo lo guardado en la iteración: quien revisa elige qué sale, incluso algo que no se propuso.
    archivos: archivos.map(visible),
    entregados: anteriores.filter((a) => pedido.entrega!.archivos.includes(a.id)).map(visible),
  };
}

/** La dirección para bajar lo que mandó el cliente en un pedido que está a la vista de quien pide. */
export async function bajarDelCliente(agent: AgentPrincipal, id: string, segundos: number) {
  exigirPedidos();
  exigirAlcance(agent, "records:read");
  const { pedido } = await pedidoALaVista(id, identidad(agent));
  return new Map((await adjuntosDelPedido(pedido.id)).map((a) => [a.id, direccionDeDescarga(a.object_key, { nombre: a.original_name, tipo: a.content_type }, segundos)]));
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
// Decidir: sólo desde el panel, y sólo quien administra o tiene permiso para entregar
// ---------------------------------------------------------------------------------------

function mensajeValido(texto: string, que: string) {
  const limpio = texto.trim();
  if (!limpio) throw new Error(`Falta escribir ${que}.`);
  if (limpio.length > 4000) throw new Error("El mensaje es demasiado largo: hasta 4000 caracteres.");
  return limpio;
}

function decidir<T>(agent: AgentPrincipal, id: string, accion: string, desde: readonly EstadoDePedido[], cambio: (e: Escritura, pedido: Pedido) => Promise<T>) {
  return sobrePedido(agent, id, accion, desde, (escritura, pedido) => {
    exigirQueEntregue(escritura.quien);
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
