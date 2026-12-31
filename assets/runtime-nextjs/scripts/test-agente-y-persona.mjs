/**
 * Un agente nunca puede más que su persona, y un espacio no ve el vocabulario de otro.
 *
 * Prueba el módulo real con la matriz de permisos de esta aplicación: para cada par de roles,
 * cada entidad y cada acción, un agente puede exactamente lo que pueden los dos roles.
 */
import { generatedPermissions } from "../src/generated/permissions.ts";
import { agentEntities, agentHasPermission, requireAgentPermission } from "../src/platform/mcp/access.ts";
import { connectionEnvVar, connectionSlug, nombreCorto } from "../src/platform/mcp/connection.ts";
import { entityForSpace, runtimeSpec } from "../src/lib/spec.ts";

let fallos = 0;
let total = 0;
function comprobar(nombre, condicion) {
  total += 1;
  if (condicion) return;
  fallos += 1;
  console.error(`  FALLA  ${nombre}`);
}

const scopes = ["schema:read", "records:read", "records:write", "records:delete"];
const agente = (roleKey, ownerRoleKey, extra = {}) => ({
  id: "a", name: "a", roleKey, ownerRoleKey, ownerUserId: "p", spaceId: "e", spaceName: "E", spaceSlug: "uno", scopes, kind: "agent", ...extra,
});
const puede = (rol, entidad, accion) => generatedPermissions[entidad]?.[rol]?.includes(accion) ?? false;
const roles = runtimeSpec.roles.map((rol) => rol.key);
let recortes = 0;

for (const rol of roles) {
  for (const dueno of roles) {
    for (const { key } of runtimeSpec.entities) {
      for (const accion of ["list", "read", "create", "update", "delete"]) {
        const esperado = puede(rol, key, accion) && puede(dueno, key, accion);
        if (puede(rol, key, accion) && !esperado) recortes += 1;
        comprobar(`agente ${rol} de ${dueno}: ${accion} ${key}`, agentHasPermission(agente(rol, dueno), key, accion) === esperado);
        let paso = true;
        try { requireAgentPermission(agente(rol, dueno), key, accion); } catch { paso = false; }
        comprobar(`exigir ${rol} de ${dueno}: ${accion} ${key}`, paso === esperado);
      }
    }
    comprobar(
      `entidades visibles de ${rol} de ${dueno}`,
      agentEntities(agente(rol, dueno)).every((entidad) => puede(dueno, entidad.key, "list")),
    );
  }
  comprobar(`una persona con rol ${rol} opera con el suyo`, runtimeSpec.entities.every(({ key }) =>
    agentHasPermission(agente(rol, null, { kind: "user" }), key, "read") === puede(rol, key, "read")));
}
comprobar("la matriz tiene roles distintos: si no, esto no prueba nada", recortes > 0);

const entidad = {
  key: "x", label: "X", label_plural: "X", title_field: "nombre", permissions: {},
  fields: [
    { key: "nombre", label: "Nombre", type: "text" },
    { key: "de_uno", label: "De uno", type: "text", spaces: ["uno"] },
    { key: "tipo", label: "Tipo", type: "enum", options: [{ key: "a", label: "A", spaces: ["uno"] }, { key: "otro", label: "Otro" }] },
  ],
};
const claves = (vista) => vista.fields.map((campo) => campo.key).join();
const opciones = (vista) => vista.fields.find((campo) => campo.key === "tipo").options.map((opcion) => opcion.key).join();
comprobar("el espacio dueño ve todo", claves(entityForSpace(entidad, "uno")) === "nombre,de_uno,tipo" && opciones(entityForSpace(entidad, "uno")) === "a,otro");
comprobar("otro espacio no ve el campo ni la opción", claves(entityForSpace(entidad, "dos")) === "nombre,tipo" && opciones(entityForSpace(entidad, "dos")) === "otro");
comprobar("sin saber el espacio, tampoco", claves(entityForSpace(entidad, undefined)) === "nombre,tipo");
comprobar("la definición original no se toca", claves(entidad) === "nombre,de_uno,tipo" && opciones(entidad) === "a,otro");
const comun = { ...entidad, fields: [entidad.fields[0]] };
comprobar("sin marcas, es la misma entidad", entityForSpace(comun, "dos") === comun);

const clave = runtimeSpec.app.key.replace(/_/g, "-");
comprobar("el primer espacio conserva el nombre de conexión de siempre", connectionSlug("Mi Agénte") === `${clave}-mi-agente`);
comprobar("otro espacio lleva el suyo, sin la clave interna", connectionSlug("Mi Agénte", "dos") === `${nombreCorto()}-dos-mi-agente`);
comprobar("la variable sale del mismo nombre", connectionEnvVar("x", "dos").endsWith("_DOS_X_TOKEN"));

console.log(`${total - fallos} de ${total} bien`);
if (fallos) process.exit(1);
