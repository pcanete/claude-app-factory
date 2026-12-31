"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_DE_ESPACIO, espaciosDeLaSesion, requireUser, rolesQueAdministran } from "@/lib/auth";
import { runtimeSpec } from "@/lib/spec";
import { sendApplicationInvitation } from "@/platform/auth/invitations";
import { administraInstalacion, crearEspacio } from "@/platform/spaces/store";

async function elegir(id: string) {
  (await cookies()).set(COOKIE_DE_ESPACIO, id, {
    // La lee `components/guardia-de-espacio`: no es secreta, sólo dice cuál está elegido.
    httpOnly: false,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

export async function elegirEspacioAction(formData: FormData) {
  const id = String(formData.get("espacio") ?? "");
  if ((await espaciosDeLaSesion()).some((espacio) => espacio.id === id)) await elegir(id);
  redirect("/");
}

export async function crearEspacioAction(formData: FormData) {
  const actor = await requireUser();
  if (!(await administraInstalacion(actor.id))) redirect("/forbidden");
  const texto = (campo: string) => String(formData.get(campo) ?? "").replace(/\s+/g, " ").trim();
  const name = texto("name");
  const slug = texto("slug").toLowerCase();
  const email = texto("email").toLowerCase();
  const displayName = texto("display_name");
  const rolPropio = texto("rol_propio");
  const [rolDelTitular] = rolesQueAdministran();
  if (
    !name || name.length > 120 || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(slug)
    || !/^\S+@\S+\.\S+$/.test(email) || email.length > 254 || !displayName || displayName.length > 120
    || !rolDelTitular || (rolPropio && !runtimeSpec.roles.some((rol) => rol.key === rolPropio))
  ) redirect("/spaces?error=datos");
  let creado: Awaited<ReturnType<typeof crearEspacio>>;
  try {
    creado = await crearEspacio({ slug, name, titular: { email, displayName, roleKey: rolDelTitular }, creador: actor.id, rolDeQuienCrea: rolPropio || null });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") redirect("/spaces?error=repetido");
    throw error;
  }
  const invitacion = creado.titular.nueva && formData.get("invitar") === "on" ? await sendApplicationInvitation(email) : "no";
  redirect(`/spaces?creado=${slug}&invitacion=${invitacion}`);
}
