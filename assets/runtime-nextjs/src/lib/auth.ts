import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { productionAuthAdapter } from "@/platform/auth/adapter";
import { generatedCapabilities, generatedPermissions } from "@/generated/permissions";
import { recordAuditEvent } from "@/lib/audit";
import type { PermissionAction, RuntimeUser } from "@/lib/auth-types";
import { sqlSistema, transactionSql, transaccionSistema } from "@/lib/db";
import { localPreviewAuthEnabled } from "@/lib/runtime-access";
import { type EntitySpec, type ViewSpec, relationFields, requireEntity, requireView, runtimeSpec } from "@/lib/spec";

export const DEVELOPMENT_SESSION_COOKIE = "app_development_role";

const permissionMatrix = generatedPermissions as unknown as Record<
  string,
  Record<string, readonly PermissionAction[]>
>;

/** El espacio elegido. No es secreto ni da permiso: se compara con las membresías en cada pedido. */
export const COOKIE_DE_ESPACIO = "app_space";

type Persona = { id: string; auth_subject: string; email: string; display_name: string; active: boolean };
export type EspacioDePersona = { id: string; slug: string; name: string; roleKey: string; owner: boolean };

export type CurrentAccess =
  | { kind: "granted"; user: RuntimeUser; espacios: EspacioDePersona[] }
  | { kind: "unauthenticated" }
  | { kind: "unverified_email" }
  | { kind: "not_invited" }
  | { kind: "inactive" };

const COLUMNAS_DE_PERSONA = "id, auth_subject, email, display_name, active";

/** Los espacios donde esta persona puede entrar hoy. El primero en que estuvo es el que se abre si no eligió. */
export async function espaciosDe(personaId: string): Promise<EspacioDePersona[]> {
  const filas = await sqlSistema<{ id: string; slug: string; name: string; role_key: string; owner: boolean }>(
    `SELECT s.id, s.slug, s.name, m.role_key, m.owner
       FROM app_membership m JOIN app_space s ON s.id = m.space_id
      WHERE m.user_id = $1 AND m.active AND s.active
      ORDER BY m.created_at, s.id`,
    [personaId],
  );
  return filas.map((f) => ({ id: f.id, slug: f.slug, name: f.name, roleKey: f.role_key, owner: f.owner }));
}

async function entrar(persona: Persona): Promise<CurrentAccess> {
  if (!persona.active) return { kind: "inactive" };
  const espacios = await espaciosDe(persona.id);
  if (!espacios.length) return { kind: "inactive" };
  const elegido = (await cookies()).get(COOKIE_DE_ESPACIO)?.value;
  const espacio = espacios.find((e) => e.id === elegido) ?? espacios[0];
  return {
    kind: "granted",
    espacios,
    user: {
      id: persona.id,
      authSubject: persona.auth_subject,
      email: persona.email,
      displayName: persona.display_name,
      roleKey: espacio.roleKey,
      spaceId: espacio.id,
      spaceName: espacio.name,
      spaceSlug: espacio.slug,
      owner: espacio.owner,
    },
  };
}

async function developmentAccess(roleKey: string): Promise<CurrentAccess> {
  const role = runtimeSpec.roles.find((candidate) => candidate.key === roleKey);
  if (!role) return { kind: "unauthenticated" };
  const values = [`development:${role.key}`, `${role.key}@development.invalid`, `Vista local · ${role.label}`, role.key];
  await sqlSistema(
    `INSERT INTO app_user (auth_subject, email, display_name, role_key)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT DO NOTHING`,
    values,
  );
  const [persona] = await sqlSistema<Persona>(`SELECT ${COLUMNAS_DE_PERSONA} FROM app_user WHERE auth_subject = $1`, [values[0]]);
  if (!persona) return { kind: "unauthenticated" };
  await sqlSistema(
    `INSERT INTO app_membership (space_id, user_id, role_key)
     SELECT id, $1, $2 FROM app_space ORDER BY created_at, id LIMIT 1
     ON CONFLICT DO NOTHING`,
    [persona.id, role.key],
  );
  return entrar(persona);
}

