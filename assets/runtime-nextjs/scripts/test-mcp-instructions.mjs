/**
 * Pruebas de las instrucciones de servidor MCP.
 *
 * Importa el módulo real (`instructions-text.ts`, sin dependencias) con
 * --experimental-strip-types, así que una prueba que pasa dice algo del código que
 * corre, no de una copia.
 *
 * Lo que tiene que valer:
 *   - la base sale siempre, aunque la configuración esté vacía o mal formada;
 *   - cada rol recibe lo general más lo suyo, y nunca lo de otro rol;
 *   - un texto largo no rompe el límite;
 *   - con procesos, adjuntar las imágenes es parte de registrar, para todos;
 *   - sólo quien administra recibe los pasos para crear un proceso.
 */
import {
  LIMITE_INSTRUCCIONES,
  componerInstrucciones,
} from "../src/platform/mcp/instructions-text.ts";

let fallos = 0;
function comprobar(nombre, condicion, detalle = "") {
  if (condicion) {
    console.log(`  ok  ${nombre}`);
  } else {
    fallos += 1;
    console.error(`  FALLA  ${nombre}${detalle ? ` -- ${detalle}` : ""}`);
  }
}

const persona = {
  aplicacion: "Operación",
  descripcion: "Clientes y procesos",
  nombre: "Persona de prueba",
  rol: "colaborador",
  rolEtiqueta: "Colaborador",
  tipo: "user",
};
const agente = { ...persona, nombre: "Claude de la persona de prueba", tipo: "agent" };

for (const [nombre, valor] of [["sin configuración", null], ["número", 42], ["lista", ["x"]], ["texto vacío", "   "]]) {
  const salida = componerInstrucciones(persona, valor);
  comprobar(`base presente con ${nombre}`, salida.includes("«Operación»") && salida.includes("list_entities"));
}

comprobar("la persona sabe que escribe a su nombre", componerInstrucciones(persona, null).includes("registrado a tu nombre"));
comprobar(
  "el agente sabe que responde una persona",
  componerInstrucciones(agente, null).includes("persona que responde por esta credencial"),
);

const ID = "11111111-2222-3333-4444-555555555555";
comprobar(
  "la persona recibe su identificador",
  componerInstrucciones({ ...persona, persona: ID }, null).includes(`Tu identificador de persona es ${ID}`),
);
comprobar(
  "el agente recibe el de quien responde por él",
  componerInstrucciones({ ...agente, persona: ID }, null).includes(`La persona que responde por vos tiene el identificador ${ID}`),
);
comprobar(
  "sin persona no se inventa un identificador",
  !componerInstrucciones(agente, null).includes("identificador"),
);

const texto = componerInstrucciones(persona, "Empezá por mis pendientes.");
comprobar("un texto se envía a todos", texto.includes("Empezá por mis pendientes."));

const porRol = {
  general: "GENERAL",
  roles: { colaborador: "SOLO_COLABORADOR", director: "SOLO_DIRECTOR" },
};
const colaborador = componerInstrucciones(persona, porRol);
comprobar("el rol recibe lo general", colaborador.includes("GENERAL"));
comprobar("el rol recibe lo suyo", colaborador.includes("SOLO_COLABORADOR"));
comprobar("el rol no recibe lo de otro", !colaborador.includes("SOLO_DIRECTOR"));
const sinTexto = componerInstrucciones({ ...persona, rol: "socio" }, porRol);
comprobar("un rol sin texto propio recibe sólo lo general", sinTexto.includes("GENERAL") && !sinTexto.includes("SOLO_"));

const conMotor = componerInstrucciones({ ...persona, motorDeProcesos: true }, null);
comprobar("con procesos, manda a como_se_hace y a registrar_iteracion", conMotor.includes("como_se_hace") && conMotor.includes("registrar_iteracion") && !conMotor.includes("mis_pendientes"));
comprobar("con motor de procesos, dice cómo reutilizar y registrar lo que salió bien", conMotor.includes("como_se_hace") && conMotor.includes("registrar_iteracion"));
comprobar("sin motor, no nombra herramientas que no existen", !componerInstrucciones(persona, null).includes("como_se_hace"));

