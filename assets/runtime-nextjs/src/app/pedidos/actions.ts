"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { USER_SCOPES } from "@/platform/mcp/store";
import {
  anularEnlace,
  cancelarPedido,
  crearEnlace,
  entregarPedido,
  nombrarCliente,
  preguntarAlCliente,
  rehacerPedido,
  renovarEnlace,
  tomarPedido,
} from "@/platform/pedidos/motor";

type Persona = ReturnType<typeof persona>;

function persona(user: Awaited<ReturnType<typeof requireUser>>) {
  return { id: user.id, name: user.displayName, roleKey: user.roleKey, spaceId: user.spaceId, spaceName: user.spaceName, scopes: [...USER_SCOPES], kind: "user" as const };
}

/** Ejecuta y vuelve a la misma página diciendo qué pasó. */
async function hacer(destino: string, accion: (quien: Persona) => Promise<{ mensaje: string }>) {
  const user = await requireUser();
  let parametro: string;
  try {
    parametro = `hecho=${encodeURIComponent((await accion(persona(user))).mensaje)}`;
  } catch (error) {
    parametro = `error=${encodeURIComponent(error instanceof Error ? error.message : "No se pudo hacer.")}`;
  }
  revalidatePath("/pedidos", "layout");
  revalidatePath("/procesos", "layout");
  redirect(`${destino}?${parametro}`);
}

const texto = (formData: FormData, campo: string) => String(formData.get(campo) ?? "");
const alPedido = (formData: FormData) => `/pedidos/${encodeURIComponent(texto(formData, "pedido"))}`;
const alProceso = (formData: FormData) => `/procesos/${encodeURIComponent(texto(formData, "familia"))}`;

export async function crearEnlaceAction(formData: FormData) {
  await hacer(alProceso(formData), (quien) => crearEnlace(quien, texto(formData, "familia"), texto(formData, "cliente")));
}

export async function anularEnlaceAction(formData: FormData) {
  await hacer(alProceso(formData), (quien) => anularEnlace(quien, texto(formData, "familia"), texto(formData, "destino")));
}

export async function renovarEnlaceAction(formData: FormData) {
  await hacer(alProceso(formData), (quien) => renovarEnlace(quien, texto(formData, "familia"), texto(formData, "destino")));
}

export async function nombrarClienteAction(formData: FormData) {
  await hacer(alProceso(formData), (quien) => nombrarCliente(quien, texto(formData, "familia"), texto(formData, "destino"), texto(formData, "cliente")));
}

export async function tomarPedidoAction(formData: FormData) {
  await hacer(alPedido(formData), async (quien) => {
    await tomarPedido(quien, texto(formData, "pedido"));
    return { mensaje: "Lo tomaste: el cliente lo ve en preparación." };
  });
}

export async function entregarPedidoAction(formData: FormData) {
  await hacer(alPedido(formData), (quien) => entregarPedido(quien, texto(formData, "pedido"), {
    archivos: formData.getAll("archivo").map(String),
    texto: texto(formData, "texto"),
  }));
}

export async function rehacerPedidoAction(formData: FormData) {
  await hacer(alPedido(formData), (quien) => rehacerPedido(quien, texto(formData, "pedido"), texto(formData, "nota")));
}

export async function preguntarAlClienteAction(formData: FormData) {
  await hacer(alPedido(formData), (quien) => preguntarAlCliente(quien, texto(formData, "pedido"), texto(formData, "pregunta")));
}

export async function cancelarPedidoAction(formData: FormData) {
  await hacer(alPedido(formData), (quien) => cancelarPedido(quien, texto(formData, "pedido"), texto(formData, "motivo")));
}
