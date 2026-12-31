/**
 * La página del cliente, como HTML entero.
 *
 * No usa las pantallas de la aplicación a propósito: quien entra con un enlace no tiene que
 * recibir ni el menú, ni el nombre del sistema, ni una línea del código del panel. También
 * por eso no pasa por el inicio de sesión.
 *
 * Todo lo que se escribe pasa por `h`, que escapa por defecto: lo que mandó un cliente es
 * texto, nunca código. Sin dependencias: `scripts/test-pedidos.mjs` prueba este archivo.
 */
import type { Pide } from "@/platform/processes/definition";
import type { Opcion } from "@/platform/pedidos/catalogo";
import { EXTENSIONES } from "@/platform/pedidos/adjuntos";
import { SUBIDAS } from "@/platform/pedidos/guion";

class Crudo {
  readonly html: string;
  constructor(html: string) {
    this.html = html;
  }
}

type Parte = string | number | null | undefined | false | Crudo | Parte[];

export function escapar(valor: string) {
  return valor.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function aHtml(parte: Parte): string {
  if (parte === null || parte === undefined || parte === false) return "";
  if (parte instanceof Crudo) return parte.html;
  if (Array.isArray(parte)) return parte.map(aHtml).join("");
  return escapar(String(parte));
}

export function h(textos: TemplateStringsArray, ...partes: Parte[]) {
  return new Crudo(textos.reduce((html, texto, i) => html + texto + (i < partes.length ? aHtml(partes[i]) : ""), ""));
}

const ESTADOS = {
  recibido: { nombre: "Recibido", detalle: "Ya lo tenemos. En esta página vas a ver cómo avanza." },
  falta: { nombre: "Necesitamos un dato", detalle: "Te dejamos una pregunta más abajo. Con tu respuesta seguimos." },
  preparando: { nombre: "En preparación", detalle: "Lo estamos haciendo. Cuando esté listo aparece en esta misma página." },
  listo: { nombre: "Listo", detalle: "Ya lo podés descargar." },
  cancelado: { nombre: "Cerrado", detalle: "No lo vamos a hacer. Abajo está el motivo." },
} as const;

type Estado = keyof typeof ESTADOS;
type Resumen = { numero: number; titulo: string; solicitante: string; estado: Estado; fecha: Date };
type Marco = { titulo: string; nonce: string; tema: { primary: string; onPrimary: string }; idioma?: string };

const dia = (fecha: Date, idioma = "es-AR") => new Date(fecha).toLocaleDateString(idioma, { day: "numeric", month: "long", timeZone: "America/Argentina/Buenos_Aires" });

function hoja(tema: Marco["tema"]) {
  return `:root{--p:${tema.primary};--op:${tema.onPrimary};--t:#17191f;--s:#5d6372;--b:#dfe2e8;--f:#f5f6f8}
*{box-sizing:border-box}body{margin:0;background:var(--f);color:var(--t);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:760px;margin:0 auto;padding:32px 18px 72px}h1{font-size:clamp(26px,5vw,36px);line-height:1.15;margin:0 0 8px;letter-spacing:-.02em;text-wrap:balance}
h2{font-size:19px;margin:0 0 14px}p{margin:0 0 12px}.s{color:var(--s)}.c{background:#fff;border:1px solid var(--b);border-radius:14px;padding:22px;margin-top:22px}
a{color:inherit}.campo{margin:0 0 22px;border:0;padding:0;min-width:0}.campo>label,.campo>legend{display:block;font-weight:600;margin-bottom:8px;padding:0}
input[type=text],input[type=url],input[type=search],textarea{width:100%;font:inherit;color:inherit;padding:12px 14px;border:1px solid #b9bec9;border-radius:10px;background:#fff}
textarea{min-height:110px;resize:vertical}:focus-visible{outline:3px solid var(--p);outline-offset:2px}
.b{display:inline-block;font:inherit;font-weight:600;border:0;border-radius:10px;padding:13px 22px;background:var(--p);color:var(--op);cursor:pointer;text-decoration:none}
.b.o{background:#fff;color:var(--t);border:1px solid #b9bec9;padding:9px 15px;font-size:15px}.b[disabled]{opacity:.55}
.error{color:#a31621;font-size:15px;margin:8px 0 0}.aviso{border:1px solid #e3a7ac;background:#fdf1f2;color:#8a121c;border-radius:10px;padding:12px 14px;margin-bottom:18px}
.op{display:grid;grid-template-columns:repeat(auto-fill,minmax(125px,1fr));gap:12px;max-height:520px;overflow:auto;padding:4px;margin-top:10px}
.op label{display:block;position:relative;border:1px solid var(--b);border-radius:12px;overflow:hidden;cursor:pointer;background:#fff}
.op input{position:absolute;opacity:0;pointer-events:none}.op img,.op .sf{display:block;width:100%;aspect-ratio:4/3;object-fit:cover;background:var(--f)}
.op span{display:block;padding:9px 11px 11px;font-size:14px;line-height:1.3;font-weight:600}.op label:has(:checked){box-shadow:0 0 0 3px var(--p)}.op label:has(:focus-visible){outline:3px solid var(--t);outline-offset:3px}
.op label[hidden]{display:none}details{margin-top:12px}summary{cursor:pointer;color:var(--s)}details input{margin-top:10px}
ul.l{list-style:none;margin:0;padding:0}ul.l li+li{border-top:1px solid var(--b)}ul.l a{display:flex;gap:14px;align-items:center;justify-content:space-between;padding:14px 0;text-decoration:none}ul.l a:hover b{text-decoration:underline}
ul.l small{display:block;color:var(--s);font-size:14px}.e{flex:none;font-size:13px;font-weight:600;border-radius:99px;padding:4px 11px;background:#e9ebf0;color:#3b404c;white-space:nowrap}
.e.listo{background:#d9f2e3;color:#11592f}.e.falta{background:#fdecc8;color:#6d4600}.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(125px,1fr));gap:12px;margin-bottom:18px}
.g a{display:block;border-radius:10px;overflow:hidden;border:1px solid var(--b);background:var(--f)}.g img{display:block;width:100%;height:auto}video{max-width:100%;border-radius:10px}.t{white-space:pre-wrap;overflow-wrap:anywhere}
.caja{background:var(--f);border-radius:10px;padding:14px;margin-bottom:12px}.acc{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:20px}dl{margin:0}dt{color:var(--s);font-size:14px}dd{margin:0 0 12px;overflow-wrap:anywhere}
.m{border-radius:12px;padding:11px 14px;margin-bottom:10px;background:var(--f);max-width:88%}.m.mio{margin-left:auto;background:#e6eaf3}.m small{display:block;color:var(--s);margin-bottom:2px}.volver{display:inline-block;margin-bottom:18px;color:var(--s)}
.ar{list-style:none;margin:0 0 10px;padding:0}.ar li{display:flex;gap:12px;justify-content:space-between;align-items:center;background:var(--f);border-radius:10px;padding:10px 14px;margin-bottom:8px}.ar span{overflow-wrap:anywhere;min-width:0}
.ar small{flex:none;max-width:60%;color:var(--s)}.ar .mal small{color:#a31621}.ar button{font:inherit;border:0;background:none;color:var(--s);text-decoration:underline;cursor:pointer;padding:8px 0 8px 8px}
.elige{position:relative;overflow:hidden}.elige input{position:absolute;inset:0;opacity:0;cursor:pointer;font-size:60px}.elige:focus-within{outline:3px solid var(--p);outline-offset:2px}.ayuda{font-size:14px;margin:8px 0 0}`;
}

/** Sólo mejora lo que ya anda sin esto: buscar, copiar, bajar todo y no mandar dos veces. */
const GUION = `document.addEventListener("input",function(e){var b=e.target;if(!b.dataset||!b.dataset.filtra)return;
var q=b.value.trim().toLowerCase();document.querySelectorAll("#"+b.dataset.filtra+" label").forEach(function(l){l.hidden=!!q&&l.textContent.toLowerCase().indexOf(q)<0})});
document.addEventListener("submit",function(e){var b=e.target.querySelector("button[type=submit]");if(b){b.disabled=true;b.textContent="Enviando…"}});
window.addEventListener("pageshow",function(e){if(e.persisted)location.reload()});
document.addEventListener("click",function(e){var b=e.target.closest("button[data-copia],button[data-baja]");if(!b)return;
if(b.dataset.copia){navigator.clipboard.writeText(document.getElementById(b.dataset.copia).textContent).then(function(){b.textContent="Copiado"})}
else{document.querySelectorAll("a[data-archivo]").forEach(function(a,i){setTimeout(function(){var x=document.createElement("a");x.href=a.href;x.download="";document.body.appendChild(x);x.click();x.remove()},i*700)})}});`;

function documento(marco: Marco, cuerpo: Crudo) {
  return `<!doctype html><html lang="${escapar(marco.idioma?.split("-")[0] ?? "es")}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapar(marco.titulo)}</title><style nonce="${marco.nonce}">${hoja(marco.tema)}</style></head><body><main>${cuerpo.html}</main><script nonce="${marco.nonce}">${GUION}${SUBIDAS}</script></body></html>`;
}

const insignia = (estado: Estado) => h`<span class="e ${estado}">${ESTADOS[estado].nombre}</span>`;

export type Subido = { id: string; nombre: string };

/** Elegir archivos: suben apenas se eligen y el formulario manda sus ids. */
function subirHtml(campo: string, base: string, subidos: Subido[], rotulo: Parte, error?: string) {
  return h`<fieldset class="campo" data-sube="${base}/archivos" data-campo="${campo}"><legend>${rotulo}</legend>
<input type="hidden" name="${campo}" value="${subidos.map((s) => s.id).join(",")}">
<ul class="ar" aria-live="polite">${subidos.map((s) => h`<li data-id="${s.id}"><span>${s.nombre}</span><small><button type="button" aria-label="Sacar ${s.nombre}">Sacar</button></small></li>`)}</ul>
<label class="b o elige">Elegir archivos<input type="file" multiple accept="${EXTENSIONES}"></label>
<p class="s ayuda">Fotos, videos, PDF o documentos. Hasta 10 archivos de 200 MB cada uno.</p>${error ? h`<p class="error" role="alert">${error}</p>` : ""}</fieldset>`;
}

function campoHtml(campo: Pide["campos"][number], base: string, opciones: Opcion[], valores: Record<string, string>, subidos: Subido[], error?: string) {
  const id = `c-${campo.clave}`;
  const valor = valores[campo.clave] ?? "";
  const rotulo = h`${campo.pregunta}${campo.requerido === false ? h` <span class="s">(opcional)</span>` : ""}`;
  if (campo.tipo === "archivos") return subirHtml(campo.clave, base, subidos, rotulo, error);
  const falla = error ? h`<p class="error" id="${id}-e" role="alert">${error}</p>` : "";
  const describe = error ? h` aria-invalid="true" aria-describedby="${id}-e"` : "";
  if (opciones.length) {
    const enLista = opciones.some((o) => o.valor === valor);
    return h`<fieldset class="campo"><legend>${rotulo}</legend>
${opciones.length > 8 ? h`<input type="search" data-filtra="${id}" placeholder="Buscar" aria-label="Buscar en la lista">` : ""}
<div class="op" id="${id}">${opciones.map((o) => h`<label><input type="radio" name="${campo.clave}" value="${o.valor}"${o.valor === valor ? h` checked` : ""}>${o.imagen ? h`<img src="${o.imagen}" alt="" loading="lazy" referrerpolicy="no-referrer">` : h`<div class="sf"></div>`}<span>${o.titulo}</span></label>`)}</div>
<details${valor && !enLista ? h` open` : ""}><summary>No está en la lista</summary><input type="url" name="${campo.clave}__otro" value="${enLista ? "" : valor}" placeholder="Pegá el enlace: https://…" aria-label="Pegar el enlace"></details>${falla}</fieldset>`;
  }
  return h`<div class="campo"><label for="${id}">${rotulo}</label>${campo.tipo === "texto_largo"
    ? h`<textarea id="${id}" name="${campo.clave}"${describe}>${valor}</textarea>`
    : h`<input id="${id}" name="${campo.clave}" type="${campo.tipo === "enlace" ? "url" : "text"}" value="${valor}"${campo.tipo === "enlace" ? h` placeholder="https://…"` : ""}${describe}>`}${falla}</div>`;
}

export function paginaDePedidos(marco: Marco, entrada: {
  base: string;
  pide: Pide;
  opciones: Record<string, Opcion[]>;
  pedidos: Resumen[];
  envio: string;
  subidos?: Record<string, Subido[]>;
  valores?: Record<string, string>;
  errores?: Record<string, string>;
}) {
  const { base, pide, valores = {}, errores = {} } = entrada;
  const conErrores = Object.keys(errores).length > 0;
  return documento(marco, h`<h1>${pide.titulo}</h1>${pide.intro ? h`<p class="s">${pide.intro}</p>` : ""}
<form class="c" method="post" action="${base}" novalidate>
${conErrores ? h`<div class="aviso" role="alert">${errores._general ?? "Falta algo para poder mandarlo. Está marcado abajo."}</div>` : ""}
<input type="hidden" name="_envio" value="${entrada.envio}">
${pide.campos.map((c) => campoHtml(c, base, entrada.opciones[c.clave] ?? [], valores, entrada.subidos?.[c.clave] ?? [], errores[c.clave]))}
<div class="campo"><label for="c-nombre">¿Quién lo pide?</label><input id="c-nombre" type="text" name="_nombre" maxlength="120" autocomplete="name" value="${valores._nombre ?? ""}">${errores._nombre ? h`<p class="error" role="alert">${errores._nombre}</p>` : ""}</div>
<button class="b" type="submit">Mandar el pedido</button></form>
${entrada.pedidos.length ? h`<section class="c"><h2>Los pedidos</h2><ul class="l">${entrada.pedidos.map((p) => h`<li><a href="${base}/${p.numero}"><span><b>${p.titulo}</b><small>N.º ${p.numero} · ${p.solicitante} · ${dia(p.fecha, marco.idioma)}</small></span>${insignia(p.estado)}</a></li>`)}</ul></section>` : ""}`);
}

export type Detalle = Resumen & {
  datos: Array<{ pregunta: string; valor: string; enlace: boolean }>;
  mensajes: Array<{ mio: boolean; texto: string; fecha: Date; archivos?: string[] }>;
  entrega: { texto: string; archivos: Array<{ id: string; nombre: string; imagen: boolean; video: boolean; tamano: number }> } | null;
};

export function paginaDelPedido(marco: Marco, entrada: { base: string; pedido: Detalle; envio: string; subidos?: Subido[]; error?: string; escrito?: string }) {
  const { base, pedido: p } = entrada;
  const url = `${base}/${p.numero}`;
  const archivo = (id: string) => `${url}/archivo/${id}`;
  const imagenes = p.entrega?.archivos.filter((a) => a.imagen) ?? [];
  const otros = p.entrega?.archivos.filter((a) => !a.imagen) ?? [];
  const listo = p.estado === "listo";
  return documento({ ...marco, titulo: `${p.titulo} · ${marco.titulo}` }, h`<a class="volver" href="${base}">← Todos los pedidos</a>
<h1>${p.titulo}</h1><p>${insignia(p.estado)} <span class="s">N.º ${p.numero} · ${p.solicitante} · ${dia(p.fecha, marco.idioma)}</span></p><p class="s">${ESTADOS[p.estado].detalle}</p>
${p.entrega ? h`<section class="c"><h2>${listo ? "Tu pedido" : "La última versión que te mandamos"}</h2>
${p.entrega.archivos.length ? "" : h`<p class="s">Los archivos ya no están disponibles. Escribinos y los volvemos a subir.</p>`}
${imagenes.length ? h`<div class="g">${imagenes.map((a) => h`<a href="${archivo(a.id)}" data-archivo title="Descargar ${a.nombre}"><img src="${archivo(a.id)}" alt="${a.nombre}" loading="lazy"></a>`)}</div>` : ""}
${otros.map((a) => h`<p>${a.video ? h`<video controls preload="metadata" width="100%" src="${archivo(a.id)}"></video><br>` : ""}<a href="${archivo(a.id)}" data-archivo>Descargar ${a.nombre}</a></p>`)}
${p.entrega.archivos.length > 1 ? h`<div class="acc"><button class="b" type="button" data-baja="1">Descargar todo</button></div>` : ""}
${p.entrega.texto ? h`<h2>El texto</h2><div class="caja t" id="texto">${p.entrega.texto}</div><button class="b o" type="button" data-copia="texto">Copiar el texto</button>` : ""}</section>` : ""}
<section class="c"><h2>${listo ? "¿Querés cambiar algo?" : "Mensajes"}</h2>
${p.mensajes.map((m) => h`<div class="m${m.mio ? " mio" : ""}"><small>${m.mio ? "Vos" : "Nosotros"} · ${dia(m.fecha, marco.idioma)}</small><div class="t">${m.texto}</div>${m.archivos?.length ? h`<small>Archivos: ${m.archivos.join(", ")}</small>` : ""}</div>`)}
${p.estado === "cancelado" ? "" : h`<form method="post" action="${url}" novalidate>${entrada.error ? h`<div class="aviso" role="alert">${entrada.error}</div>` : ""}
<div class="campo"><label for="mensaje">${p.estado === "falta" ? "Tu respuesta" : listo ? "Contanos qué" : "Agregar algo"}</label><textarea id="mensaje" name="mensaje" maxlength="3000">${entrada.escrito ?? ""}</textarea></div>
<input type="hidden" name="_envio" value="${entrada.envio}">${subirHtml("_mensaje", base, entrada.subidos ?? [], h`Archivos <span class="s">(opcional)</span>`)}
<button class="b" type="submit">${p.estado === "falta" ? "Responder" : "Enviar"}</button></form>`}</section>
<section class="c"><h2>Lo que pediste</h2><dl>${p.datos.map((d) => h`<dt>${d.pregunta}</dt><dd class="t">${d.enlace ? h`<a href="${d.valor}" target="_blank" rel="noopener noreferrer nofollow">${d.valor}</a>` : d.valor}</dd>`)}</dl></section>`);
}

export function paginaCerrada(marco: Marco) {
  return documento(marco, h`<h1>Este enlace no funciona</h1><p class="s">Puede que esté incompleto o que ya no se use. Pedile uno nuevo a quien te lo mandó.</p>`);
}
