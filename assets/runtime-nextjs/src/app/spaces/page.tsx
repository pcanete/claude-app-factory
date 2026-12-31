import { redirect } from "next/navigation";
import { crearEspacioAction } from "@/app/spaces/actions";
import { requireUser } from "@/lib/auth";
import { runtimeSpec } from "@/lib/spec";
import { administraInstalacion, listarEspacios } from "@/platform/spaces/store";

export const dynamic = "force-dynamic";

const errores: Record<string, string> = {
  datos: "Revisá los datos: falta alguno, o la dirección tiene algo más que minúsculas, números y guiones.",
  repetido: "Ya hay un espacio con esa dirección.",
};

/** Los espacios de la instalación. Se ve quién es el titular y cuánta gente hay, no lo que hay adentro. */
export default async function SpacesPage({ searchParams }: { searchParams: Promise<{ error?: string; creado?: string; invitacion?: string }> }) {
  const actor = await requireUser();
  if (!(await administraInstalacion(actor.id))) redirect("/forbidden");
  const [espacios, pedido] = await Promise.all([listarEspacios(), searchParams]);
  return (
    <>
      <div className="page-header">
        <div>
          <p className="eyebrow">Instalación</p>
          <h1>Espacios</h1>
          <p className="subtitle">Cada organización tiene el suyo, con su gente y sus datos. Ninguna ve a las demás.</p>
        </div>
      </div>
      {pedido.error && errores[pedido.error] && <div className="notice import-error">{errores[pedido.error]}</div>}
      {pedido.creado && (
        <div className={`notice ${pedido.invitacion === "failed" ? "warning" : "success"}`}>
          El espacio quedó creado.{" "}
          {pedido.invitacion === "sent" ? "La invitación salió por correo." : pedido.invitacion === "failed" ? "No se pudo enviar la invitación: se puede reintentar desde Usuarios, adentro del espacio." : "No se envió ninguna invitación."}
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead><tr><th>Espacio</th><th>Titular</th><th>Personas</th><th>Estado</th></tr></thead>
          <tbody>
            {espacios.map((espacio) => (
              <tr key={espacio.id}>
                <td><strong>{espacio.name}</strong><div className="table-secondary">{espacio.slug}</div></td>
                <td>{espacio.titular ?? "Sin titular"}</td>
                <td>{espacio.personas}</td>
                <td><span className={`user-status ${espacio.active ? "on" : "off"}`}>{espacio.active ? "Activo" : "Cerrado"}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section className="form-card spaces-new">
        <h2>Nuevo espacio</h2>
        <form action={crearEspacioAction}>
          <div className="form-grid">
            <label className="field"><span className="field-label">Nombre de la organización</span><input className="control" maxLength={120} name="name" required /></label>
            <label className="field"><span className="field-label">Dirección corta</span><input className="control" maxLength={40} name="slug" pattern="[a-z0-9][a-z0-9\-]+" placeholder="estudio-ejemplo" required /></label>
            <label className="field"><span className="field-label">Nombre del titular</span><input className="control" maxLength={120} name="display_name" required /></label>
            <label className="field"><span className="field-label">Correo del titular</span><input className="control" maxLength={254} name="email" required type="email" /></label>
            <label className="field">
              <span className="field-label">Vos en ese espacio</span>
              <select className="control" name="rol_propio">
                <option value="">No entro</option>
                {runtimeSpec.roles.map((rol) => <option key={rol.key} value={rol.key}>Entro como {rol.label}</option>)}
              </select>
              <span className="field-help">El titular te ve en Usuarios y te puede sacar cuando quiera.</span>
            </label>
            <label className="checkbox"><input name="invitar" type="checkbox" /> Mandarle la invitación por correo</label>
          </div>
          <div className="form-actions"><button className="button" type="submit">Crear espacio</button></div>
        </form>
      </section>
    </>
  );
}
