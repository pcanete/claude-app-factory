import "server-only";
import { getSetting } from "@/platform/settings/store";
import { CLAVE_RESPALDO, NAMESPACE_RESPALDO, respaldoAtrasado, textoDeRespaldoAtrasado } from "@/lib/respaldo";
import { runtimeSpec } from "@/lib/spec";
import type { AgentPrincipal } from "@/platform/mcp/store";
import { administraProcesos, motorDisponible } from "@/platform/processes/engine";
import { textoDePedidosPorAtender } from "@/platform/pedidos/aviso";
import { pedidosPorAtender } from "@/platform/pedidos/motor";
import { almacenConfigurado } from "@/platform/storage/almacen";
import {
  CLAVE_INSTRUCCIONES,
  NAMESPACE_INSTRUCCIONES,
  componerInstrucciones,
} from "@/platform/mcp/instructions-text";

/**
 * Instrucciones de servidor: lo que todo cliente MCP recibe al conectarse, antes de
 * llamar a ninguna herramienta. Es el manual de inducción que llega a cualquier IA
 * —la de la organización o la que cada persona compró— sin instalar nada.
 *
 * El texto es de la organización, no de la fábrica: vive en la configuración
 * (`mcp` / `instrucciones`) y se edita sin desplegar. Cómo se arma está en
 * `instructions-text.ts`, separado para poder probarlo sin base ni servidor.
 *
 * Nunca falla: si la configuración no se puede leer, la conexión sigue con la base.
 * Unas instrucciones que faltan empobrecen la sesión; un servidor que no arranca la
 * impide, y eso es peor.
 */
export async function instruccionesPara(principal: AgentPrincipal) {
  let valor: unknown = null;
  try {
    const setting = await getSetting(NAMESPACE_INSTRUCCIONES, CLAVE_INSTRUCCIONES);
    valor = setting?.value ?? null;
  } catch (error) {
    console.error("No se pudieron leer las instrucciones MCP", error);
  }
  // Quien administra trabaja más desde su IA que desde el panel: el aviso va a los dos lados.
  const avisos: string[] = [];
  if (administraProcesos(principal)) {
    try {
      const atraso = respaldoAtrasado((await getSetting(NAMESPACE_RESPALDO, CLAVE_RESPALDO))?.value);
      if (atraso) avisos.push(`falta el respaldo de esta aplicación. ${textoDeRespaldoAtrasado(atraso, runtimeSpec.app.locale)}`);
    } catch (error) {
      console.error("No se pudo leer la fecha del último respaldo", error);
    }
  }
  // Un cliente que pidió algo no tiene que esperar a que alguien abra el panel. Va sólo la
  // cuenta: lo que escribió el cliente no entra en las instrucciones de una IA.
  try {
    const pedidos = textoDePedidosPorAtender(await pedidosPorAtender(principal));
    if (pedidos) avisos.push(`hay pedidos de clientes (${pedidos}). Se ven con ver_pedidos.`);
  } catch (error) {
    console.error("No se pudieron contar los pedidos", error);
  }
  const etiqueta = (clave: string) => runtimeSpec.roles.find((rol) => rol.key === clave)?.label ?? clave;
  const responsable = principal.kind === "agent" ? principal.ownerRoleKey : null;
  const rolEtiqueta = responsable && responsable !== principal.roleKey
    ? `${etiqueta(principal.roleKey)}, limitado a lo que también puede quien responde por vos (${etiqueta(responsable)})`
    : etiqueta(principal.roleKey);
  return componerInstrucciones(
    {
      aplicacion: runtimeSpec.app.name,
      descripcion: runtimeSpec.app.description,
      espacio: principal.spaceName,
      nombre: principal.name,
      rol: principal.roleKey,
      rolEtiqueta,
      tipo: principal.kind,
      persona: principal.kind === "user" ? principal.id : principal.ownerUserId ?? null,
      motorDeProcesos: motorDisponible(),
      administraProcesos: motorDisponible() && administraProcesos(principal),
      almacen: almacenConfigurado(),
      aviso: avisos.join(" Además, ") || null,
    },
    valor,
  );
}
