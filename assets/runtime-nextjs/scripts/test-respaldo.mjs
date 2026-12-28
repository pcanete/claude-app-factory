/**
 * El aviso de respaldo atrasado sale cuando falta y sólo cuando falta.
 *
 * Importa el módulo real (`lib/respaldo.ts`, sin dependencias) con
 * --experimental-strip-types. Un aviso que no sale deja un respaldo roto sin que nadie lo
 * note; uno que sale de más se deja de leer.
 */
import { HORAS_SIN_RESPALDO, respaldoAtrasado, textoDeRespaldoAtrasado } from "../src/lib/respaldo.ts";

let fallos = 0;
function comprobar(nombre, condicion, detalle = "") {
  if (condicion) console.log(`  ok  ${nombre}`);
  else {
    fallos += 1;
    console.error(`  FALLA  ${nombre}${detalle ? ` -- ${detalle}` : ""}`);
  }
}

const ahora = new Date("2026-12-28T12:00:00Z");
const hace = (horas) => ({ hecha: new Date(ahora.valueOf() - horas * 3_600_000).toISOString() });

comprobar("sin respaldo configurado no avisa", respaldoAtrasado(null, ahora) === null && respaldoAtrasado(undefined, ahora) === null);
comprobar("el de hoy no avisa", respaldoAtrasado(hace(1), ahora) === null);
comprobar("uno demorado por GitHub no avisa", respaldoAtrasado(hace(31), ahora) === null);
comprobar("justo en el límite todavía no", respaldoAtrasado(hace(HORAS_SIN_RESPALDO), ahora) === null);
comprobar("pasado el límite avisa", respaldoAtrasado(hace(HORAS_SIN_RESPALDO + 1), ahora) !== null);
comprobar("diez días roto avisa y dice de cuándo es la última",
  textoDeRespaldoAtrasado(respaldoAtrasado({ hecha: "2026-12-17T12:15:11Z" }, ahora)).includes("17 de diciembre de 2026"));
for (const [nombre, valor] of [["un texto", "ayer"], ["sin fecha", {}], ["una fecha ilegible", { hecha: "ayer" }]]) {
  comprobar(`una anotación ilegible (${nombre}) avisa`, respaldoAtrasado(valor, ahora)?.ultima === null);
}

if (fallos) {
  console.error(`\n${fallos} comprobación(es) fallaron.`);
  process.exit(1);
}
console.log("\nAviso de respaldo: todas las comprobaciones pasaron.");
