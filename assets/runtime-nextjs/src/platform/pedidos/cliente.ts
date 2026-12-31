import "server-only";
import { randomUUID } from "node:crypto";
import { withTransaction } from "@/lib/db";
import { idsDeArchivos, respuestasDelPedido, validarDefinicion, type Pide } from "@/platform/processes/definition";
import { motorDisponible } from "@/platform/processes/engine";
import { almacenConfigurado, claveDeEnlaces, consultarObjeto, direccionDeDescarga, direccionDeSubida } from "@/platform/storage/almacen";
import { archivosDelRegistro, borrarDelAlmacen } from "@/platform/storage/archivos";
import { adjuntoValido, ADJUNTOS_POR_ENVIO } from "@/platform/pedidos/adjuntos";
import { opcionesDelCampo } from "@/platform/pedidos/catalogo";
import { verificarEnlace } from "@/platform/pedidos/enlace";
import { enEspacio } from "@/platform/spaces/context";
import { espacioDelRegistro } from "@/platform/spaces/store";
import {
  adjuntosDelEnvio,
  adjuntosDelPedido,
  cambiarEstado,
  insertarMensaje,
  insertarPedido,
  MENSAJES_POR_DIA,
  mensajesDelClienteHoy,
  mensajesDelPedido,
  pedidoPorId,
  pedidoPorNumero,
  pedidosDelDestino,
  procesoDelEnlace,
  reservarAdjunto,
  unirAdjuntos,
  type ArchivoDelCliente,
  type Pedido,
} from "@/platform/pedidos/store";

/**
 * Lo único que puede hacer alguien que entra con el enlace, sin usuario.
 *
 * Todo sale de una `Puerta`, que se abre con el token y fija un proceso y un cliente
 * (`destino`): ve sus pedidos y no los de otro cliente del mismo proceso. No hay ninguna
 * función que reciba el id de un registro. Lo que devuelve está elegido campo por campo; ni
 * el método, ni la receta, ni las notas internas, ni de quién más hay procesos pasan por acá.
 */
export type Puerta = { espacio: string; enlace: string; destino: string; proceso: string; pide: Pide };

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
  return { espacio, enlace, destino: proceso.destino, proceso: proceso.id, pide: validacion.definicion.pide };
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
  return (await pedidosDelDestino(puerta.destino, 60)).map(resumen);
}

/** Los archivos de una entrega que siguen guardados, en el orden de su nombre. */
async function archivosEntregados(pedido: Pedido) {
  if (!pedido.entrega) return [];
  const elegidos = new Set(pedido.entrega.archivos);
  return (await archivosDelRegistro("iteracion", pedido.entrega.iteracion)).filter((a) => elegidos.has(a.id));
}

export async function pedidoDeLaPuerta(puerta: Puerta, numero: number) {
  const pedido = await pedidoPorNumero(puerta.destino, numero);
  if (!pedido) return null;
  const [mensajes, archivos, mandados] = await Promise.all([mensajesDelPedido(pedido.id, false), archivosEntregados(pedido), adjuntosDelPedido(pedido.id)]);
  return {
    ...resumen(pedido),
    // Con la pregunta con que se lo pidió; un dato que el proceso ya no pide no se muestra.
    datos: puerta.pide.campos.filter((c) => pedido.datos[c.clave]).map((c) => ({ pregunta: c.pregunta, valor: pedido.datos[c.clave], enlace: c.tipo === "enlace" })),
    mensajes: mensajes.map((m) => ({ mio: m.de === "cliente", texto: m.texto, fecha: m.created_at, archivos: mandados.filter((a) => a.message_id === m.id).map((a) => a.original_name) })),
    entrega: pedido.entrega
      ? { texto: pedido.entrega.texto, archivos: archivos.map((a) => ({ id: a.id, nombre: a.original_name, imagen: a.content_type.startsWith("image/"), video: a.content_type.startsWith("video/"), tamano: a.size_bytes })) }
      : null,
  };
}

/** La dirección de un archivo entregado en un pedido de esta puerta, por cinco minutos. Cualquier otro: null. */
export async function archivoDeLaPuerta(puerta: Puerta, numero: number, id: string) {
  const pedido = await pedidoPorNumero(puerta.destino, numero);
  const archivo = pedido ? (await archivosEntregados(pedido)).find((a) => a.id === id) : null;
  return archivo ? direccionDeDescarga(archivo.object_key, { nombre: archivo.original_name, tipo: archivo.content_type }, 300).url : null;
}

