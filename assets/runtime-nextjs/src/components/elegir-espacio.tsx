"use client";

import { elegirEspacioAction } from "@/app/spaces/actions";

/** En qué organización está. Aparece sólo para quien está en más de una. */
export function ElegirEspacio({ actual, espacios }: { actual: string; espacios: Array<{ id: string; name: string }> }) {
  return (
    <form action={elegirEspacioAction} className="space-switch" data-cambia-espacio="si">
      <select aria-label="Espacio" className="control" defaultValue={actual} key={actual} name="espacio" onChange={(evento) => evento.currentTarget.form?.requestSubmit()}>
        {espacios.map((espacio) => <option key={espacio.id} value={espacio.id}>{espacio.name}</option>)}
      </select>
      <noscript><button className="button secondary" type="submit">Ir</button></noscript>
    </form>
  );
}
