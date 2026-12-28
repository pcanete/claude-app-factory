import Link from "@/components/enlace";
import type { procesosDelRegistro } from "@/platform/processes/engine";

type Procesos = NonNullable<Awaited<ReturnType<typeof procesosDelRegistro>>>;

const fecha = (valor: unknown) => (valor
  ? new Date(valor as string | Date).toLocaleDateString("es-AR", { day: "numeric", month: "short", year: "numeric" })
  : "");

/** Los procesos de un registro (un cliente, un área) en su ficha: cuáles son y qué se hizo con cada uno. */
export function ProcesosDelRegistro({ procesos, nuevoHref }: { procesos: Procesos; nuevoHref: string | null }) {
  return (
    <section className="record-timeline">
      <div className="record-section-head">
        <h2 className="record-section-title">Procesos <span className="group-count">{procesos.length}</span></h2>
        {nuevoHref && <Link className="button secondary small" href={nuevoHref}>Nuevo proceso</Link>}
      </div>
      {procesos.length ? (
        <ol className="timeline">
          {procesos.map((proceso) => (
            <li className="timeline-item" key={proceso.familia}>
              <div className="timeline-head">
                {proceso.retirado && <span className="badge warn">Retirado</span>}
                <Link className="record-link" href={`/procesos/${proceso.familia}`}>{proceso.nombre}</Link>
                <span className="timeline-meta">
                  {proceso.iteraciones === 1 ? "1 iteración" : `${proceso.iteraciones} iteraciones`}
                  {proceso.ultima ? ` · última ${fecha(proceso.ultima)}` : ""}
                </span>
              </div>
              {proceso.ultimas.length > 0 && (
                <ul className="process-recent">
                  {proceso.ultimas.map((it) => (
                    <li key={it.id}>
                      <Link className="record-link" href={`/records/iteracion/${it.id}`}>{it.titulo}</Link> <span className="timeline-meta">{fecha(it.fecha)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      ) : <p className="table-secondary">Todavía no hay procesos.</p>}
    </section>
  );
}
