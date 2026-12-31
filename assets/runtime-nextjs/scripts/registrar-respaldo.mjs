/**
 * Anota que hay una copia de seguridad nueva. Lo corre el respaldo diario al final, cuando
 * la copia ya está guardada y comprobada: si algo falló antes, no se anota, y a las 48 horas
 * la aplicación le avisa a quien administra (`src/lib/respaldo.ts`).
 */
import pg from "pg";
import { databaseConfig } from "./db-connection.mjs";

const { Client } = pg;
const client = new Client(databaseConfig({ direct: true }));
await client.connect();
try {
  const { rows } = await client.query(
    // La copia es de toda la instalación: se anota en cada espacio, donde la mira quien administra.
    `INSERT INTO app_setting (space_id, namespace, key, value, updated_by, updated_by_agent, updated_at)
     SELECT id, 'respaldo', 'ultima',
             jsonb_build_object('hecha', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
             NULL, NULL, now()
       FROM app_space
     ON CONFLICT (space_id, namespace, key) DO UPDATE
       SET value = EXCLUDED.value, updated_by = NULL, updated_by_agent = NULL, updated_at = now()
     RETURNING value->>'hecha' AS hecha`,
  );
  console.log(`Respaldo anotado: ${rows[0].hecha}`);
} finally {
  await client.end();
}
