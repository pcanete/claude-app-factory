/**
 * Los pedidos de clientes contra PostgreSQL real, con las funciones que usa la aplicación.
 *
 * Lo que tiene que valer, con dos procesos y varios clientes:
 *   - el enlace de uno no llega a los pedidos ni a los archivos del otro, y anulado no abre;
 *   - mandar dos veces el mismo formulario, también a la vez, deja un pedido;
 *   - el cliente no ve notas internas, ni lo presentado, ni nada antes de la entrega;
 *   - sólo se entrega lo que está en la iteración de ese pedido, y sólo quien administra o tiene
 *     permiso para entregar;
 *   - dos clientes del mismo proceso no ven nada uno del otro, ni archivos ni pedidos;
 *   - un archivo entra sólo si llegó entero, por el formulario que lo subió;
 *   - un enlace no puede llenar la aplicación de pedidos.
 *
 * Requiere una base descartable con las migraciones aplicadas. El almacén es uno de mentira que
 * atiende acá mismo y, como los de verdad, rechaza lo que no coincide con su MD5.
 */
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";

const objetos = new Map();
const servidor = createServer(async (pedido, respuesta) => {
  const clave = decodeURIComponent(new URL(pedido.url, "http://x").pathname);
  if (pedido.method === "PUT") {
    const partes = [];
    for await (const parte of pedido) partes.push(parte);
    const cuerpo = Buffer.concat(partes);
    if (createHash("md5").update(cuerpo).digest("base64") !== pedido.headers["content-md5"]) return respuesta.writeHead(400).end();
    objetos.set(clave, cuerpo);
    return respuesta.writeHead(200).end();
  }
  const objeto = objetos.get(clave);
  if (pedido.method === "DELETE") return respuesta.writeHead(objetos.delete(clave) ? 204 : 404).end();
  if (!objeto) return respuesta.writeHead(404).end();
  respuesta.writeHead(200, { "content-length": objeto.length, etag: `"${createHash("md5").update(objeto).digest("hex")}"` }).end(pedido.method === "HEAD" ? undefined : objeto);
});
await new Promise((listo) => servidor.listen(0, "127.0.0.1", listo));
const ALMACEN = `http://127.0.0.1:${servidor.address().port}`;

for (const [clave, valor] of Object.entries({ ALMACEN_S3_ENDPOINT: ALMACEN, ALMACEN_S3_BUCKET: "prueba", ALMACEN_S3_ACCESS_KEY_ID: "a", ALMACEN_S3_SECRET_ACCESS_KEY: "b", NEXT_PUBLIC_APP_URL: "https://app.example" })) process.env[clave] = valor;
const { getPool, sql } = await import("@/lib/db");
const { runtimeSpec } = await import("@/lib/spec");
const cliente = await import("@/platform/pedidos/cliente");
const motor = await import("@/platform/pedidos/motor");
const { PEDIDOS_POR_DIA } = await import("@/platform/pedidos/store");

let fallos = 0;
function comprobar(nombre, condicion, detalle = "") {
  if (condicion) console.log(`  ok  ${nombre}`);
  else {
    fallos += 1;
    console.error(`  FALLA  ${nombre}${detalle ? ` -- ${detalle}` : ""}`);
  }
}
async function rechaza(nombre, promesa, dice) {
  try {
    await promesa;
    comprobar(nombre, false, "no falló");
  } catch (error) {
    comprobar(nombre, dice.test(error.message), error.message);
  }
}

