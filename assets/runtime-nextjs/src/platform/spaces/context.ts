import { AsyncLocalStorage } from "node:async_hooks";

/**
 * En qué espacio corre lo que se está haciendo.
 *
 * Una pantalla lo saca de la sesión (`lib/auth.ts`). Lo que entra sin sesión —el MCP, el enlace
 * de un cliente, un ticket de subida— averigua el espacio con su propia llave y corre adentro
 * de `enEspacio`. Si no hay ninguno, `lib/db.ts` no consulta: falla.
 */
const contexto = new AsyncLocalStorage<string>();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Un id de espacio que puede ir dentro de un SET, donde PostgreSQL no admite parámetros. */
export function idDeEspacio(valor: string) {
  if (!UUID.test(valor)) throw new Error("El espacio no es válido.");
  return valor.toLowerCase();
}

export function enEspacio<T>(espacio: string, tarea: () => Promise<T>): Promise<T> {
  return contexto.run(idDeEspacio(espacio), tarea);
}

export function espacioFijado(): string | null {
  return contexto.getStore() ?? null;
}
