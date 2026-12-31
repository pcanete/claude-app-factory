-- Un enlace por cliente final, y archivos que manda el cliente.
--
-- Hasta acá un proceso tenía un solo enlace y quien lo abría veía todos sus pedidos: alcanzaba
-- mientras el proceso era de un solo cliente. Quien hace lo mismo para muchos (un estudio, una
-- agencia) necesita darle a cada uno el suyo.
--
-- `destino` es a quién se le dio el enlace, y queda aunque la dirección cambie: anular una y
-- crear otra para el mismo destino le devuelve sus pedidos. Un cliente ve los de su destino y
-- ningún otro. Los enlaces que ya existían de un mismo proceso eran del mismo cliente: quedan
-- con el mismo destino.

ALTER TABLE app_order_link ADD COLUMN IF NOT EXISTS destino uuid;
ALTER TABLE app_order_link ADD COLUMN IF NOT EXISTS nombre text NOT NULL DEFAULT '' CHECK (length(nombre) <= 120);
UPDATE app_order_link AS enlace
   SET destino = (SELECT primero.id FROM app_order_link AS primero
                   WHERE primero.proceso_id = enlace.proceso_id ORDER BY primero.created_at, primero.id LIMIT 1)
 WHERE enlace.destino IS NULL;
ALTER TABLE app_order_link ALTER COLUMN destino SET DEFAULT gen_random_uuid();
ALTER TABLE app_order_link ALTER COLUMN destino SET NOT NULL;

DROP INDEX IF EXISTS app_order_link_vigente_idx;
CREATE UNIQUE INDEX IF NOT EXISTS app_order_link_destino_vigente_idx ON app_order_link (destino) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS app_order_link_proceso_idx ON app_order_link (proceso_id);
CREATE INDEX IF NOT EXISTS app_order_link_destino_idx ON app_order_link (destino);

-- Lo que manda el cliente. Los bytes van al almacén; acá queda qué es y de qué pedido.
-- Nace sin pedido, atado al formulario que lo está mandando (`envio`), y se une al pedido o al
-- mensaje cuando ese formulario se envía. Lo que nunca se envió se borra a los dos días.
CREATE TABLE IF NOT EXISTS app_order_file (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL REFERENCES app_order_link(id) ON DELETE CASCADE,
  order_id uuid REFERENCES app_order(id) ON DELETE CASCADE,
  message_id uuid REFERENCES app_order_message(id) ON DELETE SET NULL,
  envio uuid NOT NULL,
  campo text NOT NULL CHECK (length(campo) BETWEEN 1 AND 100),
  object_key text NOT NULL UNIQUE CHECK (length(object_key) BETWEEN 1 AND 1024),
  original_name text NOT NULL CHECK (length(original_name) BETWEEN 1 AND 255),
  content_type text NOT NULL CHECK (length(content_type) BETWEEN 3 AND 127),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  md5 text NOT NULL CHECK (md5 ~ '^[0-9a-f]{32}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS app_order_file_order_idx ON app_order_file (order_id, created_at);
CREATE INDEX IF NOT EXISTS app_order_file_envio_idx ON app_order_file (link_id, envio);
CREATE INDEX IF NOT EXISTS app_order_file_message_idx ON app_order_file (message_id);

ALTER TABLE app_order_file ENABLE ROW LEVEL SECURITY;
