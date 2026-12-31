import { randomBytes, randomUUID } from "node:crypto";
import { runtimeSpec } from "@/lib/spec";
import { variablesDeTema } from "@/lib/theme";
import { opcionesDelCampo } from "@/platform/pedidos/catalogo";
import {
  abrirPuerta,
  adjuntosDelFormulario,
  archivoDeLaPuerta,
  CAMPO_DEL_MENSAJE,
  escribirEnPedido,
  hacerPedido,
  pedidoDeLaPuerta,
  pedidosDeLaPuerta,
  prepararAdjunto,
  type Puerta,
} from "@/platform/pedidos/cliente";
import { enEspacio } from "@/platform/spaces/context";
import { origenDelAlmacen } from "@/platform/storage/almacen";
import { paginaCerrada, paginaDelPedido, paginaDePedidos } from "@/platform/pedidos/pagina";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * La puerta del cliente: `/pedido/<token>`, sus pedidos y lo entregado. Sin sesión: la
 * autorización es el token (`platform/pedidos/enlace.ts`) y todo lo que se puede hacer está
 * en `platform/pedidos/cliente.ts`. No pasa por el middleware de Clerk (`src/proxy.ts`).
 *
 *   GET  /pedido/<token>                        el formulario y la lista
 *   POST /pedido/<token>                        un pedido nuevo
 *   POST /pedido/<token>/archivos               la dirección para subir un archivo
 *   GET  /pedido/<token>/<n>                    un pedido
 *   POST /pedido/<token>/<n>                    un mensaje del cliente
 *   GET  /pedido/<token>/<n>/archivo/<id>       un archivo entregado
 */
type Contexto = { params: Promise<{ token: string; resto?: string[] }> };

const MAXIMO_BYTES = 64 * 1024;

function marco(titulo: string) {
  const tema = variablesDeTema(runtimeSpec.app.theme);
  return { titulo, nonce: randomBytes(16).toString("base64"), tema: { primary: tema["--primary"], onPrimary: tema["--on-primary"] }, idioma: runtimeSpec.app.locale };
}

function pagina(html: string, nonce: string, status = 200) {
  // En desarrollo el almacén puede ser local, sin https.
  const imagenes = process.env.NODE_ENV === "production" ? "'self' https:" : "'self' https: http:";
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": `default-src 'none'; img-src ${imagenes}; media-src ${imagenes}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self' ${origenDelAlmacen() ?? ""}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      // La dirección es la llave: que no viaje a los sitios que se abren desde acá.
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

function cerrada() {
  const m = marco("Enlace");
  return pagina(paginaCerrada(m), m.nonce, 404);
}

const irA = (ruta: string) => new Response(null, { status: 303, headers: { Location: ruta, "Cache-Control": "no-store" } });
const numeroDe = (valor: string | undefined) => (valor && /^[1-9]\d{0,8}$/.test(valor) ? Number(valor) : null);

async function lista(puerta: Puerta, base: string, intento?: { valores: Record<string, string>; errores: Record<string, string> }) {
  const [pedidos, formulario, opciones] = await Promise.all([
    pedidosDeLaPuerta(puerta),
    adjuntosDelFormulario(puerta, intento?.valores ?? {}),
    Promise.all(puerta.pide.campos.map(async (c) => [c.clave, await opcionesDelCampo(c)] as const)),
  ]);
  const m = marco(puerta.pide.titulo);
  return pagina(paginaDePedidos(m, { base, pide: puerta.pide, pedidos, opciones: Object.fromEntries(opciones), envio: formulario.envio ?? randomUUID(), subidos: formulario.archivos, ...intento }), m.nonce, intento ? 422 : 200);
}

async function detalle(puerta: Puerta, base: string, numero: number, intento?: { error: string; escrito: string; valores: Record<string, string> }) {
  const [pedido, formulario] = await Promise.all([pedidoDeLaPuerta(puerta, numero), adjuntosDelFormulario(puerta, intento?.valores ?? {})]);
  if (!pedido) return cerrada();
  const m = marco(puerta.pide.titulo);
  return pagina(paginaDelPedido(m, { base, pedido, envio: formulario.envio ?? randomUUID(), subidos: formulario.archivos[CAMPO_DEL_MENSAJE], error: intento?.error, escrito: intento?.escrito }), m.nonce, intento ? 422 : 200);
}

export async function GET(_request: Request, { params }: Contexto) {
  const { token, resto = [] } = await params;
  const puerta = await abrirPuerta(token);
  if (!puerta) return cerrada();
  return enEspacio(puerta.espacio, () => ver(puerta, token, resto));
}

async function ver(puerta: Puerta, token: string, resto: string[]) {
  const base = `/pedido/${token}`;
  if (!resto.length) return lista(puerta, base);
  const numero = numeroDe(resto[0]);
  if (!numero) return cerrada();
  if (resto.length === 1) return detalle(puerta, base, numero);
  if (resto.length === 3 && resto[1] === "archivo") {
    const url = await archivoDeLaPuerta(puerta, numero, resto[2]);
    if (url) return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
  }
  return cerrada();
}

/** El formulario, sin leer más de lo que un pedido puede pesar aunque la cabecera mienta. */
async function formulario(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded") || !request.body) return null;
  const partes: Uint8Array[] = [];
  let total = 0;
  for await (const parte of request.body as unknown as AsyncIterable<Uint8Array>) {
    total += parte.byteLength;
    if (total > MAXIMO_BYTES) return null;
    partes.push(parte);
  }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(partes).toString("utf8")));
}

export async function POST(request: Request, { params }: Contexto) {
  const { token, resto = [] } = await params;
  const puerta = await abrirPuerta(token);
  if (!puerta) return cerrada();
  return enEspacio(puerta.espacio, () => recibir(request, puerta, token, resto));
}

async function recibir(request: Request, puerta: Puerta, token: string, resto: string[]) {
  const base = `/pedido/${token}`;
  const datos = await formulario(request);
  if (!datos) return new Response("El pedido es demasiado grande o no se entiende.", { status: 413 });
  if (!resto.length) {
    // Lo pegado a mano vale si no eligió nada de la lista.
    const valores = { ...datos };
    for (const campo of puerta.pide.campos) valores[campo.clave] = datos[campo.clave] || datos[`${campo.clave}__otro`] || "";
    const resultado = await hacerPedido(puerta, valores);
    return "numero" in resultado ? irA(`${base}/${resultado.numero}`) : lista(puerta, base, { valores, errores: resultado.errores });
  }
  if (resto.length === 1 && resto[0] === "archivos") return Response.json(await prepararAdjunto(puerta, datos), { headers: { "Cache-Control": "no-store" } });
  const numero = numeroDe(resto[0]);
  if (!numero || resto.length !== 1) return cerrada();
  const resultado = await escribirEnPedido(puerta, numero, datos.mensaje, { envio: datos._envio, ids: datos[CAMPO_DEL_MENSAJE] });
  return resultado.ok ? irA(`${base}/${numero}`) : detalle(puerta, base, numero, { error: resultado.error ?? "No se pudo enviar.", escrito: String(datos.mensaje ?? "").slice(0, 3000), valores: datos });
}
