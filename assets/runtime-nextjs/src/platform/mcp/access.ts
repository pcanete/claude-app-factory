import { generatedPermissions } from "@/generated/permissions";
import type { PermissionAction } from "@/lib/auth-types";
import { type EntitySpec, entityForSpace, requireEntity, runtimeSpec } from "@/lib/spec";
import type { AgentPrincipal } from "@/platform/mcp/store";

const permissionMatrix = generatedPermissions as unknown as Record<
  string,
  Record<string, readonly PermissionAction[]>
>;

/**
 * Los roles con los que se mide a quien opera. Un agente es la extensión de una persona: puede
 * lo que puedan los dos, su credencial y quien responde por ella. Si a esa persona le bajan el
 * rol, el agente baja en el mismo momento, sin que nadie tenga que acordarse de él.
 */
export function rolesDelAgente(agent: AgentPrincipal): string[] {
  if (agent.kind === "user" || !agent.ownerRoleKey) return [agent.roleKey];
  return [...new Set([agent.roleKey, agent.ownerRoleKey])];
}

export function agentHasPermission(
  agent: AgentPrincipal,
  entityKey: string,
  action: PermissionAction,
) {
  const requiredScope = action === "delete"
    ? "records:delete"
    : action === "create" || action === "update"
      ? "records:write"
      : "records:read";
  return agent.scopes.includes(requiredScope)
    && rolesDelAgente(agent).every((rol) => permissionMatrix[entityKey]?.[rol]?.includes(action) ?? false);
}

export function requireAgentPermission(
  agent: AgentPrincipal,
  entityKey: string,
  action: PermissionAction,
): EntitySpec {
  const entity = requireEntity(entityKey);
  if (!agentHasPermission(agent, entity.key, action)) {
    throw new Error(`El agente no tiene permiso para ${action} en ${entity.key}.`);
  }
  return entityForSpace(entity, agent.spaceSlug);
}

export function agentEntities(agent: AgentPrincipal) {
  if (!agent.scopes.includes("schema:read")) return [];
  return runtimeSpec.entities
    .filter((entity) => agentHasPermission(agent, entity.key, "list"))
    .map((entity) => entityForSpace(entity, agent.spaceSlug));
}
