"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { sendApplicationInvitation } from "@/platform/auth/invitations";
import {
  createManagedUser,
  deleteManagedUser,
  getManagedUser,
  getManagedUserForUpdate,
  isLocalPreviewIdentity,
  isManagedUserId,
  updateManagedUser,
  type ManagedUserInput,
} from "@/platform/users/store";
import { recordAuditEvent } from "@/lib/audit";
import { requireUserManagementAccess, rolesQueAdministran } from "@/lib/auth";
import type { RuntimeUser } from "@/lib/auth-types";
import { transaccionSistema, withTransaction } from "@/lib/db";
import { espacioTieneTitular } from "@/platform/spaces/store";
import { runtimeSpec } from "@/lib/spec";

function normalizedInput(formData: FormData): ManagedUserInput | null {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const displayName = String(formData.get("display_name") ?? "").trim();
  const roleKey = String(formData.get("role_key") ?? "");
  if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 254) return null;
  if (!displayName || displayName.length > 120) return null;
  if (!runtimeSpec.roles.some((role) => role.key === roleKey)) return null;
  return { email, displayName, roleKey, active: formData.get("active") === "on" };
}

function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

/**
 * Administrar se da y se saca desde la titularidad: si no, un administrador podría nombrar a otro
 * o sacarle el lugar a quien lo puso. Un espacio sin titular sigue como antes de los espacios.
 */
async function puedeTocar(actor: RuntimeUser, roles: string[]) {
  if (actor.owner || !roles.some((rol) => rolesQueAdministran().includes(rol))) return true;
  return !(await espacioTieneTitular(actor.spaceId));
}

function refreshUsers(id?: string) {
  revalidatePath("/users");
  if (id) revalidatePath(`/users/${id}`);
  revalidatePath("/audit");
}

export async function createUserAction(formData: FormData) {
  const actor = await requireUserManagementAccess();
  const input = normalizedInput(formData);
  if (!input) redirect("/users?error=invalid_input");
  if (!(await puedeTocar(actor, [input.roleKey]))) redirect("/users?error=solo_titular");
  let id: string | null;
  try {
    id = await transaccionSistema(async (client) => {
      const userId = await createManagedUser(client, input);
      if (!userId) return null;
      await recordAuditEvent(client, {
        actorId: actor.id,
        entityKey: "app_user",
        recordId: userId,
        action: "user_create",
        changes: { after: input },
      });
      return userId;
    }, actor.spaceId);
  } catch (error) {
    if (isUniqueViolation(error)) redirect("/users?error=email_exists");
    throw error;
  }
  if (!id) redirect("/users?error=email_exists");
  const creado = id;
  // Quien ya usa la aplicación en otro espacio no necesita invitación: éste le aparece al entrar.
  const vinculada = !(await getManagedUser(creado))?.authSubject.startsWith("pending:");
  const invitation = vinculada ? "linked" : input.active ? await sendApplicationInvitation(input.email) : "not_configured";
  if (invitation === "sent") {
    await withTransaction((client) => recordAuditEvent(client, {
      actorId: actor.id,
      entityKey: "app_user",
      recordId: creado,
      action: "user_invite",
      changes: { email: input.email },
    }));
  }
  refreshUsers(creado);
  redirect(`/users/${creado}?saved=created&invitation=${invitation}`);
}

export async function sendUserInvitationAction(id: string) {
  const actor = await requireUserManagementAccess();
  if (!isManagedUserId(id)) redirect("/users?error=not_found");
  const user = await getManagedUser(id);
  if (!user) redirect("/users?error=not_found");
  if (!user.active) redirect(`/users/${id}?error=inactive_invitation`);
  if (isLocalPreviewIdentity(user.authSubject)) redirect(`/users/${id}?error=local_identity`);
  if (!user.authSubject.startsWith("pending:")) redirect(`/users/${id}?error=already_linked`);

  const invitation = await sendApplicationInvitation(user.email);
  if (invitation === "sent") {
    await withTransaction((client) => recordAuditEvent(client, {
      actorId: actor.id,
      entityKey: "app_user",
      recordId: id,
      action: "user_invite",
      changes: { email: user.email, resent: true },
    }));
  }
  refreshUsers(id);
  redirect(`/users/${id}?invitation=${invitation}`);
}

