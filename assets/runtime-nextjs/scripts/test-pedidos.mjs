/**
 * La puerta del cliente, sin base ni red: la firma del enlace, lo que se acepta en un pedido,
 * las opciones que salen de la web del cliente y la página. Importa los módulos reales.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { firmarEnlace, verificarEnlace } from "../src/platform/pedidos/enlace.ts";
import { dentroDe, opcionesDeWordPress, textoPlano } from "../src/platform/pedidos/catalogo.ts";
import { paginaDelPedido, paginaDePedidos } from "../src/platform/pedidos/pagina.ts";
import { adjuntoValido, MAXIMO_POR_ADJUNTO } from "../src/platform/pedidos/adjuntos.ts";
import { HUELLA, SUBIDAS } from "../src/platform/pedidos/guion.ts";
import { textoDePedidosPorAtender } from "../src/platform/pedidos/aviso.ts";
import { camposDePedidoATexto, camposDePedidoDeTexto, guiaDeProceso, respuestasDelPedido, validarDefinicion } from "../src/platform/processes/definition.ts";

let fallos = 0;
function comprobar(nombre, condicion, detalle = "") {
  if (condicion) console.log(`  ok  ${nombre}`);
  else {
    fallos += 1;
    console.error(`  FALLA  ${nombre}${detalle ? `\n         ${detalle}` : ""}`);
  }
}

// --- El enlace
{
  const id = randomUUID();
  const token = firmarEnlace("clave", id);
  comprobar("enlace: el token vuelve al mismo id", verificarEnlace("clave", token) === id);
  comprobar("enlace: otra clave no lo abre", verificarEnlace("otra", token) === null);
  const cambiado = token.slice(0, -2) + (token.at(-2) === "A" ? "B" : "A") + token.at(-1);
  comprobar("enlace: cambiar un carácter de la firma lo invalida", verificarEnlace("clave", cambiado) === null);
  comprobar("enlace: la firma de uno no sirve para otro", verificarEnlace("clave", firmarEnlace("clave", randomUUID()).slice(0, 22) + token.slice(22)) === null);
  for (const malo of ["", id, "a".repeat(65), "../../etc", `${token}x`]) comprobar(`enlace: «${malo.slice(0, 12)}» no abre nada`, verificarEnlace("clave", malo) === null);
}

const pide = {
  titulo: "Pedí tu pieza",
  campos: [
    { clave: "producto", pregunta: "¿Qué producto?", tipo: "enlace", empieza_con: "https://tienda.example/usados/", catalogo: "https://tienda.example/wp-json/wp/v2/product" },
    { clave: "nota", pregunta: "¿Algo más?", tipo: "texto_largo", requerido: false },
  ],
};

// --- Qué declara el proceso
{
  const valida = validarDefinicion({ pide });
  comprobar("pide: se lee con la definición", valida.ok && valida.definicion.pide.campos.length === 2, JSON.stringify(valida));
  comprobar("pide: un `pedido` de una definición vieja no molesta", validarDefinicion({ pedido: "x" }).ok);
  for (const [que, malo] of [
    ["sin título", { ...pide, titulo: "" }],
    ["sin campos", { titulo: "x", campos: [] }],
    ["con la clave repetida", { titulo: "x", campos: [pide.campos[1], pide.campos[1]] }],
    ["con un catálogo sin https", { titulo: "x", campos: [{ ...pide.campos[0], catalogo: "http://interno/" }] }],
    ["con catálogo en un texto", { titulo: "x", campos: [{ ...pide.campos[1], catalogo: "https://a.example/" }] }],
  ]) comprobar(`pide: ${que} se rechaza`, !validarDefinicion({ pide: malo }).ok);
  const ida = camposDePedidoDeTexto(camposDePedidoATexto(pide.campos));
  comprobar("pide: escrito como texto vuelve igual", !ida.errores.length && JSON.stringify(ida.campos) === JSON.stringify(pide.campos), JSON.stringify(ida));
  comprobar("pide: una línea mal escrita se dice", camposDePedidoDeTexto("Sin clave").errores.length === 1);
  const guia = (definicion) => guiaDeProceso({ nombre: "X", definicion, recientes: [] });
  comprobar("pide: la guía habla de pedidos sólo si el proceso los recibe", guia({ pide }).includes("presentar_pedido") && !guia({}).includes("presentar_pedido"));
}

// --- Qué se acepta
{
  const con = (producto, extra = {}) => respuestasDelPedido(pide, { producto, ...extra });
  const bueno = con("https://tienda.example/usados/tractor/", { nota: " hola\u0000 ", inventado: "x" });
  comprobar("pedido: acepta lo que corresponde y descarta lo que no se pidió", bueno.valido && JSON.stringify(bueno.datos) === JSON.stringify({ producto: "https://tienda.example/usados/tractor/", nota: "hola" }), JSON.stringify(bueno));
  for (const malo of ["", "tractor", "javascript:alert(1)", "http://tienda.example/usados/x", "https://tienda.example.otro.example/usados/x", "https://a@tienda.example/usados/x", "https://tienda.example/otra/", "https://tienda.example/usados/", "https://tienda.example/usados/../otra/"]) {
    comprobar(`pedido: «${malo}» no se acepta como enlace`, !con(malo).valido);
  }
  comprobar("pedido: un texto enorme no entra", !con("https://tienda.example/usados/x", { nota: "a".repeat(3001) }).valido);
}

// --- Los archivos que manda
{
  const huella = new Function(`${HUELLA};return huella`)();
  const distintas = [0, 1, 55, 56, 63, 64, 65, 119, 120, 128, 1000, 200_000].filter((largo) => {
    const datos = randomBytes(largo);
    const h = huella();
    // De a partes, como lo lee el navegador: todas múltiplo de 64 menos la última.
    for (let i = 0; i < largo; i += 64_000) h.suma(new Uint8Array(datos.subarray(i, i + 64_000)).buffer);
    return h.fin() !== createHash("md5").update(datos).digest("hex");
  });
  comprobar("archivos: el MD5 del navegador es el de verdad", distintas.length === 0, `largos: ${distintas}`);
  comprobar("archivos: el guion se entiende y no puede cerrar su etiqueta", Boolean(new Function("document", SUBIDAS)) && !SUBIDAS.includes("</"));
  const con = (nombre, extra = {}) => adjuntoValido({ nombre, tamano: "10", md5: "A".repeat(32), ...extra });
  comprobar("archivos: el tipo sale de la extensión", con("Foto.JPG", { tipo: "text/html" }).tipo === "image/jpeg" && con("x.svg").tipo === "image/svg+xml");
  comprobar("archivos: el nombre no trae carpetas ni invierte el texto", con("../../a\\b\u202egpj.png").nombre === "bgpj.png", con("../../a\\b\u202egpj.png").nombre);
  for (const malo of ["", "virus.exe", "pagina.html", "sin-extension", "x.constructor", "a.js"]) comprobar(`archivos: «${malo}» no se acepta`, "error" in con(malo));
  comprobar("archivos: ni vacío, ni enorme, ni sin MD5", "error" in con("a.png", { tamano: "0" }) && "error" in con("a.png", { tamano: MAXIMO_POR_ADJUNTO + 1 }) && "error" in con("a.png", { md5: "x" }));
  const conFotos = { titulo: "x", campos: [{ clave: "fotos", pregunta: "¿Fotos?", tipo: "archivos" }] };
  const id = randomUUID();
  comprobar("archivos: obligatorio es obligatorio, y los ids se leen", !respuestasDelPedido(conFotos, {}).valido && respuestasDelPedido(conFotos, { fotos: `${id},${id}` }).archivos.fotos.join() === id);
  comprobar("archivos: lo que no es un id no pasa, ni once", !respuestasDelPedido(conFotos, { fotos: "../x" }).valido && !respuestasDelPedido(conFotos, { fotos: Array.from({ length: 11 }, () => randomUUID()).join() }).valido);
}

// --- Las opciones de la web del cliente
{
  comprobar("catálogo: el título queda como texto", textoPlano("Pla <b>3300</b> &#8211; &amp; m&aacute;s &#8211;") === "Pla 3300 – & m&aacute;s", textoPlano("Pla <b>3300</b> &#8211; &amp; m&aacute;s &#8211;"));
  comprobar("catálogo: otro dominio que empieza igual no está dentro", dentroDe("https://a.example/usados/x", "https://a.example/usados/") && !dentroDe("https://a.example.b.example/usados/x", "https://a.example/usados/"));
  const item = (link, title, imagen) => ({ link, title: { rendered: title }, _embedded: { "wp:featuredmedia": [{ media_details: { sizes: { medium: { source_url: imagen } } } }] } });
  const opciones = opcionesDeWordPress([
    item("https://tienda.example/usados/a/", "A", "https://tienda.example/a.jpg"),
    item("https://tienda.example/usados/b/", "B", "javascript:alert(1)"),
    item("https://otro.example/usados/c/", "C", "https://otro.example/c.jpg"),
    null, { link: 3 },
  ], pide.campos[0].empieza_con);
  comprobar("catálogo: sólo lo que está dentro, y sin imágenes raras", opciones.length === 2 && opciones[0].imagen === "https://tienda.example/a.jpg" && opciones[1].imagen === null, JSON.stringify(opciones));
  comprobar("catálogo: una respuesta que no es una lista no rompe", opcionesDeWordPress({ code: "error" }).length === 0);
}

// --- La página
{
  const marco = { titulo: "T", nonce: "n", tema: { primary: "#112233", onPrimary: "#ffffff" } };
  const veneno = `"><script>alert(1)</script><img src=x onerror='alert(2)'>`;
  const fecha = new Date();
  const lista = paginaDePedidos(marco, {
    base: "/pedido/x", pide: { titulo: veneno, intro: veneno, campos: [...pide.campos, { clave: "t", pregunta: veneno, tipo: "texto" }, { clave: "fotos", pregunta: veneno, tipo: "archivos" }] }, subidos: { fotos: [{ id: veneno, nombre: veneno }] },
    opciones: { producto: [{ valor: veneno, titulo: veneno, imagen: veneno }] }, envio: "e",
    pedidos: [{ numero: 1, titulo: veneno, solicitante: veneno, estado: "listo", fecha }],
    valores: { producto: veneno, nota: veneno, t: veneno, _nombre: veneno }, errores: { producto: veneno, _general: veneno },
  });
  const detalle = paginaDelPedido({ ...marco, titulo: veneno }, { base: "/pedido/x", envio: veneno, subidos: [{ id: veneno, nombre: veneno }], error: veneno, escrito: `</textarea>${veneno}`, pedido: {
    numero: 1, titulo: veneno, solicitante: veneno, estado: "listo", fecha, datos: [{ pregunta: veneno, valor: veneno, enlace: true }],
    mensajes: [{ mio: true, texto: veneno, fecha, archivos: [veneno] }], entrega: { texto: veneno, archivos: [{ id: "a", nombre: veneno, imagen: true, video: false, tamano: 1 }, { id: "b", nombre: veneno, imagen: false, video: true, tamano: 1 }] },
  } });
  for (const [nombre, html] of [["la lista", lista], ["el detalle", detalle]]) {
    comprobar(`página: nada de lo que escribe un cliente se vuelve código en ${nombre}`, !html.includes("<script>alert") && !html.includes("<img src=x") && html.includes("&lt;script&gt;"));
    comprobar(`página: el único guion de ${nombre} lleva el nonce`, (html.match(/<script/g) ?? []).length === 1 && html.includes(`<script nonce="n">`));
  }
  comprobar("página: un pedido cancelado no deja escribir", !paginaDelPedido(marco, { base: "/p", envio: "e", pedido: { numero: 1, titulo: "a", solicitante: "b", estado: "cancelado", fecha, datos: [], mensajes: [], entrega: null } }).includes("<form"));
}

// --- El aviso y la regla de la entrega
{
  comprobar("aviso: cuenta por proceso", textoDePedidosPorAtender([{ proceso: "A", recibidos: 2, en_revision: 1 }, { proceso: "B", recibidos: 0, en_revision: 0 }]) === "A: 2 sin tomar y 1 para revisar");
  const herramientas = readFileSync("src/platform/pedidos/tools.ts", "utf8");
  comprobar("una IA no tiene con qué entregar, preguntarle al cliente ni cancelar",
    !/entregarPedido|preguntarAlCliente|cancelarPedido|crearEnlace|renovarEnlace|anularEnlace/.test(herramientas));
  const puerta = readFileSync("src/platform/pedidos/cliente.ts", "utf8") + readFileSync("src/app/pedido/[token]/[[...resto]]/route.ts", "utf8");
  comprobar("la puerta del cliente no usa el motor del equipo", !/pedidos\/motor|leerPedido|propuesta/.test(puerta));
}

if (fallos) {
  console.error(`\n${fallos} comprobación(es) fallaron.`);
  process.exit(1);
}
console.log("\nPedidos: todas las comprobaciones pasaron.");
