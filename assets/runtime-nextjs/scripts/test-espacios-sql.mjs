/**
 * La separación entre espacios, probada contra la base y sin la aplicación en el medio.
 *
 * Recorre todas las tablas que existan: una tabla nueva que quede sin proteger hace fallar esta
 * prueba aunque nadie haya escrito un caso para ella.
 *
 * Requiere una base descartable con las migraciones aplicadas. Todo se deshace al terminar.
 */
import pg from "pg";
import { databaseConfig } from "./db-connection.mjs";

const GLOBALES = ["app_migration", "app_role", "app_space", "app_membership", "app_user", "app_user_setting"];
const client = new pg.Client(databaseConfig({ direct: true }));
await client.connect();
let fallos = 0;
const comprobar = (nombre, bien, detalle = "") => {
  if (bien) return console.log(`  ok  ${nombre}`);
  fallos += 1;
  console.error(`  FALLA  ${nombre}${detalle ? ` -- ${detalle}` : ""}`);
};
const q = async (texto, valores) => (await client.query(texto, valores)).rows;
let punto = 0;
async function rechaza(nombre, texto, valores, dice) {
  const sp = `p${punto += 1}`;
  await q(`SAVEPOINT ${sp}`);
  let mensaje = null;
  try { await q(texto, valores); } catch (error) { mensaje = error.message; }
  await q(`ROLLBACK TO ${sp}`);
  comprobar(nombre, mensaje !== null && dice.test(mensaje), mensaje ?? "no falló");
}
const entrar = async (espacio) => { await q("SET LOCAL ROLE app_space_member"); await q("SELECT set_config('app.space', $1, true)", [espacio ?? ""]); };
const salir = async () => { await q("RESET ROLE"); await q("SELECT set_config('app.space', '', true)"); };

