import "server-only";
import { clerkClient } from "@clerk/nextjs/server";
import { verifyClerkToken } from "@clerk/mcp-tools/next";
import { sqlSistema } from "@/lib/db";
import { USER_SCOPES, type AgentPrincipal } from "@/platform/mcp/store";

/**
 * Identidad de una persona que conecta un cliente MCP remoto.
 *
 * Clerk prueba **quién** es; la aplicación decide **qué puede hacer**. El rol sale de
 * su membresía en el espacio, igual que cuando esa misma persona entra por el panel, así que conectar
 * Claude no le da un permiso que no tenía sentada frente a la pantalla.
 *
 * Un usuario desactivado o no invitado no opera, aunque su sesión de Clerk sea válida:
 * la identidad se prueba afuera, la autorización se decide acá.
 */
export type OAuthOutcome =
  | { estado: "ok"; principal: AgentPrincipal }
  | { estado: "sin_identidad" }
  | { estado: "sin_vincular" }
  | { estado: "inactivo" }
  | { estado: "sin_espacio" }
  | { estado: "no_invitado" };

/**
 * Verifica el token OAuth contra Clerk desde la propia ruta, sin depender del middleware
 * (2.6.1). `/api/mcp` quedó fuera del middleware de Clerk porque ahí las invocaciones no
 * terminaban: un tercio llegaba al tope de 300 s y era casi todo el consumo de funciones.
 * `auth()` necesita ese middleware; `authenticateRequest` hace la misma verificación con el
 * pedido en la mano.
 */
export async function authenticateOAuthUser(request: Request, token: string, espacio: string | null): Promise<OAuthOutcome> {
  const estado = await (await clerkClient()).authenticateRequest(request, { acceptsToken: "oauth_token" });
  const clerkAuth = estado.toAuth() as Parameters<typeof verifyClerkToken>[0];
  const verificado = verifyClerkToken(clerkAuth, token);
  const subject = verificado?.extra?.userId ?? verificado?.clientId;
  if (!subject) return { estado: "sin_identidad" };

  const [usuario] = await sqlSistema<{ id: string; display_name: string; active: boolean }>(
    "SELECT id, display_name, active FROM app_user WHERE auth_subject = $1 LIMIT 1",
    [String(subject)],
  );

  if (!usuario) {
    // La identidad es válida pero no corresponde a ningún usuario vinculado. El caso
    // más común no es un intruso: es alguien invitado que todavía no entró por el
    // panel, y cuyo registro sigue esperando con `auth_subject` pendiente.
    const pendientes = await sqlSistema<{ id: string }>(
      `SELECT id FROM app_user WHERE auth_subject LIKE 'pending:%' LIMIT 1`,
    );
    return { estado: pendientes.length ? "sin_vincular" : "no_invitado" };
  }
  if (!usuario.active) return { estado: "inactivo" };

  // Sin nombre de espacio vale el primero en que estuvo, siga activo o no: si buscara otro, un
  // conector que ya está configurado pasaría a escribir en otra empresa sin avisar.
  const [membresia] = await sqlSistema<{ space_id: string; name: string; slug: string; role_key: string; entra: boolean }>(
    `SELECT m.space_id, s.name, s.slug, m.role_key, (m.active AND s.active) AS entra
       FROM app_membership m JOIN app_space s ON s.id = m.space_id
      WHERE m.user_id = $1 AND ($2::text IS NULL OR s.slug = $2)
      ORDER BY m.created_at, s.id LIMIT 1`,
    [usuario.id, espacio],
  );
  if (!membresia?.entra) return { estado: "sin_espacio" };

  return {
    estado: "ok",
    principal: {
      id: usuario.id,
      name: usuario.display_name,
      roleKey: membresia.role_key,
      spaceId: membresia.space_id,
      spaceName: membresia.name,
      spaceSlug: membresia.slug,
      scopes: USER_SCOPES,
      kind: "user",
    },
  };
}

/** Qué decirle a quien no pudo entrar, para que busque el problema donde está. */
export function oauthMessage(outcome: Exclude<OAuthOutcome, { estado: "ok" }>) {
  switch (outcome.estado) {
    case "sin_vincular":
      return "Tu identidad es válida pero todavía no está vinculada: entrá una vez por el navegador a la aplicación y volvé a conectar.";
    case "inactivo":
      return "Tu usuario está desactivado en la aplicación.";
    case "sin_espacio":
      return "Tu usuario no tiene acceso a este espacio.";
    case "no_invitado":
      return "Tu identidad es válida pero no corresponde a ningún usuario de esta aplicación.";
    default:
      return "Credencial MCP inválida.";
  }
}
