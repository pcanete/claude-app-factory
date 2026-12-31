/**
 * Quién puede consultar la base sin espacio.
 *
 * `sqlSistema`, `transaccionSistema` y `getPool` ven toda la instalación. Cada archivo que los
 * usa está acá con su motivo: sumar otro hace fallar esta prueba, para que sea una decisión.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PERMITIDOS = {
  "lib/db.ts": "los define",
  "lib/auth.ts": "averigua quién entró y a qué espacios puede ir",
  "app/api/health/route.ts": "pregunta si la base responde, sin leer nada",
  "app/users/actions.ts": "personas y membresías, con el espacio de quien administra",
  "platform/users/store.ts": "personas y membresías, con el espacio en cada consulta",
  "platform/spaces/store.ts": "los espacios mismos, y de quién es una llave firmada",
  "platform/mcp/store.ts": "de quién es una credencial de agente",
  "platform/mcp/oauth.ts": "quién conectó un cliente y en qué espacio",
};
const usan = [];
(function recorrer(carpeta, relativo = "") {
  for (const e of readdirSync(carpeta, { withFileTypes: true })) {
    const ruta = relativo ? `${relativo}/${e.name}` : e.name;
    if (e.isDirectory()) recorrer(join(carpeta, e.name), ruta);
    else if (/\.tsx?$/.test(e.name) && /\b(sqlSistema|transaccionSistema|getPool)[(<]|import pg\b|import \{ (?!type)[^}]*\} from "pg"/.test(readFileSync(join(carpeta, e.name), "utf8"))) usan.push(ruta);
  }
})("src");
const sobran = usan.filter((archivo) => !(archivo in PERMITIDOS));
const faltan = Object.keys(PERMITIDOS).filter((archivo) => !usan.includes(archivo));
if (sobran.length) console.error(`Consultan la base sin espacio y no están en la lista: ${sobran.join(", ")}`);
if (faltan.length) console.error(`Están en la lista y ya no lo hacen: ${faltan.join(", ")}`);
if (sobran.length || faltan.length) process.exit(1);
console.log(`Sólo ${usan.length} archivos consultan la base sin espacio, y son los previstos.`);
