/**
 * Los pedidos de clientes contra PostgreSQL real, con las funciones que usa la aplicación.
 *
 * Lo que tiene que valer, con dos procesos de dos clientes:
 *   - el enlace de uno no llega a los pedidos ni a los archivos del otro, y anulado no abre;
 *   - mandar dos veces el mismo formulario, también a la vez, deja un pedido;
 *   - el cliente no ve notas internas, ni lo presentado, ni nada antes de la entrega;
 *   - sólo se entrega lo que está en la iteración de ese pedido, y sólo quien administra;
 *   - un enlace no puede llenar la aplicación de pedidos.
 *
 * Requiere una base descartable con las migraciones aplicadas. No toca el almacén: usa una
 * configuración inventada, porque firmar direcciones no sale a la red.
 */
import { randomUUID } from "node:crypto";

for (const [clave, valor] of Object.entries({ ALMACEN_S3_ENDPOINT: "https://almacen.example", ALMACEN_S3_BUCKET: "prueba", ALMACEN_S3_ACCESS_KEY_ID: "a", ALMACEN_S3_SECRET_ACCESS_KEY: "b", NEXT_PUBLIC_APP_URL: "https://app.example" })) process.env[clave] = valor;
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
const comun = runtimeSpec.roles.find((r) => !r.capabilities?.includes("manage_users")).key;
const marca = randomUUID().slice(0, 8);
async function persona(rol) {
  const [fila] = await sql("INSERT INTO app_user (auth_subject, email, display_name, role_key) VALUES ($1, $1, $2, $3) RETURNING id", [`${rol}-${marca}@prueba.example`, `Prueba ${rol}`, rol]);
  return { id: fila.id, name: rol, roleKey: rol, scopes: ["records:read", "records:write"], kind: "user" };
}
async function proceso(nombre) {
  const definicion = { proceso: `${nombre}-${marca}`, pide: { titulo: "Pedí", campos: [{ clave: "que", pregunta: "¿Qué?", tipo: "texto" }] } };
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
const pedir = (puerta, envio = randomUUID()) => cliente.hacerPedido(puerta, { que: "algo", _nombre: "Ana", _envio: envio });

const jefe = await persona(administra);
const otro = await persona(comun);
const a = await proceso("uno");
const b = await proceso("dos");
const itA = await iteracion(a.id);
const itB = await iteracion(b.id);
try {
  // El enlace.
  await rechaza("quien no administra no crea el enlace", motor.crearEnlace(otro, a.familia), /administra/);
  await motor.crearEnlace(jefe, a.familia);
  await motor.crearEnlace(jefe, a.familia);
  await motor.crearEnlace(jefe, b.familia);
  comprobar("crear dos veces deja un solo enlace vigente", (await sql("SELECT 1 FROM app_order_link WHERE proceso_id = $1", [a.id])).length === 1);
  comprobar("quien no administra no ve la dirección", (await motor.enlaceDelProceso(otro, a.id)) === null);
  const urlA = (await motor.enlaceDelProceso(jefe, a.id)).url;
  const puertaA = await cliente.abrirPuerta(token(urlA));
  const puertaB = await cliente.abrirPuerta(token((await motor.enlaceDelProceso(jefe, b.id)).url));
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
  comprobar("baja lo entregado", (await cliente.archivoDeLaPuerta(puertaA, 1, itA.archivos[0]))?.startsWith("https://almacen.example/"));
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
  comprobar("un proceso retirado cierra la puerta", (await cliente.abrirPuerta(token((await motor.enlaceDelProceso(jefe, b.id)).url))) === null);
  await motor.anularEnlace(jefe, a.familia);
  comprobar("anulado, no abre", (await cliente.abrirPuerta(token(urlA))) === null);
  comprobar("y una puerta ya abierta no recibe más", "errores" in await pedir(puertaA));
  await motor.crearEnlace(jefe, a.familia);
  const nueva = (await motor.enlaceDelProceso(jefe, a.id)).url;
  comprobar("el nuevo es otro, y el cliente vuelve a ver sus pedidos", nueva !== urlA && (await cliente.pedidosDeLaPuerta(await cliente.abrirPuerta(token(nueva)))).length === PEDIDOS_POR_DIA);
  const [{ total }] = await sql("SELECT count(*)::int AS total FROM app_audit_log WHERE record_id = $1 AND changes->>'source' = 'pedidos'", [a.id]);
  comprobar("todo lo que hizo el equipo quedó en la auditoría", total === 11, String(total));
} finally {
  await sql("DELETE FROM app_order_link WHERE proceso_id = ANY($1::uuid[])", [[a.id, b.id]]);
  await sql("DELETE FROM app_stored_file WHERE record_id = ANY($1::uuid[])", [[itA.id, itB.id]]);
  await sql("DELETE FROM iteracion WHERE id = ANY($1::uuid[])", [[itA.id, itB.id]]);
  await sql("DELETE FROM proceso WHERE id = ANY($1::uuid[])", [[a.id, b.id]]);
  await getPool().end();
}

if (fallos) {
  console.error(`\n${fallos} comprobación(es) fallaron.`);
  process.exit(1);
}
console.log("\nPedidos contra la base: todas las comprobaciones pasaron.");
