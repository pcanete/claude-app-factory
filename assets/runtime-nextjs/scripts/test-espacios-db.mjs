/**
 * Dos organizaciones en la misma instalación, con las funciones que usa la aplicación.
 *
 * Requiere una base descartable con las migraciones aplicadas. Borra lo que crea.
 */
import { randomUUID } from "node:crypto";
import { getPool, sql, sqlSistema, transaccionSistema, withTransaction } from "@/lib/db";
import { runtimeSpec } from "@/lib/spec";
import { createManagedAgent } from "@/platform/mcp/admin";
import { emitirCredencial } from "@/platform/mcp/credencial";
import { authenticateAgentToken } from "@/platform/mcp/store";
import { executeIdempotentMutation } from "@/platform/mcp/mutations";
import { getSetting, setSetting } from "@/platform/settings/store";
import { enEspacio } from "@/platform/spaces/context";
import { administraInstalacion, crearEspacio, espacioTieneTitular } from "@/platform/spaces/store";
import { createManagedUser, deleteManagedUser, getManagedUser, getManagedUserForUpdate, listManagedUsers, updateManagedUser, userSummary } from "@/platform/users/store";

let fallos = 0;
const comprobar = (nombre, bien, detalle = "") => {
  if (bien) return console.log(`  ok  ${nombre}`);
  fallos += 1;
  console.error(`  FALLA  ${nombre}${detalle ? ` -- ${detalle}` : ""}`);
};
const rechaza = async (nombre, tarea, dice) => {
  try { await tarea(); comprobar(nombre, false, "no falló"); } catch (error) { comprobar(nombre, dice.test(error.message), error.message); }
};

