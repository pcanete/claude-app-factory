import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * La llave de la puerta del cliente: `/pedido/<token>`.
 *
 * El token es el id del enlace más una firma hecha con una clave del servidor. No se guarda
 * en ningún lado: quien administra lo vuelve a ver cuando quiera, porque se recalcula, y
 * quien lea la base no puede armarlo. Anular un enlace es marcar su fila; el token deja de
 * servir en el acto aunque la firma siga siendo buena.
 *
 * Sin dependencias de la aplicación: `scripts/test-pedidos.mjs` prueba este archivo.
 */
function firma(clave: string, id: string) {
  return createHmac("sha256", clave).update(`pedido:${id}`).digest("base64url");
}

export function firmarEnlace(clave: string, id: string) {
  const uuid = id.toLowerCase();
  return `${Buffer.from(uuid.replace(/-/g, ""), "hex").toString("base64url")}${firma(clave, uuid)}`;
}

/** El id del enlace si la firma es buena; si no, null. Que siga vigente lo dice la base. */
export function verificarEnlace(clave: string, token: string): string | null {
  if (!/^[A-Za-z0-9_-]{65}$/.test(token)) return null;
  const hex = Buffer.from(token.slice(0, 22), "base64url").toString("hex");
  if (hex.length !== 32) return null;
  const id = hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  const esperada = Buffer.from(firmarEnlace(clave, id));
  const dada = Buffer.from(token);
  return esperada.length === dada.length && timingSafeEqual(esperada, dada) ? id : null;
}