const administra = runtimeSpec.roles.find((r) => r.capabilities?.includes("manage_users")).key;
const comun = runtimeSpec.roles.find((r) => !r.capabilities?.some((c) => c === "manage_users" || c === "deliver_orders")).key;
const queEntrega = runtimeSpec.roles.find((r) => r.capabilities?.includes("deliver_orders") && !r.capabilities.includes("manage_users"))?.key;
const marca = randomUUID().slice(0, 8);
async function persona(rol) {
  const id = await personaDePrueba({ email: `${rol}-${marca}@prueba.example`, nombre: `Prueba ${rol}`, rol });
  return { id, name: rol, roleKey: rol, scopes: ["records:read", "records:write"], kind: "user" };
}
async function proceso(nombre) {
  const definicion = { proceso: `${nombre}-${marca}`, pide: { titulo: "Pedí", campos: [{ clave: "que", pregunta: "¿Qué?", tipo: "texto" }, { clave: "fotos", pregunta: "¿Fotos?", tipo: "archivos", requerido: false }] } };
  const [fila] = await sql("INSERT INTO proceso (nombre, estado, definicion) VALUES ($1, 'publicado', $2::jsonb) RETURNING id", [`${nombre} ${marca}`, JSON.stringify(definicion)]);
  return { id: fila.id, familia: definicion.proceso };
}
async function iteracion(procesoId) {
  const [fila] = await sql("INSERT INTO iteracion (titulo, carpeta, origen, proceso_id) VALUES ('Prueba', '/x/', 'original', $1) RETURNING id", [procesoId]);
  const archivos = [];
  for (const nombre of ["slide-01.jpg", "guion.md"]) {
    const id = randomUUID();
    await sql(`INSERT INTO app_stored_file (id, entity_key, record_id, object_key, original_name, content_type, size_bytes, md5, status, stored_at)
      VALUES ($1, 'iteracion', $2, $3, $4, $5, 10, $6, 'guardado', now())`, [id, fila.id, `iteracion/${id}`, nombre, nombre.endsWith("jpg") ? "image/jpeg" : "text/markdown", "0".repeat(32)]);
    archivos.push(id);
  }
  return { id: fila.id, archivos };
}
const token = (url) => url.split("/").at(-1);
const pedir = (puerta, envio = randomUUID(), extra = {}) => cliente.hacerPedido(puerta, { que: "algo", _nombre: "Ana", _envio: envio, ...extra });
const reservar = (puerta, envio, campo, nombre, contenido) => cliente.prepararAdjunto(puerta, { envio, campo, nombre, tamano: String(Buffer.byteLength(contenido)), md5: createHash("md5").update(contenido).digest("hex") });
const mandar = (subida, contenido) => fetch(subida.url, { method: "PUT", headers: subida.cabeceras, body: contenido });
async function subir(puerta, envio, campo, nombre, contenido) {
  const subida = await reservar(puerta, envio, campo, nombre, contenido);
  if (!subida.error) await mandar(subida, contenido);
  return subida;
}
/** El cliente de un proceso por su nombre, como lo ve quien administra. */
const delProceso = async (p, nombre) => (await motor.clientesDelProceso(jefe, p.id)).find((c) => c.nombre === nombre);
const abrir = async (p, nombre) => cliente.abrirPuerta(token((await delProceso(p, nombre)).url));

