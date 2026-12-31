import "server-only";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { createFactoryMcpServer } from "@/platform/mcp/server";
import { authenticateAgentToken, type AgentPrincipal } from "@/platform/mcp/store";
import { authenticateOAuthUser, oauthMessage } from "@/platform/mcp/oauth";
import { instruccionesPara } from "@/platform/mcp/instructions";
import { enEspacio } from "@/platform/spaces/context";
import { slugDelEspacio } from "@/platform/spaces/store";

/**
 * La entrada del MCP, para sus dos direcciones: `/api/mcp` y `/api/mcp/e/<espacio>`. Averigua
 * quién llama y en qué espacio, y todo lo demás corre adentro de ese espacio.
 */
type FactoryAuthInfo = AuthInfo & { factoryAgent: AgentPrincipal; factoryInstructions: string };

const handler = createMcpHandler(({ authInfo }) => {
  const info = authInfo as FactoryAuthInfo | undefined;
  if (!info?.factoryAgent) throw new Error("Identidad de agente ausente.");
  return createFactoryMcpServer(info.factoryAgent, info.factoryInstructions);
}, { responseMode: "json" });

function bearerToken(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+([^\s]+)$/i.exec(authorization);
  return match?.[1] ?? null;
}

function configuredHosts() {
  const values = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : undefined,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
    ...(process.env.MCP_ALLOWED_HOSTS ?? "").split(",").map((value) => value.trim()).filter(Boolean),
  ].filter((value): value is string => Boolean(value));
  return new Set(values.map((value) => {
    try {
      return new URL(value.includes("://") ? value : `https://${value}`).host.toLowerCase();
    } catch {
      return "";
    }
  }).filter(Boolean));
}

function requestHostAllowed(request: Request) {
  const host = (request.headers.get("host") ?? "").toLowerCase();
  if (process.env.NODE_ENV !== "production" && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return true;
  const allowed = configuredHosts();
  if (!allowed.size || !allowed.has(host)) return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return allowed.has(new URL(origin).host.toLowerCase());
  } catch {
    return false;
  }
}

function resourceMetadataUrl(request: Request) {
  const url = new URL(request.url);
  return `${url.origin}/.well-known/oauth-protected-resource${url.pathname}`;
}

function unauthorized(request: Request, message = "Credencial MCP inválida.") {
  return Response.json(
    { error: message },
    {
      status: 401,
      headers: {
        // RFC 9728: el cliente deriva de acá dónde autenticarse.
        "WWW-Authenticate":
          `Bearer realm="factory-mcp", resource_metadata="${resourceMetadataUrl(request)}"`,
      },
    },
  );
}

export async function servirMcp(request: Request, espacio: string | null = null) {
  if (!requestHostAllowed(request)) return Response.json({ error: "Host u origen no autorizado." }, { status: 403 });
  const token = bearerToken(request);
  if (!token) return unauthorized(request);

  // Dos procedencias, un mismo contrato. El prefijo distingue una credencial emitida
  // por la aplicación de un token de Clerk, así que no hay que probar las dos ni
  // dejar que una falle silenciosamente en la otra.
  let agent: AgentPrincipal | null;
  if (token.startsWith("factory_mcp_")) {
    agent = await authenticateAgentToken(token);
    if (!agent) return unauthorized(request);
    // Una credencial es de un espacio: en la dirección de otro no sirve.
    if (espacio && await slugDelEspacio(agent.spaceId) !== espacio) return unauthorized(request);
  } else {
    const resultado = await authenticateOAuthUser(request, token, espacio);
    if (resultado.estado !== "ok") return unauthorized(request, oauthMessage(resultado));
    agent = resultado.principal;
  }
  const quien = agent;
  return enEspacio(quien.spaceId, async () => {
    // Se leen antes de crear el servidor porque la fábrica de servidores es síncrona.
    const factoryInstructions = await instruccionesPara(quien);
    const authInfo: FactoryAuthInfo = {
      token,
      clientId: quien.id,
      scopes: quien.scopes,
      factoryAgent: quien,
      factoryInstructions,
    };
    return handler.fetch(request, { authInfo });
  });
}
