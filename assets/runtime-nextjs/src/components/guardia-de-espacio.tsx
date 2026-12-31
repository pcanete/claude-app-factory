"use client";

import { useEffect, useState } from "react";

/**
 * Dos pestañas, dos espacios. El espacio elegido es uno por navegador: si en otra pestaña se
 * cambió, lo que se guarde desde ésta iría a parar al otro. Entonces ésta deja de guardar y pide
 * recargarse. `habitual` es el que se abre cuando no hay ninguno elegido.
 */
export function GuardiaDeEspacio({ cookie, espacio, nombre, habitual }: { cookie: string; espacio: string; nombre: string; habitual: string }) {
  const [cambio, setCambio] = useState(false);
  useEffect(() => {
    const elegido = () => document.cookie.split("; ").find((c) => c.startsWith(`${cookie}=`))?.slice(cookie.length + 1) || habitual;
    const mirar = () => { const otro = elegido() !== espacio; setCambio(otro); return otro; };
    // En la fase de captura y sobre window: corre antes que React y que cualquier formulario.
    const frenar = (evento: Event) => {
      if (!mirar()) return;
      const formulario = evento.target instanceof HTMLFormElement ? evento.target : null;
      if (formulario?.dataset.cambiaEspacio) return;
      evento.preventDefault();
      evento.stopImmediatePropagation();
    };
    mirar();
    window.addEventListener("submit", frenar, true);
    window.addEventListener("focus", mirar);
    document.addEventListener("visibilitychange", mirar);
    return () => {
      window.removeEventListener("submit", frenar, true);
      window.removeEventListener("focus", mirar);
      document.removeEventListener("visibilitychange", mirar);
    };
  }, [cookie, espacio, habitual]);
  if (!cambio) return null;
  return (
    <div className="notice error" role="alert">
      <strong>Cambiaste de espacio en otra pestaña.</strong> Esta sigue mostrando «{nombre}» y no va a guardar nada.{" "}
      <button className="text-button" onClick={() => window.location.assign("/")} type="button">Abrir el espacio actual</button>
    </div>
  );
}
