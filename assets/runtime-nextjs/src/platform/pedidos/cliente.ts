import "server-only";
import { withTransaction } from "@/lib/db";
import { respuestasDelPedido, validarDefinicion, type Pide } from "@/platform/processes/definition";
import { motorDisponible } from "@/platform/processes/engine";
import { almacenConfigurado, claveDeEnlaces, direccionDeDescarga } from "@/platform/storage/almacen";
import { archivosDelRegistro } from "@/platform/storage/archivos";
import { opcionesDelCampo } from "@/platform/pedidos/catalogo";
import { verificarEnlace } from "@/platform/pedidos/enlace";
import { enEspacio } from "@/platform/spaces/context";
import { espacioDelRegistro } from "@/platform/spaces/store";
import {
  cambiarEstado,
  insertarMensaje,
  insertarPedido,
  MENSAJES_POR_DIA,
  mensajesDelClienteHoy,
  mensajesDelPedido,
  pedidoPorId,
  pedidoPorNumero,
  pedidosDeProcesos,
  procesoDelEnlace,
  type Pedido,
} from "@/platform/pedidos/store";

/**
 * Lo único que puede hacer alguien que entra con el enlace, sin usuario.
 *
 * Todo sale de una `Puerta`, que se abre con el token y fija un proceso: no hay ninguna
 * función que reciba el id de un registro. Lo que devuelve está elegido campo por campo; ni
 * el método, ni la receta, ni las notas internas, ni de quién más hay procesos pasan por acá.
 */
export type Puerta = { espacio: string; enlace: string; proceso: string; pide: Pide };

/** Abre la puerta, o null. No dice por qué no: el enlace no existe, se anuló o el proceso se retiró. */
export async function abrirPuerta(token: string): Promise<Puerta | null> {
  if (!motorDisponible() || !almacenConfigurado()) return null;
  const enlace = verificarEnlace(claveDeEnlaces(), token);
  if (!enlace) return null;
  // Quien abre no tiene sesión: el espacio sale del enlace. Lo demás corre adentro, y la ruta
  // también usa la puerta con `enEspacio`.
  const espacio = await espacioDelRegistro("app_order_link", enlace);
  if (!espacio) return null;
  const proceso = await enEspacio(espacio, () => procesoDelEnlace(enlace));
  if (!proceso || proceso.estado === "retirado") return null;
  const validacion = validarDefinicion(proceso.definicion);
  if (!validacion.ok || !validacion.definicion.pide) return null;
  return { espacio, enlace, proceso: proceso.id, pide: validacion.definicion.pide };
}

/** Los estados como los entiende el cliente: que algo esté en revisión es asunto del equipo. */
export type EstadoParaElCliente = "recibido" | "falta" | "preparando" | "listo" | "cancelado";
const ESTADOS: Record<Pedido["estado"], EstadoParaElCliente> = {
  recibido: "recibido",
  esperando_cliente: "falta",
  en_curso: "preparando",
  en_revision: "preparando",
  entregado: "listo",
  cancelado: "cancelado",
};

const resumen = (p: Pedido) => ({ numero: p.numero, titulo: p.titulo, solicitante: p.solicitante, estado: ESTADOS[p.estado], fecha: p.created_at });

export async function pedidosDeLaPuerta(puerta: Puerta) {
  return (await pedidosDeProcesos([puerta.proceso], 60)).map(resumen);
}

/** Los archivos de una entrega que siguen guardados, en el orden de su nombre. */
async function archivosEntregados(pedido: Pedido) {
  if (!pedido.entrega) return [];
  const elegidos = new Set(pedido.entrega.archivos);
  return (await archivosDelRegistro("iteracion", pedido.entrega.iteracion)).filter((a) => elegidos.has(a.id));
}

