import Link from "@/components/enlace";
import type { RuntimeUser } from "@/lib/auth-types";
import { hasPermission } from "@/lib/auth";
import { USER_SCOPES } from "@/platform/mcp/store";
import { pedidosPorAtender } from "@/platform/pedidos/motor";
import { textoDePedidosPorAtender } from "@/platform/pedidos/aviso";

/** En la portada: si un cliente pidió algo y nadie lo tomó, o si algo espera revisión. */
export async function AvisoDePedidos({ user }: { user: RuntimeUser }) {
  if (!hasPermission(user, "proceso", "list")) return null;
  // Un aviso que no se puede calcular no tiene que voltear la página.
  const cuentas = await pedidosPorAtender({ id: user.id, name: user.displayName, roleKey: user.roleKey, spaceId: user.spaceId, spaceName: user.spaceName, scopes: [...USER_SCOPES], kind: "user" }).catch(() => []);
  const texto = textoDePedidosPorAtender(cuentas);
  return texto ? <div className="notice"><strong>Pedidos de clientes:</strong> {texto}. <Link className="record-link" href="/pedidos">Verlos</Link></div> : null;
}
