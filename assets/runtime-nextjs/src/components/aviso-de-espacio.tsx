import { GuardiaDeEspacio } from "@/components/guardia-de-espacio";
import { COOKIE_DE_ESPACIO, espaciosDeLaSesion, getCurrentUser } from "@/lib/auth";

/** Sólo para quien está en más de un espacio: los demás no tienen con qué confundirse. */
export async function AvisoDeEspacio() {
  const [user, espacios] = await Promise.all([getCurrentUser(), espaciosDeLaSesion()]);
  if (!user || espacios.length < 2) return null;
  return <GuardiaDeEspacio cookie={COOKIE_DE_ESPACIO} espacio={user.spaceId} habitual={espacios[0].id} key={user.spaceId} nombre={user.spaceName} />;
}
