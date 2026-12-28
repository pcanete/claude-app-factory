/**
 * Cuándo hay que avisar que falta el respaldo.
 *
 * El flujo diario anota cada copia ya guardada y comprobada en la configuración
 * (`respaldo` / `ultima`, con `scripts/registrar-respaldo.mjs`). Un respaldo que falla no
 * hace ruido: deja de anotarse, y eso es lo que se mira acá. Sin ninguna anotación no se
 * avisa: la aplicación todavía no tiene el respaldo configurado, y eso lo dice su puesta en
 * marcha, no un cartel en cada página.
 *
 * Sin dependencias a propósito: `scripts/test-respaldo.mjs` prueba este mismo archivo.
 */
export const NAMESPACE_RESPALDO = "respaldo";
export const CLAVE_RESPALDO = "ultima";

/** Corre una vez por día, y GitHub lo demora horas: con menos margen avisaría sin motivo. */
export const HORAS_SIN_RESPALDO = 48;

export type RespaldoAtrasado = { ultima: Date | null };

/** Null si está al día o si nunca se anotó uno. Una anotación ilegible cuenta como atraso. */
export function respaldoAtrasado(valor: unknown, ahora: Date = new Date()): RespaldoAtrasado | null {
  if (valor === null || valor === undefined) return null;
  const hecha = typeof valor === "object" ? (valor as { hecha?: unknown }).hecha : null;
  const fecha = typeof hecha === "string" ? new Date(hecha) : null;
  if (!fecha || Number.isNaN(fecha.valueOf())) return { ultima: null };
  return ahora.valueOf() - fecha.valueOf() > HORAS_SIN_RESPALDO * 3_600_000 ? { ultima: fecha } : null;
}

export function textoDeRespaldoAtrasado(atraso: RespaldoAtrasado, locale = "es-AR") {
  return atraso.ultima
    ? `La última copia de seguridad comprobada es del ${atraso.ultima.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" })}. Tendría que haber una por día.`
    : "No se puede saber de cuándo es la última copia de seguridad.";
}
