/**
 * Qué archivo se le acepta a un cliente. Sin dependencias: `scripts/test-pedidos.mjs` prueba
 * este archivo.
 *
 * El tipo sale de la extensión y no de lo que dice el navegador: es el que queda firmado en la
 * subida y con el que después se baja, así que no lo puede elegir quien manda el archivo.
 */
const TIPOS: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", heic: "image/heic", heif: "image/heif",
  avif: "image/avif", tif: "image/tiff", tiff: "image/tiff", svg: "image/svg+xml", psd: "image/vnd.adobe.photoshop", ai: "application/postscript",
  mp4: "video/mp4", mov: "video/quicktime", m4v: "video/x-m4v", webm: "video/webm",
  mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", opus: "audio/ogg",
  pdf: "application/pdf", txt: "text/plain", csv: "text/csv", zip: "application/zip",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export const EXTENSIONES = Object.keys(TIPOS).map((extension) => `.${extension}`).join(",");

const MB = 1024 * 1024;
export const MAXIMO_POR_ADJUNTO = 200 * MB;
/** Por formulario, sumando todos sus campos. */
export const ADJUNTOS_POR_ENVIO = 20;
/** Por cliente y por día: un enlace que se filtró no puede llenar el almacén. */
export const ADJUNTOS_POR_DIA = 100;
export const BYTES_POR_DIA = 3 * 1024 * MB;

export type Adjunto = { nombre: string; tipo: string; tamano: number; md5: string };

/** Lo que el navegador dice que va a subir, listo para reservar, o por qué no. */
export function adjuntoValido(entrada: Record<string, unknown>): Adjunto | { error: string } {
  const crudo = typeof entrada.nombre === "string" ? entrada.nombre : "";
  const base = (crudo.split(/[\\/]/).at(-1) ?? "").normalize("NFC").replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  const extension = /\.([a-z0-9]{1,5})$/i.exec(base)?.[1].toLowerCase() ?? "";
  const tipo = Object.hasOwn(TIPOS, extension) ? TIPOS[extension] : null;
  if (!tipo) return { error: "Ese tipo de archivo no se puede mandar. Probá con fotos, videos, PDF, documentos o un .zip." };
  const nombre = `${base.slice(0, -(extension.length + 1)).slice(0, 120).trim() || "archivo"}.${extension}`;
  const tamano = Number(entrada.tamano);
  if (!Number.isSafeInteger(tamano) || tamano <= 0) return { error: "Ese archivo está vacío." };
  if (tamano > MAXIMO_POR_ADJUNTO) return { error: `Es demasiado pesado: hasta ${MAXIMO_POR_ADJUNTO / MB} MB por archivo.` };
  const md5 = typeof entrada.md5 === "string" ? entrada.md5.toLowerCase() : "";
  if (!/^[0-9a-f]{32}$/.test(md5)) return { error: "No se pudo leer el archivo. Probá de nuevo." };
  return { nombre, tipo, tamano, md5 };
}
