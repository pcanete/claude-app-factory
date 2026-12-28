import { canManageUsers, getCurrentUser } from "@/lib/auth";
import { CLAVE_RESPALDO, NAMESPACE_RESPALDO, respaldoAtrasado, textoDeRespaldoAtrasado } from "@/lib/respaldo";
import { runtimeSpec } from "@/lib/spec";
import { getSetting } from "@/platform/settings/store";

/**
 * El respaldo que deja de hacerse no lo nota nadie hasta que hace falta. Quien administra lo
 * ve arriba de cualquier página, hasta que vuelva a haber una copia comprobada.
 */
export async function AvisoDeRespaldo() {
  const user = await getCurrentUser();
  if (!user || !canManageUsers(user)) return null;
  // Un aviso que no se puede calcular no tiene que voltear la página.
  const guardado = await getSetting(NAMESPACE_RESPALDO, CLAVE_RESPALDO).catch(() => null);
  const atraso = respaldoAtrasado(guardado?.value);
  if (!atraso) return null;
  return (
    <div className="notice error" role="alert">
      <strong>Falta el respaldo.</strong> {textoDeRespaldoAtrasado(atraso, runtimeSpec.app.locale)} Revisá el flujo «Database backup» del repositorio.
    </div>
  );
}