const marca = randomUUID().slice(0, 8);
const correo = (quien) => `${quien}-${marca}@prueba.example`;
const administra = (runtimeSpec.roles.find((r) => r.capabilities?.includes("manage_users")) ?? runtimeSpec.roles[0]).key;
const comun = (runtimeSpec.roles.find((r) => r.key !== administra) ?? runtimeSpec.roles[0]).key;
const [quienCrea] = await sqlSistema("INSERT INTO app_user (auth_subject, email, display_name, role_key) VALUES ($1, $1, 'Quien instala', $2) RETURNING id", [correo("instala"), administra]);
const espacios = [];
try {
  await rechaza("sin espacio, la aplicación no consulta", () => sql("SELECT 1"), /./);
  await rechaza("un espacio con otra forma no llega a la base", async () => enEspacio("x'; DROP TABLE app_user; --", () => sql("SELECT 1")), /no es válido/);

  const crear = (letra, rolDeQuienCrea) => crearEspacio({ slug: `prueba-${letra}-${marca}`, name: `Prueba ${letra}`, titular: { email: correo(letra), displayName: `Titular ${letra}`, roleKey: administra }, creador: quienCrea.id, rolDeQuienCrea });
  const a = await crear("a", comun); espacios.push(a.id);
  const b = await crear("b", null); espacios.push(b.id);
  const enA = (tarea) => enEspacio(a.id, tarea);
  const enB = (tarea) => enEspacio(b.id, tarea);
  comprobar("cada espacio nace con su titular", await espacioTieneTitular(a.id) && await espacioTieneTitular(b.id));
  comprobar("quien lo crea entra sólo si lo dijo, y a la vista",
    (await enA(() => listManagedUsers())).some((p) => p.id === quienCrea.id && p.roleKey === comun)
    && !(await enB(() => listManagedUsers())).some((p) => p.id === quienCrea.id));
  comprobar("ser titular de uno no es administrar la instalación", !(await administraInstalacion(a.titular.id)));

  // Personas.
  const alta = (espacio, quien, rol = comun) => transaccionSistema((c) => createManagedUser(c, { email: correo(quien), displayName: quien, roleKey: rol, active: true }), espacio);
  const ana = await alta(a.id, "ana");
  comprobar("la misma persona en dos espacios es una sola", await alta(b.id, "ana", administra) === ana);
  comprobar("y en cada uno tiene su rol", (await enA(() => getManagedUser(ana))).roleKey === comun && (await enB(() => getManagedUser(ana))).roleKey === administra);
  comprobar("dos veces en el mismo no", await alta(a.id, "ana") === null);
  comprobar("la cuenta de personas es la de su espacio", (await enA(userSummary)).total === 3 && (await enB(userSummary)).total === 2);
  const cambiar = (espacio, id, datos) => transaccionSistema(async (c) => updateManagedUser(c, await getManagedUserForUpdate(c, id), datos), espacio);
  await rechaza("desde un espacio no se le cambia el correo a quien está en otro", () => cambiar(a.id, ana, { email: correo("otra"), displayName: "ana", roleKey: comun, active: true }), /CORREO_VERIFICADO/);
  await cambiar(a.id, ana, { email: correo("ana"), displayName: "Otra", roleKey: comun, active: false });
  const anaEnB = await enB(() => getManagedUser(ana));
  comprobar("desactivarla en uno no la toca en el otro, ni le cambia el correo", anaEnB.active && anaEnB.email === correo("ana") && !(await enA(() => getManagedUser(ana))).active);
  await transaccionSistema((c) => deleteManagedUser(c, ana), a.id);
  comprobar("sacarla de uno la deja en el otro", (await enA(() => getManagedUser(ana))) === null && (await enB(() => getManagedUser(ana)))?.id === ana);
  await transaccionSistema((c) => deleteManagedUser(c, b.titular.id), b.id);
  comprobar("al titular no se lo saca", (await enB(() => getManagedUser(b.titular.id)))?.owner === true);

  // El correo de quien ya entró es el que verificó: con el de otro recibiría sus espacios.
  const eva = await alta(a.id, "eva");
  await cambiar(a.id, eva, { email: correo("eva2"), displayName: "eva", roleKey: comun, active: true });
  comprobar("un correo mal cargado se corrige antes de que entre", (await enA(() => getManagedUser(eva))).email === correo("eva2"));
  await sqlSistema("UPDATE app_user SET auth_subject = $2 WHERE id = $1", [eva, `real-${marca}`]);
  await rechaza("y después de entrar no se cambia por el de otro", () => cambiar(a.id, eva, { email: correo("directora"), displayName: "eva", roleKey: comun, active: true }), /CORREO_VERIFICADO/);
  await sqlSistema("UPDATE app_user SET active = FALSE WHERE id = $1", [eva]);
  await sqlSistema("UPDATE app_membership SET active = FALSE WHERE user_id = $1", [eva]);
  await alta(b.id, "eva2");
  const suyos = await sqlSistema("SELECT space_id AS id FROM app_membership WHERE user_id = $1 AND active", [eva]);
  comprobar("quien fue desactivado en uno entra al que lo suma, y sólo a ése", (await enB(() => getManagedUser(eva))).active && suyos.length === 1 && suyos[0].id === b.id);

  // Configuración y conectores.
  const guardar = (valor) => withTransaction((c) => setSetting(c, { namespace: "prueba", key: "clave", value: valor }));
  await enA(() => guardar("a")); await enB(() => guardar("b")); await enA(() => guardar("a2"));
  comprobar("la misma configuración en cada uno con su valor", (await enA(() => getSetting("prueba", "clave"))).value === "a2" && (await enB(() => getSetting("prueba", "clave"))).value === "b");
  const clave = emitirCredencial(90);
  const agente = (persona) => withTransaction((c) => createManagedAgent(c, { name: "Agente", roleKey: comun, scopes: ["schema:read", "records:read"], tokenHash: persona.hash, expiresAt: clave.expiresAt, ownerUserId: persona.id, createdByUserId: persona.id }));
  await enA(() => agente({ id: a.titular.id, hash: clave.tokenHash }));
  await rechaza("no se le da un conector a alguien de otro espacio", () => enA(() => agente({ id: b.titular.id, hash: "f".repeat(64) })), /no existe/);
  comprobar("una credencial abre sólo su espacio", (await authenticateAgentToken(clave.token))?.spaceId === a.id);
  const escribir = () => executeIdempotentMutation({ agent: { id: quienCrea.id, kind: "user" }, toolName: "x", entityKey: "x", idempotencyKey: `misma-${marca}`, request: {}, execute: async () => ({ result: { ok: true } }) });
  comprobar("la misma clave de repetición en dos espacios son dos escrituras",
    !(await enA(escribir)).idempotent_replay && !(await enB(escribir)).idempotent_replay && (await enA(escribir)).idempotent_replay);

  // Muchas a la vez sobre las mismas conexiones: ninguna se queda con el espacio de la anterior.
  const vistas = await Promise.all(Array.from({ length: 60 }, (_, i) => (i % 2 ? enA : enB)(async () => (await getSetting("prueba", "clave")).value)));
  comprobar("sesenta consultas mezcladas, cada una ve lo suyo", vistas.every((v, i) => v === (i % 2 ? "a2" : "b")));
  await rechaza("una transacción que falla no deja la conexión en el espacio", () => enA(() => sql("SELECT 1/0")), /division/);
  const [{ rol }] = await sqlSistema("SELECT current_user AS rol");
  comprobar("y el sistema sigue siendo el sistema", rol !== "app_space_member");

  await sqlSistema("UPDATE app_membership SET active = FALSE, owner = FALSE WHERE user_id = $1", [a.titular.id]);
  comprobar("quien deja el espacio se lleva sus credenciales", (await authenticateAgentToken(clave.token)) === null);
} finally {
  const tablas = await sqlSistema("SELECT table_name AS t FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'space_id' AND table_name NOT IN ('app_membership', 'app_agent')");
  await sqlSistema("DELETE FROM app_agent_mutation WHERE space_id = ANY($1::uuid[])", [espacios]);
  for (const { t } of tablas) await sqlSistema(`DELETE FROM "${t}" WHERE space_id = ANY($1::uuid[])`, [espacios]);
  for (const t of ["app_agent", "app_membership"]) await sqlSistema(`DELETE FROM ${t} WHERE space_id = ANY($1::uuid[])`, [espacios]);
  await sqlSistema("DELETE FROM app_space WHERE id = ANY($1::uuid[])", [espacios]);
  await sqlSistema("DELETE FROM app_user WHERE email LIKE $1", [`%-${marca}@prueba.example`]);
  await getPool().end();
}
if (fallos) { console.error(`${fallos} fallas`); process.exit(1); }
console.log("Espacios: la aplicación separa.");