const jefe = await persona(administra);
const otro = await persona(comun);
const a = await proceso("uno");
const b = await proceso("dos");
const itA = await iteracion(a.id);
const itB = await iteracion(b.id);
try {
  // El enlace.
  await rechaza("quien no administra no crea el enlace", motor.crearEnlace(otro, a.familia, "Uno"), /administra/);
  await motor.crearEnlace(jefe, a.familia, "Uno");
  await rechaza("dos clientes con el mismo nombre, no", motor.crearEnlace(jefe, a.familia, " uno "), /Ya hay un cliente/);
  await rechaza("ni uno sin nombre", motor.crearEnlace(jefe, a.familia, "  "), /Falta el nombre/);
  await motor.crearEnlace(jefe, b.familia, "Uno");
  comprobar("quedó un solo enlace", (await sql("SELECT 1 FROM app_order_link WHERE proceso_id = $1", [a.id])).length === 1);
  comprobar("quien no administra no ve la dirección", (await motor.clientesDelProceso(otro, a.id)).length === 0);
  const urlA = (await delProceso(a, "Uno")).url;
  const puertaA = await cliente.abrirPuerta(token(urlA));
  const puertaB = await abrir(b, "Uno");
  comprobar("el enlace abre su proceso", puertaA?.proceso === a.id && puertaB?.proceso === b.id);
  comprobar("un id suelto no abre nada", (await cliente.abrirPuerta(puertaA.enlace)) === null);

  // Pedir.
  comprobar("sin los datos no se pide", "errores" in await cliente.hacerPedido(puertaA, { _nombre: "Ana", _envio: randomUUID() }));
  const envio = randomUUID();
  const dobles = await Promise.all([pedir(puertaA, envio), pedir(puertaA, envio), pedir(puertaA, envio)]);
  comprobar("mandarlo tres veces a la vez deja un pedido", dobles.every((d) => d.numero === 1) && (await cliente.pedidosDeLaPuerta(puertaA)).length === 1, JSON.stringify(dobles));
  comprobar("el otro cliente no lo ve", (await cliente.pedidosDeLaPuerta(puertaB)).length === 0 && (await cliente.pedidoDeLaPuerta(puertaB, 1)) === null);
  const [{ pedido: id }] = await motor.listarPedidos(jefe, { proceso: a.familia });
  comprobar("el equipo lo ve y lo cuenta", (await motor.pedidosPorAtender(jefe)).some((c) => c.recibidos === 1));

  // Preguntar y responder.
  await rechaza("quien no administra no le escribe al cliente", motor.preguntarAlCliente(otro, id, "¿Cuál?"), /administra/);
  await motor.preguntarAlCliente(jefe, id, "¿Cuál?");
  comprobar("el cliente ve la pregunta y que falta un dato", (await cliente.pedidoDeLaPuerta(puertaA, 1)).estado === "falta");
  comprobar("el otro cliente no puede escribir en él", !(await cliente.escribirEnPedido(puertaB, 1, "hola")).ok);
  await cliente.escribirEnPedido(puertaA, 1, "Ése");
  comprobar("al responder vuelve a quedar para tomar", (await motor.leerPedido(jefe, id)).estado === "recibido");

  // Hacer.
  await rechaza("no se presenta sin tomarlo", motor.presentarPedido(jefe, id, { iteracion: itA.id, archivos: [itA.archivos[0]], texto: "" }), /no se puede presentar/);
  const tomas = await Promise.allSettled([motor.tomarPedido(otro, id), motor.tomarPedido(jefe, id)]);
  comprobar("si dos lo toman a la vez, lo tiene uno", tomas.filter((t) => t.status === "fulfilled").length === 1);
  await rechaza("no se presenta la iteración de otro proceso", motor.presentarPedido(jefe, id, { iteracion: itB.id, archivos: [itB.archivos[0]], texto: "" }), /no es del proceso/);
  await rechaza("ni un archivo de otra iteración", motor.presentarPedido(jefe, id, { iteracion: itA.id, archivos: [itB.archivos[0]], texto: "" }), /no está guardado/);
  await motor.presentarPedido(jefe, id, { iteracion: itA.id, archivos: [itA.archivos[0]], texto: "SECRETO-PROPUESTA" });
  const antes = await cliente.pedidoDeLaPuerta(puertaA, 1);
  comprobar("presentado no es entregado: el cliente sólo ve que se está preparando", antes.estado === "preparando" && antes.entrega === null && !JSON.stringify(antes).includes("SECRETO"));
  comprobar("ni puede bajar el archivo", (await cliente.archivoDeLaPuerta(puertaA, 1, itA.archivos[0])) === null);

  // Revisar y entregar.
  await rechaza("quien no administra no entrega", motor.entregarPedido(otro, id, { archivos: [itA.archivos[0]], texto: "" }), /administra/);
  await motor.rehacerPedido(jefe, id, "SECRETO-INTERNO");
  comprobar("la nota interna no llega al cliente", !JSON.stringify(await cliente.pedidoDeLaPuerta(puertaA, 1)).includes("SECRETO"));
  await rechaza("devuelto, no se puede entregar", motor.entregarPedido(jefe, id, { archivos: [itA.archivos[0]], texto: "" }), /no se puede entregar/);
  await motor.presentarPedido(jefe, id, { iteracion: itA.id, archivos: [itA.archivos[0]], texto: "borrador" });
  await rechaza("no se entrega sin archivos", motor.entregarPedido(jefe, id, { archivos: [], texto: "" }), /al menos un archivo/);
  await rechaza("ni un archivo de otro cliente", motor.entregarPedido(jefe, id, { archivos: [itB.archivos[0]], texto: "" }), /no está guardado/);
  await motor.entregarPedido(jefe, id, { archivos: [itA.archivos[0]], texto: "final" });
  const listo = await cliente.pedidoDeLaPuerta(puertaA, 1);
  comprobar("entregado: ve lo elegido y el texto corregido", listo.estado === "listo" && listo.entrega.texto === "final" && listo.entrega.archivos.length === 1, JSON.stringify(listo.entrega));
  comprobar("baja lo entregado", (await cliente.archivoDeLaPuerta(puertaA, 1, itA.archivos[0]))?.startsWith(`${ALMACEN}/`));
  comprobar("no baja lo que quedó afuera (el guion)", (await cliente.archivoDeLaPuerta(puertaA, 1, itA.archivos[1])) === null);
  comprobar("ni lo de otro cliente", (await cliente.archivoDeLaPuerta(puertaA, 1, itB.archivos[0])) === null && (await cliente.archivoDeLaPuerta(puertaB, 1, itA.archivos[0])) === null);

  // Un cambio después de entregado.
  await cliente.escribirEnPedido(puertaA, 1, "Cambiá el título");
  const cambio = await cliente.pedidoDeLaPuerta(puertaA, 1);
  const delEquipo = await motor.leerPedido(jefe, id);
  comprobar("el equipo ve qué tiene el cliente", delEquipo.entregados.map((x) => x.id).join() === itA.archivos[0]);
  comprobar("pedir un cambio lo reabre sin sacarle lo que ya tenía", cambio.estado === "recibido" && cambio.entrega?.archivos.length === 1);
  await motor.cancelarPedido(jefe, id, "Lo hablamos");
  comprobar("cancelado, no se escribe más", !(await cliente.escribirEnPedido(puertaA, 1, "hola")).ok);

  // El límite, el retiro, la anulación y el borrado.
  for (let i = 1; i < PEDIDOS_POR_DIA; i += 1) await pedir(puertaA);
  comprobar("el límite diario frena un enlace que se filtró", "errores" in await pedir(puertaA) && "numero" in await pedir(puertaB));
  await sql("UPDATE proceso SET estado = 'retirado' WHERE id = $1", [b.id]);
  comprobar("un proceso retirado cierra la puerta", (await abrir(b, "Uno")) === null);
  const { destino } = await delProceso(a, "Uno");
  await rechaza("quien no administra no lo anula", motor.anularEnlace(otro, a.familia, destino), /administra/);
  await rechaza("no se anula desde otro proceso", motor.anularEnlace(jefe, b.familia, destino), /no tiene un enlace/);
  await motor.anularEnlace(jefe, a.familia, destino);
  comprobar("anulado, no abre", (await cliente.abrirPuerta(token(urlA))) === null);
  comprobar("y una puerta ya abierta no recibe más", "errores" in await pedir(puertaA) && "error" in await reservar(puertaA, randomUUID(), "fotos", "a.png", "x"));
  await motor.renovarEnlace(jefe, a.familia, destino);
  const nueva = (await delProceso(a, "Uno")).url;
  comprobar("el nuevo es otro, y el cliente vuelve a ver sus pedidos", nueva !== urlA && (await cliente.pedidosDeLaPuerta(await cliente.abrirPuerta(token(nueva)))).length === PEDIDOS_POR_DIA);

  // Dos clientes del mismo proceso.
  await motor.crearEnlace(jefe, a.familia, "Dos");
  const uno = await abrir(a, "Uno");
  const dos = await abrir(a, "Dos");
  comprobar("el segundo cliente empieza sin ver nada", (await cliente.pedidosDeLaPuerta(dos)).length === 0 && (await cliente.pedidoDeLaPuerta(dos, 1)) === null);
  comprobar("ni baja lo entregado al primero, ni le escribe", (await cliente.archivoDeLaPuerta(dos, 1, itA.archivos[0])) === null && !(await cliente.escribirEnPedido(dos, 1, "hola")).ok);
  const envioDos = randomUUID();
  const foto = await subir(dos, envioDos, "fotos", "Foto 1.png", "bytes de la foto");
  comprobar("sube una foto", Boolean(foto.id) && objetos.size === 1, JSON.stringify(foto));
  comprobar("el almacén rechaza otros bytes en esa dirección", (await mandar(foto, "otra cosa")).status === 400);
  const aMedias = await reservar(dos, envioDos, "fotos", "b.png", "nunca llega");
  comprobar("un archivo que no llegó no entra", "errores" in await pedir(dos, envioDos, { fotos: `${foto.id},${aMedias.id}` }));
  comprobar("con el error, lo que sí subió no se pierde", (await cliente.adjuntosDelFormulario(dos, { _envio: envioDos, fotos: foto.id })).archivos.fotos[0].nombre === "Foto 1.png");
  comprobar("otro cliente no usa ni ve ese archivo, aun con sus ids", "errores" in await pedir(uno, envioDos, { fotos: foto.id }) && (await cliente.adjuntosDelFormulario(uno, { _envio: envioDos, fotos: foto.id })).archivos.fotos.length === 0);
  comprobar("ni desde otro formulario", "errores" in await pedir(dos, randomUUID(), { fotos: foto.id }));
  comprobar("ni en otro campo", !(await cliente.escribirEnPedido(dos, 1, "", { envio: envioDos, ids: foto.id })).ok);
  comprobar("a un campo que no pide archivos no se sube", "error" in await reservar(dos, envioDos, "que", "a.png", "x"));
  comprobar("el límite del primero no frena al segundo, y a la vez no repiten número", await (async () => {
    const hechos = await Promise.all([pedir(dos, envioDos, { fotos: foto.id }), pedir(dos, envioDos, { fotos: foto.id }), pedir(dos), pedir(dos)]);
    return hechos.every((x) => "numero" in x) && hechos[0].numero === hechos[1].numero && new Set(hechos.map((x) => x.numero)).size === 3;
  })());
  comprobar("cada uno ve sólo lo suyo", (await cliente.pedidosDeLaPuerta(dos)).length === 3 && (await cliente.pedidosDeLaPuerta(uno)).length === PEDIDOS_POR_DIA);
  const [conFoto] = (await motor.listarPedidos(jefe, { proceso: a.familia })).filter((p) => p.cliente === "Dos").sort((x, y) => x.numero - y.numero);
  const todosDeDos = await Promise.all((await motor.listarPedidos(jefe, { proceso: a.familia })).filter((p) => p.cliente === "Dos").map((p) => motor.leerPedido(jefe, p.pedido)));
  const elDeLaFoto = todosDeDos.find((p) => p.archivos_del_cliente.length);
  comprobar("el equipo ve de quién es y qué mandó", Boolean(conFoto) && elDeLaFoto?.archivos_del_cliente[0].nombre === "Foto 1.png" && elDeLaFoto.datos.some((d) => d.valor === "Foto 1.png"));
  const direcciones = await motor.bajarDelCliente(jefe, elDeLaFoto.pedido, 60);
  comprobar("y lo baja tal cual", await (await fetch(direcciones.get(foto.id).url)).text() === "bytes de la foto");
  comprobar("desde otro pedido no se llega a ese archivo", !(await motor.bajarDelCliente(jefe, todosDeDos.find((p) => !p.archivos_del_cliente.length).pedido, 60)).size);
  const envioMensaje = randomUUID();
  const pdf = await subir(dos, envioMensaje, cliente.CAMPO_DEL_MENSAJE, "plano.pdf", "pdf");
  const conArchivo = () => cliente.escribirEnPedido(dos, elDeLaFoto.numero, "", { envio: envioMensaje, ids: pdf.id });
  comprobar("manda un archivo en un mensaje sin texto, y repetirlo no lo duplica", (await conArchivo()).ok && (await conArchivo()).ok);
  const mensajes = (await cliente.pedidoDeLaPuerta(dos, elDeLaFoto.numero)).mensajes;
  comprobar("el mensaje dice qué archivo lleva", mensajes.length === 1 && mensajes[0].archivos.join() === "plano.pdf", JSON.stringify(mensajes));
  const [{ sinPedido }] = await sql(`UPDATE app_order_file SET created_at = now() - interval '3 days' WHERE id = $1 RETURNING order_id IS NULL AS "sinPedido"`, [aMedias.id]);
  await subir(dos, randomUUID(), "fotos", "c.png", "c");
  comprobar("lo que nunca se mandó se borra solo", sinPedido && (await sql("SELECT 1 FROM app_order_file WHERE id = $1", [aMedias.id])).length === 0);
  let rechazos = 0;
  const muchos = randomUUID();
  for (let i = 0; i < 45; i += 1) if ("error" in await reservar(dos, muchos, "fotos", `${i}.png`, String(i))) rechazos += 1;
  comprobar("un formulario no llena el almacén", rechazos === 5, String(rechazos));
  comprobar("ni un cliente en un día", "error" in await cliente.prepararAdjunto(uno, { envio: randomUUID(), campo: "fotos", nombre: "a.zip", tamano: String(300 * 1024 * 1024), md5: "0".repeat(32) }));
  await motor.nombrarCliente(jefe, a.familia, dos.destino, "Tres");
  await rechaza("no le pone el nombre de otro", motor.nombrarCliente(jefe, a.familia, dos.destino, "UNO"), /Ya hay un cliente/);
  comprobar("cambiarle el nombre no toca su enlace", (await delProceso(a, "Tres")).url.endsWith(token((await delProceso(a, "Tres")).url)) && (await abrir(a, "Tres")).enlace === dos.enlace);

  // Quien entrega sin administrar.
  if (queEntrega) {
    const encargada = await persona(queEntrega);
    await motor.preguntarAlCliente(encargada, elDeLaFoto.pedido, "¿Color?");
    await cliente.escribirEnPedido(dos, elDeLaFoto.numero, "Rojo");
    await motor.tomarPedido(encargada, elDeLaFoto.pedido);
    await motor.presentarPedido(encargada, elDeLaFoto.pedido, { iteracion: itA.id, archivos: [itA.archivos[0]], texto: "x" });
    await motor.entregarPedido(encargada, elDeLaFoto.pedido, { archivos: [itA.archivos[0]], texto: "x" });
    comprobar("quien tiene permiso para entregar, pregunta y entrega", (await cliente.pedidoDeLaPuerta(dos, elDeLaFoto.numero)).estado === "listo");
    comprobar("y sigue sin bajar lo de otro", (await cliente.archivoDeLaPuerta(uno, elDeLaFoto.numero, itA.archivos[0])) === null);
    await rechaza("pero no crea enlaces", motor.crearEnlace(encargada, a.familia, "Cuatro"), /administra/);
    comprobar("ni los ve", (await motor.clientesDelProceso(encargada, a.id)).length === 0);
    await rechaza("ni borra el proceso", (await import("@/platform/processes/engine")).borrarProceso(encargada, a.familia), /administra/);
  } else comprobar("la aplicación de prueba tiene un rol que entrega sin administrar", false);

  // Borrar el proceso borra lo que mandaron sus clientes.
  const { withTransaction } = await import("@/lib/db");
  const { soltarPedidosDelProceso } = await import("@/platform/pedidos/store");
  const claves = await withTransaction((client) => soltarPedidosDelProceso(client, a.id));
  comprobar("borrar el proceso devuelve qué borrar del almacén y no deja nada", claves.length > 40 && (await sql("SELECT 1 FROM app_order_file")).length === 0 && (await sql("SELECT 1 FROM app_order WHERE proceso_id = $1", [a.id])).length === 0);
  const [{ total }] = await sql("SELECT count(*)::int AS total FROM app_audit_log WHERE record_id = $1 AND changes->>'source' = 'pedidos'", [a.id]);
  comprobar("todo lo que hizo el equipo quedó en la auditoría", total === (queEntrega ? 16 : 12), String(total));
} finally {
  await sql("DELETE FROM app_order_link WHERE proceso_id = ANY($1::uuid[])", [[a.id, b.id]]);
  await sql("DELETE FROM app_stored_file WHERE record_id = ANY($1::uuid[])", [[itA.id, itB.id]]);
  await sql("DELETE FROM iteracion WHERE id = ANY($1::uuid[])", [[itA.id, itB.id]]);
  await sql("DELETE FROM proceso WHERE id = ANY($1::uuid[])", [[a.id, b.id]]);
  servidor.close();
  await getPool().end();
}

if (fallos) {
  console.error(`\n${fallos} comprobación(es) fallaron.`);
  process.exit(1);
}
console.log("\nPedidos contra la base: todas las comprobaciones pasaron.");