export async function pedidoDeLaPuerta(puerta: Puerta, numero: number) {
  const pedido = await pedidoPorNumero(puerta.proceso, numero);
  if (!pedido) return null;
  const [mensajes, archivos] = await Promise.all([mensajesDelPedido(pedido.id, false), archivosEntregados(pedido)]);
  return {
    ...resumen(pedido),
    // Con la pregunta con que se lo pidió; un dato que el proceso ya no pide no se muestra.
    datos: puerta.pide.campos.filter((c) => pedido.datos[c.clave]).map((c) => ({ pregunta: c.pregunta, valor: pedido.datos[c.clave], enlace: c.tipo === "enlace" })),
    mensajes: mensajes.map((m) => ({ mio: m.de === "cliente", texto: m.texto, fecha: m.created_at })),
    entrega: pedido.entrega
      ? { texto: pedido.entrega.texto, archivos: archivos.map((a) => ({ id: a.id, nombre: a.original_name, imagen: a.content_type.startsWith("image/"), video: a.content_type.startsWith("video/"), tamano: a.size_bytes })) }
      : null,
  };
}

/** La dirección de un archivo entregado en un pedido de esta puerta, por cinco minutos. Cualquier otro: null. */
export async function archivoDeLaPuerta(puerta: Puerta, numero: number, id: string) {
  const pedido = await pedidoPorNumero(puerta.proceso, numero);
  const archivo = pedido ? (await archivosEntregados(pedido)).find((a) => a.id === id) : null;
  return archivo ? direccionDeDescarga(archivo.object_key, { nombre: archivo.original_name, tipo: archivo.content_type }, 300).url : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function hacerPedido(puerta: Puerta, valores: Record<string, unknown>): Promise<{ numero: number } | { errores: Record<string, string> }> {
  const { datos, errores } = respuestasDelPedido(puerta.pide, valores);
  const solicitante = typeof valores._nombre === "string" ? valores._nombre.replace(/\s+/g, " ").trim() : "";
  if (!solicitante || solicitante.length > 120) errores._nombre = "Decinos quién lo pide.";
  const envio = typeof valores._envio === "string" && UUID.test(valores._envio) ? valores._envio : null;
  if (!envio) errores._general = "La página quedó vieja. Volvé a cargarla y mandá el pedido de nuevo.";
  if (Object.keys(errores).length) return { errores };

  // El título es el nombre de lo que eligió; si lo pegó a mano, lo que escribió.
  const primero = puerta.pide.campos.find((c) => datos[c.clave]);
  const elegido = primero ? (await opcionesDelCampo(primero)).find((o) => o.valor === datos[primero.clave])?.titulo : undefined;
  const titulo = (elegido ?? (primero ? datos[primero.clave].replace(/^https:\/\//, "") : puerta.pide.titulo)).replace(/\s+/g, " ").slice(0, 200);
  const resultado = await withTransaction((client) => insertarPedido(client, { enlace: puerta.enlace, envio: envio!, titulo, solicitante, datos }));
  if ("numero" in resultado) return resultado;
  return { errores: { _general: resultado.rechazo === "limite" ? "Hoy ya entraron muchos pedidos. Probá mañana o escribinos." : "Este enlace ya no recibe pedidos." } };
}

/**
 * El cliente escribe en su pedido. Si el equipo le había preguntado algo, o si ya estaba
 * entregado y pide un cambio, el pedido vuelve a quedar para tomar.
 */
export async function escribirEnPedido(puerta: Puerta, numero: number, texto: unknown): Promise<{ ok: boolean; error?: string }> {
  const limpio = typeof texto === "string" ? texto.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim() : "";
  if (!limpio) return { ok: false, error: "El mensaje está vacío." };
  if (limpio.length > 3000) return { ok: false, error: "El mensaje es demasiado largo: hasta 3000 caracteres." };
  const encontrado = await pedidoPorNumero(puerta.proceso, numero);
  if (!encontrado) return { ok: false, error: "Ese pedido no existe." };
  return withTransaction(async (client) => {
    const pedido = await pedidoPorId(encontrado.id, client);
    if (!pedido || pedido.estado === "cancelado") return { ok: false, error: "Este pedido está cerrado." };
    if (await mensajesDelClienteHoy(client, pedido.id) >= MENSAJES_POR_DIA) return { ok: false, error: "Hoy ya mandaste muchos mensajes en este pedido. Probá mañana." };
    await insertarMensaje(client, pedido.id, "cliente", limpio, null);
    if (pedido.estado === "esperando_cliente" || pedido.estado === "entregado") await cambiarEstado(client, pedido.id, "recibido");
    return { ok: true };
  });
}
