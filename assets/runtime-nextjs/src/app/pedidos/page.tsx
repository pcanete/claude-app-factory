import Link from "@/components/enlace";
import { notFound } from "next/navigation";
import { EstadoDePedidoBadge } from "@/components/estado-de-pedido";
import { hasPermission, requireUser } from "@/lib/auth";
import { USER_SCOPES } from "@/platform/mcp/store";
import { listarPedidos, pedidosDisponibles } from "@/platform/pedidos/motor";

export const dynamic = "force-dynamic";

const fecha = (valor: Date) => new Date(valor).toLocaleDateString("es-AR", { day: "numeric", month: "short", timeZone: "America/Argentina/Buenos_Aires" });
const ORDEN = ["en_revision", "recibido", "en_curso", "esperando_cliente", "entregado", "cancelado"];

/** Lo que pidieron los clientes: primero lo que espera al equipo. */
export default async function PedidosPage() {
  const user = await requireUser();
  if (!pedidosDisponibles() || !hasPermission(user, "proceso", "list")) notFound();
  const todos = await listarPedidos({ id: user.id, name: user.displayName, roleKey: user.roleKey, spaceId: user.spaceId, spaceName: user.spaceName, scopes: [...USER_SCOPES], kind: "user" }, { cerrados: true });
  const pedidos = [...todos].sort((a, b) => ORDEN.indexOf(a.estado) - ORDEN.indexOf(b.estado));
  return (
    <>
      <div className="page-header">
        <div>
          <p className="eyebrow">Trabajo</p>
          <h1>Pedidos</h1>
          <p className="subtitle">Lo que pidieron los clientes desde su enlace. Al cliente no le llega nada hasta que lo entregás.</p>
        </div>
      </div>
      {pedidos.length === 0 ? (
        <div className="empty">Todavía no hay pedidos. Se reciben por el enlace que se crea en la página de cada <Link className="record-link" href="/procesos">proceso</Link>.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Pedido</th><th>Estado</th><th>Proceso</th><th>Cliente</th><th>Lo tiene</th><th>Fecha</th></tr></thead>
            <tbody>
              {pedidos.map((p) => (
                <tr key={p.pedido}>
                  <td data-label="Pedido"><Link className="record-link" href={`/pedidos/${p.pedido}`}>{p.titulo}</Link> <span className="table-secondary">n.º {p.numero}</span></td>
                  <td data-label="Estado"><EstadoDePedidoBadge estado={p.estado} /></td>
                  <td data-label="Proceso">{p.proceso}</td>
                  <td data-label="Cliente">{p.cliente || "—"} <span className="table-secondary">{p.solicitante}</span></td>
                  <td data-label="Lo tiene">{p.lo_tiene ?? "—"}</td>
                  <td data-label="Fecha">{fecha(p.pedido_el)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
