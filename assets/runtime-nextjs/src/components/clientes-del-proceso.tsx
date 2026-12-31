import { anularEnlaceAction, crearEnlaceAction, nombrarClienteAction, renovarEnlaceAction } from "@/app/pedidos/actions";
import { Copiar } from "@/components/copiar";

type Cliente = { destino: string; nombre: string; url: string | null; pedidos: number };

/** Los clientes que piden este proceso, cada uno con su enlace: ninguno ve los pedidos de otro. */
export function ClientesDelProceso({ clientes, familia, retirado }: { clientes: Cliente[]; familia: string; retirado: boolean }) {
  return (
    <>
      {clientes.map((c) => {
        const campos = <><input name="familia" type="hidden" value={familia} /><input name="destino" type="hidden" value={c.destino} /></>;
        return (
          <div className="order-client" key={c.destino}>
            <p><strong>{c.nombre || "Cliente sin nombre"}</strong> <span className="table-secondary">{c.pedidos === 1 ? "1 pedido" : `${c.pedidos} pedidos`}{c.url ? "" : " · sin enlace"}</span></p>
            {c.url && (
              <div className="sheet-ask">
                <a className="record-link order-link" href={c.url} rel="noreferrer" target="_blank">{c.url}</a>
                <Copiar texto={c.url} />
              </div>
            )}
            <details className="case-cancel" open={!c.nombre}>
              <summary>{c.nombre ? "Cambiar" : "Ponerle nombre"}</summary>
              <form action={nombrarClienteAction} className="order-client-form">
                {campos}
                <input aria-label="Nombre del cliente" className="control" defaultValue={c.nombre} maxLength={120} name="cliente" placeholder="Nombre del cliente" required />
                <button className="button secondary" type="submit">Guardar el nombre</button>
              </form>
              {!retirado && (
                <form action={renovarEnlaceAction} className="order-client-form">
                  {campos}
                  <button className="button secondary" type="submit">{c.url ? "Cambiar la dirección" : "Darle un enlace"}</button>
                  <span className="field-help">{c.url ? "La actual deja de funcionar y hay que mandarle la nueva. Sus pedidos siguen." : "Vuelve a ver sus pedidos."}</span>
                </form>
              )}
              {c.url && (
                <form action={anularEnlaceAction} className="order-client-form">
                  {campos}
                  <button className="button danger" type="submit">Anular el enlace</button>
                  <span className="field-help">Deja de funcionar en el acto. Los pedidos no se borran.</span>
                </form>
              )}
            </details>
          </div>
        );
      })}
      {!retirado && (
        <form action={crearEnlaceAction} className="order-client-form order-client">
          <input name="familia" type="hidden" value={familia} />
          <input aria-label="Nombre del cliente nuevo" className="control" maxLength={120} name="cliente" placeholder="Nombre del cliente" required />
          <button className="button secondary" type="submit">Crear su enlace</button>
          <span className="field-help">Quien lo tenga puede pedir y ver los pedidos de ese cliente, sin usuario. No ve los de otros, ni el método, ni las notas.</span>
        </form>
      )}
    </>
  );
}