export async function updateUserAction(id: string, formData: FormData) {
  const actor = await requireUserManagementAccess();
  if (!isManagedUserId(id)) redirect("/users?error=not_found");
  const input = normalizedInput(formData);
  if (!input) redirect(`/users/${id}?error=invalid_input`);
  try {
    const puedeAdministrar = await puedeTocar(actor, rolesQueAdministran());
    await transaccionSistema(async (client) => {
      const before = await getManagedUserForUpdate(client, id);
      if (!before) throw new Error("USER_NOT_FOUND");
      if (isLocalPreviewIdentity(before.authSubject)) throw new Error("LOCAL_IDENTITY");
      if (actor.id === id && (!input.active || input.roleKey !== before.roleKey)) throw new Error("SELF_PROTECTION");
      if (before.owner && !input.active || before.owner && input.roleKey !== before.roleKey) throw new Error("TITULAR");
      const administra = (rol: string) => rolesQueAdministran().includes(rol);
      const cambiaPermisos = input.roleKey !== before.roleKey || input.active !== before.active;
      if (cambiaPermisos && !puedeAdministrar && (administra(before.roleKey) || administra(input.roleKey))) throw new Error("SOLO_TITULAR");
      // Cambiarle el correo a quien todavía no entró es darle su lugar a otra persona.
      if (before.email !== input.email && !puedeAdministrar && (before.owner || administra(before.roleKey))) throw new Error("SOLO_TITULAR");
      if (before.shared && (before.email !== input.email || before.displayName !== input.displayName)) throw new Error("COMPARTIDA");
      await updateManagedUser(client, before, input);
      const changedStatusOnly = before.email === input.email
        && before.displayName === input.displayName
        && before.roleKey === input.roleKey
        && before.active !== input.active;
      await recordAuditEvent(client, {
        actorId: actor.id,
        entityKey: "app_user",
        recordId: id,
        action: changedStatusOnly ? "user_status" : "user_update",
        changes: {
          before: { email: before.email, displayName: before.displayName, roleKey: before.roleKey, active: before.active },
          after: input,
        },
      });
    }, actor.spaceId);
  } catch (error) {
    if (isUniqueViolation(error)) redirect(`/users/${id}?error=email_exists`);
    if (error instanceof Error && error.message === "USER_NOT_FOUND") redirect("/users?error=not_found");
    if (error instanceof Error && error.message === "LOCAL_IDENTITY") redirect(`/users/${id}?error=local_identity`);
    if (error instanceof Error && error.message === "TITULAR") redirect(`/users/${id}?error=titular`);
    if (error instanceof Error && error.message === "SOLO_TITULAR") redirect(`/users/${id}?error=solo_titular`);
    if (error instanceof Error && error.message === "CORREO_VERIFICADO") redirect(`/users/${id}?error=correo_verificado`);
    if (error instanceof Error && error.message === "COMPARTIDA") redirect(`/users/${id}?error=compartida`);
    if (error instanceof Error && error.message === "SELF_PROTECTION") redirect(`/users/${id}?error=self_protection`);
    throw error;
  }
  refreshUsers(id);
  redirect(`/users/${id}?saved=updated`);
}

export async function deleteUserAction(formData: FormData) {
  const actor = await requireUserManagementAccess();
  const id = String(formData.get("id") ?? "");
  if (!isManagedUserId(id)) redirect("/users?error=not_found");
  // Nadie se borra a sí mismo: la misma protección que ya impide quitarse el rol.
  if (actor.id === id) redirect(`/users/${id}?error=self_protection`);
  const puedeAdministrar = await puedeTocar(actor, rolesQueAdministran());
  const resultado = await transaccionSistema(async (client) => {
    const before = await getManagedUserForUpdate(client, id);
    if (!before) return { estado: "not_found" as const };
    if (before.owner) return { estado: "titular" as const };
    if (!puedeAdministrar && rolesQueAdministran().includes(before.roleKey)) return { estado: "solo_titular" as const };
    const borrado = await deleteManagedUser(client, id);
    if (!borrado.eliminado) return { estado: "con_historial" as const };
    await recordAuditEvent(client, {
      actorId: actor.id,
      entityKey: "app_user",
      recordId: id,
      action: "user_status",
      changes: { email: before.email, display_name: before.displayName, eliminado: true },
    });
    return { estado: "ok" as const };
  }, actor.spaceId);
  if (resultado.estado === "not_found") redirect("/users?error=not_found");
  if (resultado.estado === "titular" || resultado.estado === "solo_titular") redirect(`/users/${id}?error=${resultado.estado}`);
  if (resultado.estado === "con_historial") redirect(`/users/${id}?error=con_historial`);
  refreshUsers(id);
  redirect("/users?saved=deleted");
}
