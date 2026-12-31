import Link from "@/components/enlace";
import { notFound } from "next/navigation";
import { Copiar } from "@/components/copiar";
import { EstadoDePedidoBadge } from "@/components/estado-de-pedido";
import { canDeliverOrders, hasPermission, requireUser } from "@/lib/auth";
import { USER_SCOPES } from "@/platform/mcp/store";
import { leerPedido, pedidosDisponibles } from "@/platform/pedidos/motor";
import {
  cancelarPedidoAction,
  entregarPedidoAction,
  preguntarAlClienteAction,
  rehacerPedidoAction,
  tomarPedidoAction,
} from "../actions";

export const dynamic = "force-dynamic";

const momento = (valor: Date) => new Date(valor).toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });

/** Un pedido entero: lo que pidió el cliente, la conversación y, si está para revisar, lo que se le va a entregar. */
export default async function PedidoPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  if (!pedidosDisponibles() || !hasPermission(user, "proceso", "read")) notFound();
  const [{ id }, consulta] = await Promise.all([params, searchParams]);
  let p: Awaited<ReturnType<typeof leerPedido>>;
  try {
    p = await leerPedido({ id: user.id, name: user.displayName, roleKey: user.roleKey, spaceId: user.spaceId, spaceName: user.spaceName, scopes: [...USER_SCOPES], kind: "user" }, id);
  } catch {
    notFound();
  }
  const entrega = canDeliverOrders(user);
  const nombreDe = new Map(p.archivos_del_cliente.map((a) => [a.id, a.nombre]));
  const delCliente = (id: string) => `/pedidos/${p.pedido}/archivo/${id}`;
  const abierto = p.estado !== "entregado" && p.estado !== "cancelado";
  const pedirselo = `Hacé el pedido n.º ${p.numero} de «${p.proceso}» (${p.pedido}).`;
  const elegidos = new Set(p.propuesta?.archivos ?? []);
  const oculto = <input name="pedido" type="hidden" value={p.pedido} />;
  return (
    <>
      <div className="page-header">
        <div>
          <p className="eyebrow"><Link className="record-link" href="/pedidos">Pedidos</Link> · <Link className="record-link" href={`/procesos/${p.familia}`}>{p.proceso}</Link></p>
          <h1>{p.titulo}</h1>
          <p className="subtitle"><EstadoDePedidoBadge estado={p.estado} /> N.º {p.numero} · lo pidió {p.solicitante}{p.cliente ? `, de ${p.cliente}` : ""}, {momento(p.pedido_el)}{p.lo_tiene ? ` · lo tiene ${p.lo_tiene}` : ""}</p>
        </div>
        {p.estado === "recibido" && (
          <div className="header-actions"><form action={tomarPedidoAction}>{oculto}<button className="button secondary" type="submit">Tomarlo</button></form></div>
        )}
      </div>
      {typeof consulta.hecho === "string" && <div className="notice success">{consulta.hecho}</div>}
      {typeof consulta.error === "string" && <div className="notice error">{consulta.error}</div>}

      {(p.estado === "recibido" || p.estado === "en_curso") && (
        <div className="sheet-ask">
          <span><span className="table-secondary">Pedíselo a tu IA:</span> <code>{pedirselo}</code></span>
          <Copiar texto={pedirselo} />
        </div>
      )}

      {p.estado === "en_revision" && (
        <section className="work-section">
          <h2>Para revisar</h2>
          <p className="subtitle">Esto es lo que va a recibir el cliente. Sacá lo que no va y corregí el texto. {p.iteracion && <Link className="record-link" href={`/records/iteracion/${p.iteracion}`}>Ver cómo se hizo</Link>}</p>
          <form action={entregarPedidoAction} className="form-card">
            {oculto}
            <div className="order-files">
              {[...p.archivos].sort((a, b) => Number(elegidos.has(b.id)) - Number(elegidos.has(a.id))).map((archivo) => (
                <label className="order-file" key={archivo.id}>
                  {archivo.tipo.startsWith("image/")
                    // eslint-disable-next-line @next/next/no-img-element -- archivo privado, servido con permisos
                    ? <img alt="" loading="lazy" src={`/producido/${archivo.id}`} />
                    : <a className="record-link" href={`/producido/${archivo.id}`}>Bajar para mirar</a>}
                  <span><input defaultChecked={elegidos.has(archivo.id)} name="archivo" type="checkbox" value={archivo.id} /> {archivo.nombre}</span>
                </label>
              ))}
            </div>
            <label className="field full">
              <span className="field-label">Texto para el cliente</span>
              <textarea className="control" defaultValue={p.propuesta?.texto ?? ""} maxLength={8000} name="texto" rows={10} />
            </label>
            {entrega
              ? <div className="form-actions"><button className="button" type="submit">Entregar al cliente</button></div>
              : <p className="field-help">Lo entrega alguien con permiso para entregar pedidos.</p>}
          </form>
          {entrega && (
            <form action={rehacerPedidoAction} className="form-card order-action">
              {oculto}
              <label className="field full"><span className="field-label">¿Hay que cambiar algo antes?</span>
                <textarea className="control" name="nota" placeholder="La lámina 3 tiene el precio viejo…" required rows={3} />
                <span className="field-help">Vuelve a preparación con tu nota. El cliente no se entera.</span></label>
              <div className="form-actions"><button className="button secondary" type="submit">Devolver para cambiar</button></div>
            </form>
          )}
        </section>
      )}

      {p.entrega && p.estado !== "en_revision" && (
        <section className="work-section">
          <h2>{p.estado === "entregado" ? "Entregado" : "Lo último que se entregó"}</h2>
          <div className="order-files">
            {p.entregados.map((archivo) => (
              <a className="order-file" href={`/producido/${archivo.id}`} key={archivo.id}>
                {/* eslint-disable-next-line @next/next/no-img-element -- archivo privado, servido con permisos */}
                {archivo.tipo.startsWith("image/") && <img alt="" loading="lazy" src={`/producido/${archivo.id}`} />}
                <span>{archivo.nombre}</span>
              </a>
            ))}
          </div>
          {p.entrega.texto && <p className="order-text">{p.entrega.texto}</p>}
        </section>
      )}

      <section className="work-section">
        <h2>Lo que pidió</h2>
        <ul className="case-list">
          {p.datos.map((dato) => (
            <li key={dato.clave}><span className="table-secondary">{dato.pregunta}</span> {/^https:\/\//.test(dato.valor)
              ? <a className="record-link" href={dato.valor} rel="noreferrer" target="_blank">{dato.valor}</a>
              : <span className="order-text">{dato.valor}</span>}</li>
          ))}
        </ul>
        {p.archivos_del_cliente.length > 0 && (
          <>
            <p className="subtitle">Los archivos que mandó</p>
            <div className="order-files">
              {p.archivos_del_cliente.map((archivo) => (
                <a className="order-file" href={delCliente(archivo.id)} key={archivo.id}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- archivo privado, servido con permisos */}
                  {/^image\/(jpeg|png|webp|gif|avif|svg)/.test(archivo.tipo) && <img alt="" loading="lazy" src={delCliente(archivo.id)} />}
                  <span>{archivo.nombre}<span className="table-secondary"> {archivo.pregunta ?? "en un mensaje"}</span></span>
                </a>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="work-section">
        <h2>Conversación</h2>
        {p.mensajes.length === 0 ? <div className="empty compact">Sin mensajes.</div> : (
          <ul className="case-list">
            {p.mensajes.map((m, i) => (
              <li key={i}><strong>{m.quien}</strong> <span className="table-secondary">{momento(m.fecha)}{m.de === "interno" ? " · nota interna, el cliente no la ve" : ""}</span>
                <span className="order-text">{m.texto}</span>
                {m.archivos.map((id) => <a className="record-link" href={delCliente(id)} key={id}>{nombreDe.get(id)} </a>)}</li>
            ))}
          </ul>
        )}
        {entrega && abierto && (
          <form action={preguntarAlClienteAction} className="form-card order-action">
            {oculto}
            <label className="field full"><span className="field-label">Preguntarle algo al cliente</span>
              <textarea className="control" name="pregunta" required rows={3} />
              <span className="field-help">Lo lee en su enlace, y el pedido queda esperando su respuesta. La aplicación no manda correos: avisale.</span></label>
            <div className="form-actions"><button className="button secondary" type="submit">Enviar la pregunta</button></div>
          </form>
        )}
        {entrega && abierto && (
          <details className="case-cancel order-action">
            <summary>Cancelar el pedido</summary>
            <form action={cancelarPedidoAction}>
              {oculto}
              <label className="field full"><span className="field-label">Por qué, dicho para el cliente</span><textarea className="control" name="motivo" required rows={2} /></label>
              <button className="button danger" type="submit">Cancelar el pedido</button>
            </form>
          </details>
        )}
      </section>
    </>
  );
}
