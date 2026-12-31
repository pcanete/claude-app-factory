/**
 * Corre una prueba adentro del primer espacio de la base: `node … scripts/en-espacio.mjs <prueba>`.
 *
 * Las funciones de la aplicación sacan el espacio de la sesión, y una prueba no tiene sesión.
 */
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { sqlSistema } from "@/lib/db";
import { enEspacio } from "@/platform/spaces/context";

/** Una persona que pertenece al espacio, para las pruebas que necesitan a alguien que opere. */
globalThis.personaDePrueba = async ({ id = crypto.randomUUID(), email, nombre, rol }) => {
  await sqlSistema(
    "INSERT INTO app_user (id, auth_subject, email, display_name, role_key) VALUES ($1, $2, $3, $4, $5)",
    [id, `prueba:${id}`, email.toLowerCase(), nombre, rol],
  );
  await sqlSistema("INSERT INTO app_membership (space_id, user_id, role_key) SELECT id, $1, $2 FROM app_space ORDER BY created_at, id LIMIT 1", [id, rol]);
  return id;
};
globalThis.borrarPersonasDePrueba = (ids) => sqlSistema("DELETE FROM app_user WHERE id = ANY($1::uuid[])", [ids]);

const [espacio] = await sqlSistema("SELECT id FROM app_space ORDER BY created_at, id LIMIT 1");
await enEspacio(espacio.id, () => import(pathToFileURL(resolve(process.argv[2])).href));