async function productionAccess(): Promise<CurrentAccess> {
  const subject = await productionAuthAdapter.currentSubject();
  if (!subject) return { kind: "unauthenticated" };
  const [conocida] = await sqlSistema<Persona>(`SELECT ${COLUMNAS_DE_PERSONA} FROM app_user WHERE auth_subject = $1 LIMIT 1`, [subject]);
  if (conocida) return entrar(conocida);

  const identity = await productionAuthAdapter.provisioningIdentity(subject);
  if (!identity?.emailVerified || !identity.email) return { kind: "unverified_email" };

  const persona = await transaccionSistema(async (client): Promise<Persona | null> => {
    const candidates = await transactionSql<Persona>(
      client,
      `SELECT ${COLUMNAS_DE_PERSONA}
         FROM app_user
        WHERE auth_subject = $1
           OR (lower(email) = $2 AND auth_subject LIKE 'pending:%')
        FOR UPDATE`,
      [subject, identity.email],
    );
    const alreadyLinked = candidates.find((candidate) => candidate.auth_subject === subject);
    if (alreadyLinked) return alreadyLinked;
    const pending = candidates.find((candidate) => candidate.auth_subject.startsWith("pending:"));
    if (!pending || !pending.active) return pending ?? null;

    const [linked] = await transactionSql<Persona>(
      client,
      `UPDATE app_user
          SET auth_subject = $2,
              identity_linked_at = now(),
              updated_at = now()
        WHERE id = $1 AND auth_subject LIKE 'pending:%'
        RETURNING ${COLUMNAS_DE_PERSONA}`,
      [pending.id, subject],
    );
    if (!linked) return null;
    // Queda anotado en cada espacio que la había invitado.
    const membresias = await transactionSql<{ space_id: string }>(client, "SELECT space_id FROM app_membership WHERE user_id = $1", [linked.id]);
    for (const { space_id } of membresias) {
      await client.query("SELECT set_config('app.space', $1, true)", [space_id]);
      await recordAuditEvent(client, {
        actorId: linked.id,
        entityKey: "app_user",
        recordId: linked.id,
        action: "user_link",
        changes: { provider: "clerk", email: identity.email },
      });
    }
    return linked;
  });
  return persona ? entrar(persona) : { kind: "not_invited" };
}

async function resolverAcceso(): Promise<CurrentAccess> {
  if (!localPreviewAuthEnabled()) return productionAccess();
  const roleKey = (await cookies()).get(DEVELOPMENT_SESSION_COOKIE)?.value;
  return roleKey ? developmentAccess(roleKey) : { kind: "unauthenticated" };
}

/**
 * Una vez por pedido web. `cache` de React no alcanza: en una acción del servidor no recuerda
 * nada, y ahora cada consulta pregunta en qué espacio está. La llave es el pedido mismo, así que
 * nunca se comparte entre dos personas.
 */
const porPedido = new WeakMap<object, Promise<CurrentAccess>>();
async function currentAccess(): Promise<CurrentAccess> {
  const pedido = await headers();
  let acceso = porPedido.get(pedido);
  if (!acceso) {
    acceso = resolverAcceso();
    porPedido.set(pedido, acceso);
  }
  return acceso;
}

export async function espacioDeLaSesion(): Promise<string | null> {
  const access = await currentAccess();
  return access.kind === "granted" ? access.user.spaceId : null;
}

/** Los espacios entre los que puede elegir quien está mirando. */
export async function espaciosDeLaSesion(): Promise<EspacioDePersona[]> {
  const access = await currentAccess();
  return access.kind === "granted" ? access.espacios : [];
}

export async function getCurrentUser(): Promise<RuntimeUser | null> {
  const access = await currentAccess();
  return access.kind === "granted" ? access.user : null;
}

export async function requireUser(): Promise<RuntimeUser> {
  const access = await currentAccess();
  if (access.kind === "granted") return access.user;
  if (localPreviewAuthEnabled()) redirect("/dev-access");
  if (access.kind === "unauthenticated") redirect(productionAuthAdapter.signInPath);
  redirect(`/access-pending?reason=${access.kind}`);
}

