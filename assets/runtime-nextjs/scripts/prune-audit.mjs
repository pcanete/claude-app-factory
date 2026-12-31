/**
 * Vence la auditoría vieja.
 *
 * El registro de auditoría crece con cada escritura y nunca se achica solo. La salida
 * no es dejar que un administrador borre lo que le moleste --un registro que se puede
 * recortar deja de servir como evidencia justo cuando más importa-- sino una regla
 * pareja: todo lo anterior a la ventana de retención se va, sin elegir qué.
 *
 * La ventana se lee de la configuración del sistema (`auditoria.retencion_dias`), así
 * que cambiarla es a su vez un cambio auditado. El piso de 30 días es deliberado: por
 * debajo de eso la auditoría no alcanza para investigar nada.
 *
 * Pensado para correr en el respaldo diario, después del volcado: primero se guarda,
 * después se borra.
 */
import pg from "pg";
import { databaseConfig } from "./db-connection.mjs";

const { Client } = pg;
const POR_DEFECTO = 365;
const MINIMO = 30;
const MAXIMO = 3650;

const client = new Client(databaseConfig({ direct: true }));
await client.connect();

try {
  // Cada espacio tiene su auditoría y decide cuánto la guarda.
  const espacios = await client.query("SELECT id, name FROM app_space ORDER BY created_at, id");
  for (const espacio of espacios.rows) {
    const configurada = await client.query(
      "SELECT value FROM app_setting WHERE namespace = 'auditoria' AND key = 'retencion_dias' AND space_id = $1",
      [espacio.id],
    );
    const crudo = configurada.rows[0]?.value;
    const dias = Number.isInteger(crudo) ? crudo : POR_DEFECTO;

    // Lo que configuró un espacio no puede frenar a los demás, ni al respaldo: ante la duda no
    // se borra nada suyo y se avisa.
    if (dias < MINIMO || dias > MAXIMO) {
      console.warn(`::warning::Espacio ${espacio.id}: la retención configurada no es válida (entre ${MINIMO} y ${MAXIMO} días). No se venció nada.`);
      continue;
    }

    const anteriores = await client.query("SELECT count(*)::int AS total FROM app_audit_log WHERE space_id = $1", [espacio.id]);
    const eventosAntes = await client.query("SELECT count(*)::int AS total FROM app_agent_event WHERE space_id = $1", [espacio.id]);
    const borrados = await client.query(
      `WITH borrados AS (
         DELETE FROM app_audit_log
          WHERE created_at < now() - ($1 || ' days')::interval AND space_id = $2
          RETURNING 1
       )
       SELECT count(*)::int AS eliminados FROM borrados`,
      [String(dias), espacio.id],
    );

    // La actividad de agentes crece más rápido que la auditoría --una fila por llamada
    // MCP-- así que vencerla con la misma ventana es parte del mismo problema. Va
    // después: la auditoría referencia estos eventos, y aunque la clave foránea los
    // desvincula sola, conviene que el orden sea el mismo que el de la dependencia.
    const eventosBorrados = await client.query(
      `WITH borrados AS (
         DELETE FROM app_agent_event
          WHERE started_at < now() - ($1 || ' days')::interval AND space_id = $2
          RETURNING 1
       )
       SELECT count(*)::int AS eliminados FROM borrados`,
      [String(dias), espacio.id],
    );

    const eliminados = borrados.rows[0].eliminados;
    const quedan = anteriores.rows[0].total - eliminados;
    const eventosEliminados = eventosBorrados.rows[0].eliminados;
    const eventosQuedan = eventosAntes.rows[0].total - eventosEliminados;
    console.log(
      `${espacio.name}: retención de ${dias} días.`,
      `
    Auditoría: se vencieron ${eliminados}, quedan ${quedan}.`,
      `
    Actividad de agentes: se vencieron ${eventosEliminados}, quedan ${eventosQuedan}.`,
    );
  }
} finally {
  await client.end();
}
