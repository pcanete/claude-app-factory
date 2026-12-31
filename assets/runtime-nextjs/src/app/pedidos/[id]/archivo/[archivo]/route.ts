import { getCurrentUser, hasPermission } from "@/lib/auth";
import { USER_SCOPES } from "@/platform/mcp/store";
import { bajarDelCliente, pedidosDisponibles } from "@/platform/pedidos/motor";

export const dynamic = "force-dynamic";

/**
 * Bajar algo que mandó un cliente. Hereda los permisos de su pedido, y lo que no se puede ver
 * responde 404. Redirige al almacén con una dirección que vale cinco minutos y que siempre
 * descarga: un archivo ajeno no se abre adentro de la aplicación.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; archivo: string }> }) {
  const noEsta = () => new Response("Archivo no encontrado", { status: 404 });
  const [{ id, archivo }, user] = await Promise.all([params, getCurrentUser()]);
  if (!user) return new Response("Autenticación requerida", { status: 401 });
  if (!pedidosDisponibles() || !hasPermission(user, "proceso", "read")) return noEsta();
  try {
    const quien = { id: user.id, name: user.displayName, roleKey: user.roleKey, spaceId: user.spaceId, spaceName: user.spaceName, scopes: [...USER_SCOPES], kind: "user" as const };
    const direccion = (await bajarDelCliente(quien, id, 300)).get(archivo);
    if (!direccion) return noEsta();
    return new Response(null, { status: 302, headers: { Location: direccion.url, "Cache-Control": "private, no-store" } });
  } catch {
    return noEsta();
  }
}