export function hasPermission(user: RuntimeUser, entityKey: string, action: PermissionAction) {
  return permissionMatrix[entityKey]?.[user.roleKey]?.includes(action) ?? false;
}

export async function requirePermission(entityKey: string, action: PermissionAction) {
  requireEntity(entityKey);
  const user = await requireUser();
  if (!hasPermission(user, entityKey, action)) redirect("/forbidden");
  return user;
}

function viewEntityKeys(view: ViewSpec) {
  if (view.type === "dashboard") return [...new Set((view.widgets ?? []).map((widget) => widget.entity))];
  return view.entity ? [view.entity] : [];
}

export function hasViewAccess(user: RuntimeUser, view: ViewSpec) {
  const entities = viewEntityKeys(view);
  return entities.length > 0 && entities.every((entityKey) => hasPermission(user, entityKey, "list"));
}

export async function requireViewAccess(viewKey: string) {
  const view = requireView(viewKey);
  const user = await requireUser();
  if (!hasViewAccess(user, view)) redirect("/forbidden");
  return user;
}

export function canAccessRelationshipOptions(user: RuntimeUser, entity: EntitySpec) {
  return relationFields(entity).every((relationship) =>
    hasPermission(user, relationship.target, "list"),
  );
}

export type Capability = "manage_users" | "view_audit" | "view_rules" | "deliver_orders";

/**
 * Administración explícita: la AppSpec declara qué rol administra usuarios, ve la
 * auditoría y consulta las reglas.
 *
 * Cuando ningún rol las declara existió una heurística —tener todos los permisos sobre
 * todas las entidades concedía administración— que es un fail-open: nadie escribió que
 * ese rol administrara y sin embargo administraba, incluida la gestión de usuarios, que
 * es la capacidad desde la que se consigue cualquier otra.
 *
 * Ahora el silencio no concede. La heurística sigue disponible para una aplicación vieja
 * que dependa de ella, pero hay que pedirla por su nombre con
 * `LEGACY_CAPABILITY_FALLBACK=true`: así queda como una decisión que alguien tomó y no
 * como el comportamiento que aparece cuando nadie miró. El BUILD_REPORT la reporta como
 * puerta pendiente; declarar `capabilities` en la AppSpec es la salida definitiva.
 */
export function hasCapability(user: RuntimeUser, capability: Capability) {
  if (generatedCapabilities) {
    return generatedCapabilities[user.roleKey]?.includes(capability) ?? false;
  }
  if (process.env.LEGACY_CAPABILITY_FALLBACK?.trim().toLowerCase() !== "true") return false;
  return runtimeSpec.entities.every(
    (entity) =>
      hasPermission(user, entity.key, "list") &&
      hasPermission(user, entity.key, "read") &&
      hasPermission(user, entity.key, "delete"),
  );
}

export function canViewAudit(user: RuntimeUser) {
  return hasCapability(user, "view_audit");
}

export async function requireAuditAccess() {
  const user = await requireUser();
  if (!canViewAudit(user)) redirect("/forbidden");
  return user;
}

/** Contestarle y entregarle a un cliente lo que pidió. Quien administra siempre puede. */
export function canDeliverOrders(user: RuntimeUser) {
  return canManageUsers(user) || hasCapability(user, "deliver_orders");
}

export function canManageUsers(user: RuntimeUser) {
  return user.owner || hasCapability(user, "manage_users");
}

/** Los roles desde los que se reparte cualquier permiso: los da y los saca sólo el titular. */
export function rolesQueAdministran() {
  return runtimeSpec.roles.map((rol) => rol.key).filter((roleKey) => hasCapability({ roleKey } as RuntimeUser, "manage_users"));
}

export async function requireUserManagementAccess() {
  const user = await requireUser();
  if (!canManageUsers(user)) redirect("/forbidden");
  return user;
}

export function canViewRules(user: RuntimeUser) {
  return hasCapability(user, "view_rules");
}

export async function requireRulesAccess() {
  const user = await requireUser();
  if (!canViewRules(user)) redirect("/forbidden");
  return user;
}
