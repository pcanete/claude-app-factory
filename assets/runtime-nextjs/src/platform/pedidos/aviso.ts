/** «Carrusel: 2 sin tomar y 1 para revisar». Vacío si no hay nada que esperar del equipo. */
export function textoDePedidosPorAtender(cuentas: ReadonlyArray<{ proceso: string; recibidos: number; en_revision: number }>) {
  return cuentas
    .map((c) => ({ proceso: c.proceso, partes: [c.recibidos && `${c.recibidos} sin tomar`, c.en_revision && `${c.en_revision} para revisar`].filter(Boolean) }))
    .filter((c) => c.partes.length)
    .map((c) => `${c.proceso}: ${c.partes.join(" y ")}`)
    .join("; ");
}
