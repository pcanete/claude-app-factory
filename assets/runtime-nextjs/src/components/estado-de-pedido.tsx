import type { EstadoDePedido } from "@/platform/pedidos/store";

export const ESTADOS_DE_PEDIDO: Record<EstadoDePedido, { nombre: string; tono: string }> = {
  recibido: { nombre: "Sin tomar", tono: "warn" },
  en_revision: { nombre: "Para revisar", tono: "warn" },
  esperando_cliente: { nombre: "Espera al cliente", tono: "" },
  en_curso: { nombre: "En preparación", tono: "accent" },
  entregado: { nombre: "Entregado", tono: "ok" },
  cancelado: { nombre: "Cancelado", tono: "" },
};

export function EstadoDePedidoBadge({ estado }: { estado: EstadoDePedido }) {
  const { nombre, tono } = ESTADOS_DE_PEDIDO[estado];
  return <span className={`badge ${tono}`}>{nombre}</span>;
}