/** Lo que el cliente ve de un archivo que está mandando. */
const visible = (a: ArchivoDelCliente) => ({ id: a.id, nombre: a.original_name });

/** El campo de los archivos que acompañan un mensaje: no es un dato que pida el proceso. */
export const CAMPO_DEL_MENSAJE = "_mensaje";

const envioValido = (valor: unknown) => (typeof valor === "string" && UUID.test(valor) ? valor.toLowerCase() : null);

/**
 * Prepara la subida de un archivo: el navegador lo manda directo al almacén con la dirección
 * que vuelve, que sólo acepta esos bytes. Todavía no es de ningún pedido.
 */
export async function prepararAdjunto(puerta: Puerta, entrada: Record<string, unknown>) {
  const envio = envioValido(entrada.envio);
  const campo = typeof entrada.campo === "string" ? entrada.campo : "";
  if (!envio) return { error: "La página quedó vieja. Volvé a cargarla." };
  if (campo !== CAMPO_DEL_MENSAJE && !puerta.pide.campos.some((c) => c.clave === campo && c.tipo === "archivos")) return { error: "Acá no se pueden mandar archivos." };
  const adjunto = adjuntoValido(entrada);
  if ("error" in adjunto) return adjunto;
  const id = randomUUID();
  const clave = `pedido/${puerta.enlace}/${id}/${adjunto.nombre}`;
  const { rechazo, soltados } = await withTransaction((client) => reservarAdjunto(client, { id, enlace: puerta.enlace, destino: puerta.destino, envio, campo, clave, adjunto }));
  await borrarDelAlmacen(soltados);
  if (rechazo) return { error: { enlace: "Este enlace ya no recibe archivos.", envio: `Son demasiados archivos: hasta ${ADJUNTOS_POR_ENVIO} por vez.`, dia: "Hoy ya mandaste muchos archivos. Probá mañana o escribinos." }[rechazo] };
  const { url, cabeceras } = direccionDeSubida(clave, { md5Base64: Buffer.from(adjunto.md5, "hex").toString("base64"), tipo: adjunto.tipo });
  return { id, url, cabeceras };
}

/** Los archivos de un formulario que volvió con un error, para que no haya que subirlos otra vez. */
export async function adjuntosDelFormulario(puerta: Puerta, valores: Record<string, unknown>) {
  const envio = envioValido(valores._envio);
  const reservados = envio ? await adjuntosDelEnvio(puerta.enlace, envio) : [];
  const campos = [CAMPO_DEL_MENSAJE, ...puerta.pide.campos.filter((c) => c.tipo === "archivos").map((c) => c.clave)];
  return {
    envio,
    archivos: Object.fromEntries(campos.map((campo) => {
      const { ids } = idsDeArchivos(valores[campo]);
      return [campo, reservados.filter((a) => a.campo === campo && ids.includes(a.id)).map(visible)];
    })),
  };
}

/** Los archivos elegidos, si son de ese formulario y ese campo y ya llegaron enteros. Si no, null. */
async function adjuntosQueLlegaron(puerta: Puerta, envio: string, campo: string, ids: string[]) {
  const propios = new Map((await adjuntosDelEnvio(puerta.enlace, envio)).filter((a) => a.campo === campo).map((a) => [a.id, a]));
  const elegidos = ids.map((id) => propios.get(id));
  if (elegidos.some((a) => !a)) return null;
  const llegaron = await Promise.all((elegidos as ArchivoDelCliente[]).map(async (a) => {
    const objeto = await consultarObjeto(a.object_key);
    return Boolean(objeto && (objeto.alterada || (objeto.tamano === a.size_bytes && objeto.etag === a.md5)));
  }));
  return llegaron.every(Boolean) ? (elegidos as ArchivoDelCliente[]) : null;
}