comprobar("con procesos, adjuntar las imágenes es parte de registrar", conMotor.includes("adjuntar_a_iteracion") && conMotor.includes("no un paso opcional"));
comprobar("sin conector de Dropbox, se pregunta a la persona", conMotor.includes("si no tenés conector, preguntale a la persona"));
comprobar("quien no administra no recibe los pasos para crear un proceso", !conMotor.includes("crear el proceso es esto"));
const administra = componerInstrucciones({ ...agente, motorDeProcesos: true, administraProcesos: true }, null);
const pasos = [
  "regenerá la pieza desde la skill",
  "Commit y push",
  "conector de Dropbox",
  "que esté en la carpeta sincronizada de esta máquina no alcanza",
  "nuevo_proceso y la ficha completa",
  "Adjuntá las láminas con adjuntar_a_iteracion",
  "iteraciones_de_proceso que la iteración aparece con sus imágenes",
];
for (const paso of pasos) comprobar(`quien administra recibe el paso «${paso}»`, administra.includes(paso));
const bloquePasos = administra.slice(administra.indexOf("crear el proceso es esto"));
const orden = pasos.map((paso) => bloquePasos.indexOf(paso));
comprobar("y en orden", orden[0] > 0 && orden.every((posicion, i) => i === 0 || posicion > orden[i - 1]), orden.join(", "));
comprobar("sin motor, administrar no agrega pasos de procesos", !componerInstrucciones({ ...agente, administraProcesos: true }, null).includes("nuevo_proceso"));

// Con almacén propio, a nadie se le pide Dropbox: lo producido se sube a la aplicación.
const conAlmacen = componerInstrucciones({ ...agente, motorDeProcesos: true, administraProcesos: true, almacen: true }, null);
comprobar("con almacén, se sube con subir_producido y se confirma", conAlmacen.includes("subir_producido") && conAlmacen.includes("confirmar_producido"));
comprobar("con almacén, no se pide el conector de Dropbox", !conAlmacen.includes("conector de Dropbox"), conAlmacen);
comprobar("con almacén, los pasos para crear un proceso también suben la pieza", conAlmacen.includes("Subí la pieza con subir_producido"));
comprobar("con almacén, las láminas subidas quedan como vista previa sin adjuntarlas",
  conAlmacen.includes("quedan solas como vista previa") && conAlmacen.includes("ya las dejó como vista previa"), conAlmacen);
comprobar("con almacén, adjuntar queda sólo para lo que no tiene imágenes",
  conAlmacen.includes("si lo producido no tiene imágenes (un video), adjuntá la portada"), conAlmacen);
comprobar("sin almacén, sigue el camino de Dropbox", componerInstrucciones({ ...agente, motorDeProcesos: true }, null).includes("conector de Dropbox"));

comprobar("con procesos, el estado de una iteración se puede cambiar", conMotor.includes("De una iteración sí podés cambiar el estado"));
comprobar("y la foto de cómo se hizo no", conMotor.includes("son la foto de esa vez y no se cambian"));
comprobar("crear sigue siendo sólo con registrar_iteracion", conMotor.includes("No crees procesos ni iteraciones con create_record"));

const conAviso = componerInstrucciones({ ...persona, aviso: "falta el respaldo." }, "general");
comprobar("un aviso va antes que todo lo demás", conAviso.indexOf("AVISO: falta el respaldo.") > 0
  && conAviso.indexOf("AVISO") < conAviso.indexOf("list_entities"));
comprobar("sin aviso no se menciona", !componerInstrucciones(persona, "general").includes("AVISO"));

const largo = componerInstrucciones(persona, "x".repeat(LIMITE_INSTRUCCIONES * 2));
comprobar("respeta el límite", largo.length <= LIMITE_INSTRUCCIONES, `largo ${largo.length}`);
comprobar("avisa que recortó", largo.endsWith("[Instrucciones recortadas: superan el límite de la plataforma.]"));

if (fallos) {
  console.error(`\n${fallos} prueba(s) fallaron.`);
  process.exit(1);
}
console.log("\nInstrucciones MCP: todas las pruebas pasaron.");
