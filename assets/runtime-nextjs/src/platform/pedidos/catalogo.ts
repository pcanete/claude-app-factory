import type { CampoDePedido } from "@/platform/processes/definition";

/**
 * Las opciones de un campo que se eligen de la web del cliente: sus productos, sus notas.
 *
 * Se lee de la API pública de WordPress (`/wp-json/wp/v2/<tipo>`), en la dirección que
 * declara el proceso. Nunca se pide una dirección escrita por el cliente: el servidor no
 * sale a buscar lo que alguien de afuera le diga.
 *
 * Es una comodidad, no un requisito: si la web no responde, el campo queda como un enlace
 * para pegar.
 */
export type Opcion = { valor: string; titulo: string; imagen: string | null };

const VIGENCIA_MS = 5 * 60 * 1000;
const MAXIMO_BYTES = 4 * 1024 * 1024;
const memoria = new Map<string, { hasta: number; opciones: Opcion[] }>();

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—" };

/** El título de WordPress viene como HTML: se devuelve como texto plano. */
export function textoPlano(html: string) {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,6}));/gi, (todo, decimal, hexa, nombre) => {
      if (nombre) return ENTIDADES[nombre.toLowerCase()] ?? todo;
      const codigo = decimal ? Number(decimal) : parseInt(hexa, 16);
      return codigo > 0 && codigo <= 0x10ffff ? String.fromCodePoint(codigo) : "";
    })
    .replace(/\s+/g, " ")
    .replace(/^[\s–—-]+|[\s–—-]+$/g, "")
    .trim();
}

/** Si una dirección cae dentro de otra: mismo origen y ruta que empieza igual. */
export function dentroDe(direccion: string, base: string) {
  try {
    const url = new URL(direccion);
    const raiz = new URL(base);
    return url.protocol === "https:" && !url.username && !url.password
      && url.host === raiz.host && url.pathname.startsWith(raiz.pathname);
  } catch {
    return false;
  }
}

/** Las opciones de una respuesta de WordPress. Lo que no se entiende se saltea. */
export function opcionesDeWordPress(respuesta: unknown, empiezaCon?: string): Opcion[] {
  if (!Array.isArray(respuesta)) return [];
  const opciones: Opcion[] = [];
  for (const item of respuesta as Array<Record<string, any>>) {
    const valor = typeof item?.link === "string" ? item.link : "";
    const titulo = typeof item?.title?.rendered === "string" ? textoPlano(item.title.rendered).slice(0, 160) : "";
    if (!titulo || !/^https:\/\//.test(valor) || (empiezaCon && !dentroDe(valor, empiezaCon))) continue;
    const foto = item?._embedded?.["wp:featuredmedia"]?.[0];
    const tamanos = foto?.media_details?.sizes ?? {};
    const imagen = tamanos.medium?.source_url ?? tamanos.woocommerce_thumbnail?.source_url ?? foto?.source_url;
    opciones.push({ valor, titulo, imagen: typeof imagen === "string" && /^https:\/\//.test(imagen) ? imagen : null });
  }
  return opciones;
}

export async function opcionesDelCampo(campo: CampoDePedido): Promise<Opcion[]> {
  if (!campo.catalogo) return [];
  const guardado = memoria.get(campo.clave + campo.catalogo);
  if (guardado && guardado.hasta > Date.now()) return guardado.opciones;
  try {
    const url = new URL(campo.catalogo);
    if (url.protocol !== "https:") return [];
    url.searchParams.set("per_page", "100");
    url.searchParams.set("_embed", "wp:featuredmedia");
    url.searchParams.set("_fields", "link,title,_links,_embedded");
    const respuesta = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(6000), headers: { accept: "application/json" } });
    if (!respuesta.ok || Number(respuesta.headers.get("content-length") ?? 0) > MAXIMO_BYTES) throw new Error(`respondió ${respuesta.status}`);
    const texto = await respuesta.text();
    if (texto.length > MAXIMO_BYTES) throw new Error("la respuesta es demasiado grande");
    const opciones = opcionesDeWordPress(JSON.parse(texto), campo.empieza_con);
    memoria.set(campo.clave + campo.catalogo, { hasta: Date.now() + VIGENCIA_MS, opciones });
    return opciones;
  } catch (error) {
    console.error("No se pudo leer el catálogo de un campo de pedido", campo.clave, error);
    // Mejor lo último que se supo que nada.
    return guardado?.opciones ?? [];
  }
}