const NO_LLEGO = "Alguno de los archivos no terminó de subir. Sacalo y subilo de nuevo.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function hacerPedido(puerta: Puerta, valores: Record<string, unknown>): Promise<{ numero: number } | { errores: Record<string, string> }> {
  const { datos, archivos, errores } = respuestasDelPedido(puerta.pide, valores);
  const solicitante = typeof valores._nombre === "string" ? valores._nombre.replace(/\s+/g, " ").trim() : "";
  if (!solicitante || solicitante.length > 120) errores._nombre = "Decinos quién lo pide.";
  const envio = envioValido(valores._envio);
  if (!envio) errores._general = "La página quedó vieja. Volvé a cargarla y mandá el pedido de nuevo.";
  if (Object.keys(errores).length) return { errores };

  const ids = Object.values(archivos).flat();
  if (ids.length > ADJUNTOS_POR_ENVIO) return { errores: { _general: `Son demasiados archivos: hasta ${ADJUNTOS_POR_ENVIO} por pedido.` } };
  for (const [campo, elegidos] of Object.entries(archivos)) {
    const llegaron = await adjuntosQueLlegaron(puerta, envio!, campo, elegidos);
    if (llegaron) datos[campo] = llegaron.map((a) => a.original_name).join(", ");
    else errores[campo] = NO_LLEGO;
  }
  if (Object.keys(errores).length) return { errores };

  // El título es el nombre de lo que eligió; si lo pegó a mano, lo que escribió.
  const primero = puerta.pide.campos.find((c) => c.tipo !== "archivos" && datos[c.clave]);
  const elegido = primero ? (await opcionesDelCampo(primero)).find((o) => o.valor === datos[primero.clave])?.titulo : undefined;
  const titulo = (elegido ?? (primero ? datos[primero.clave].replace(/^https:\/\//, "") : puerta.pide.titulo)).replace(/\s+/g, " ").slice(0, 200);
  const resultado = await withTransaction(async (client) => {
    const creado = await insertarPedido(client, { enlace: puerta.enlace, envio: envio!, titulo, solicitante, datos });
    if ("nuevo" in creado && creado.nuevo && ids.length) await unirAdjuntos(client, { ids, enlace: puerta.enlace, envio: envio!, pedido: creado.nuevo, mensaje: null });
    return creado;
  });
  if ("numero" in resultado) return { numero: resultado.numero };
  return { errores: { _general: resultado.rechazo === "limite" ? "Hoy ya entraron muchos pedidos. Probá mañana o escribinos." : "Este enlace ya no recibe pedidos." } };
}

/**
 * El cliente escribe en su pedido. Si el equipo le había preguntado algo, o si ya estaba
 * entregado y pide un cambio, el pedido vuelve a quedar para tomar.
 */
export async function escribirEnPedido(puerta: Puerta, numero: number, texto: unknown, adjuntos: { envio?: unknown; ids?: unknown } = {}): Promise<{ ok: boolean; error?: string }> {
  const escrito = typeof texto === "string" ? texto.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim() : "";
  const envio = envioValido(adjuntos.envio);
  const { ids, error } = idsDeArchivos(adjuntos.ids);
  if (error || (ids.length && !envio)) return { ok: false, error: error ?? "La página quedó vieja. Volvé a cargarla." };
  if (!escrito && !ids.length) return { ok: false, error: "El mensaje está vacío." };
  const limpio = escrito || (ids.length === 1 ? "Te mando un archivo." : `Te mando ${ids.length} archivos.`);
  if (limpio.length > 3000) return { ok: false, error: "El mensaje es demasiado largo: hasta 3000 caracteres." };
  const encontrado = await pedidoPorNumero(puerta.destino, numero);
  if (!encontrado) return { ok: false, error: "Ese pedido no existe." };
  const llegaron = ids.length ? await adjuntosQueLlegaron(puerta, envio!, CAMPO_DEL_MENSAJE, ids) : [];
  if (!llegaron) return { ok: false, error: NO_LLEGO };
  // El formulario de un mensaje con archivos se mandó dos veces: ya está.
  if (llegaron.some((a) => a.order_id)) return { ok: true };
  return withTransaction(async (client) => {
    const pedido = await pedidoPorId(encontrado.id, client);
    if (!pedido || pedido.estado === "cancelado") return { ok: false, error: "Este pedido está cerrado." };
    if (await mensajesDelClienteHoy(client, pedido.id) >= MENSAJES_POR_DIA) return { ok: false, error: "Hoy ya mandaste muchos mensajes en este pedido. Probá mañana." };
    const mensaje = await insertarMensaje(client, pedido.id, "cliente", limpio, null);
    if (ids.length) await unirAdjuntos(client, { ids, enlace: puerta.enlace, envio: envio!, pedido: pedido.id, mensaje });
    if (pedido.estado === "esperando_cliente" || pedido.estado === "entregado") await cambiarEstado(client, pedido.id, "recibido");
    return { ok: true };
  });
}