try {
  await q("BEGIN");
  const tablas = (await q("SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).map((f) => f.t);
  const propias = tablas.filter((t) => !GLOBALES.includes(t));

  const sinRegla = [];
  for (const t of propias) {
    const [e] = await q(`SELECT c.relrowsecurity AS rls,
        (SELECT count(*)::int FROM pg_policies p WHERE p.tablename = $1 AND 'app_space_member' = ANY (p.roles)) AS politicas,
        EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'space_id' AND a.attnotnull) AS columna
      FROM pg_class c WHERE c.oid = format('public.%I', $1::text)::regclass`, [t]);
    if (!e.rls || e.politicas !== 1 || !e.columna) sinRegla.push(t);
  }
  comprobar(`las ${propias.length} tablas con datos están separadas`, sinRegla.length === 0, sinRegla.join(", "));
  const [rol] = await q("SELECT rolsuper OR rolbypassrls OR rolcanlogin AS poder FROM pg_roles WHERE rolname = 'app_space_member'");
  comprobar("el rol de los espacios no puede saltearse la regla ni iniciar sesión", rol.poder === false);

  const [a] = await q("INSERT INTO app_space (slug, name) VALUES ('prueba-a', 'A') RETURNING id");
  const [b] = await q("INSERT INTO app_space (slug, name) VALUES ('prueba-b', 'B') RETURNING id");
  const [{ key: rolKey }] = await q("SELECT key FROM app_role ORDER BY key LIMIT 1");
  const persona = async (mail) => (await q("INSERT INTO app_user (auth_subject, email, display_name, role_key) VALUES ($1, $1, $1, $2) RETURNING id", [mail, rolKey]))[0].id;
  const [ana, beto, dos] = [await persona("ana@prueba.example"), await persona("beto@prueba.example"), await persona("dos@prueba.example")];
  for (const [e, u] of [[a.id, ana], [b.id, beto], [a.id, dos], [b.id, dos]]) await q("INSERT INTO app_membership (space_id, user_id, role_key) VALUES ($1, $2, $3)", [e, u, rolKey]);

  await rechaza("con varios espacios, escribir sin decir en cuál falla", "INSERT INTO app_audit_log (entity_key, action) VALUES ('x', 'create')", [], /null value|not-null/i);

  await entrar(a.id);
  await q("INSERT INTO app_setting (namespace, key, value) VALUES ('prueba', 'k', '\"de A\"')");
  await q("INSERT INTO app_agent (name, token_hash, role_key, owner_user_id) VALUES ('Agente', $1, $2, $3)", ["a".repeat(64), rolKey, ana]);
  const [agenteA] = await q("SELECT id FROM app_agent");
  await rechaza("desde A no se escribe en B", "INSERT INTO app_setting (space_id, namespace, key, value) VALUES ($1, 'prueba', 'z', '1')", [b.id], /row-level security/i);
  await rechaza("una fila no se muda de espacio", "UPDATE app_setting SET space_id = $1", [b.id], /no cambia de espacio|row-level security/i);
  await rechaza("desde adentro no se crean membresías", "INSERT INTO app_membership (space_id, user_id, role_key) VALUES ($1, $2, $3)", [a.id, beto, rolKey], /permission denied/i);
  await rechaza("ni se cambian personas", "UPDATE app_user SET display_name = 'x'", [], /permission denied/i);
  const gente = (await q("SELECT id FROM app_user")).map((f) => f.id).sort();
  comprobar("A ve a su gente y a nadie más", JSON.stringify(gente) === JSON.stringify([ana, dos].sort()));
  comprobar("A no sabe qué otros espacios existen", (await q("SELECT id FROM app_space")).length === 1 && (await q("SELECT 1 FROM app_membership")).length === 2);

  await entrar(b.id);
  await q("INSERT INTO app_setting (namespace, key, value) VALUES ('prueba', 'k', '\"de B\"')");
  comprobar("la misma clave convive en los dos", (await q("SELECT value FROM app_setting WHERE namespace = 'prueba'")).map((f) => f.value).join() === "de B");
  comprobar("actualizar y borrar desde B no toca lo de A",
    (await client.query("UPDATE app_agent SET name = 'x' WHERE id = $1", [agenteA.id])).rowCount === 0
    && (await client.query("DELETE FROM app_agent WHERE id = $1", [agenteA.id])).rowCount === 0);
  await rechaza("B no puede apuntar a un registro de A aunque sepa su id",
    "INSERT INTO app_agent_event (agent_id, tool_name, status) VALUES ($1, 'x', 'running')", [agenteA.id], /registro relacionado no existe/i);

  await entrar(null);
  const visibles = [];
  for (const t of propias) if ((await q(`SELECT 1 FROM "${t}" LIMIT 1`)).length) visibles.push(t);
  comprobar("sin espacio puesto no se ve nada, en ninguna tabla", visibles.length === 0, visibles.join(", "));
  await rechaza("el historial de migraciones no se lee desde un espacio", "SELECT * FROM app_migration", [], /permission denied/i);

  await salir();
  await q("CREATE TABLE prueba_nueva (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), codigo text UNIQUE, otra uuid REFERENCES prueba_nueva(id))");
  await q("SELECT app_space_protect_all()");
  await entrar(a.id);
  const [nueva] = await q("INSERT INTO prueba_nueva (codigo) VALUES ('1') RETURNING id");
  await entrar(b.id);
  comprobar("una tabla nueva nace separada", (await q("SELECT 1 FROM prueba_nueva")).length === 0);
  await q("INSERT INTO prueba_nueva (codigo) VALUES ('1')");
  comprobar("y su «único» es por espacio", (await q("SELECT 1 FROM prueba_nueva")).length === 1);
  await rechaza("y sus relaciones no cruzan", "INSERT INTO prueba_nueva (codigo, otra) VALUES ('2', $1)", [nueva.id], /registro relacionado no existe/i);
} finally {
  await client.query("ROLLBACK").catch(() => undefined);
  await client.end();
}
if (fallos) { console.error(`${fallos} fallas`); process.exit(1); }
console.log("Espacios: la base separa.");
