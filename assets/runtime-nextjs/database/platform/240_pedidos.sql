-- Pedidos: un cliente pide que se haga un proceso, sin usuario, desde un enlace propio.
--
-- Hasta acá, pedir algo que el equipo sabe hacer era un mensaje suelto: los datos llegaban a
-- medias y el resultado volvía por otro lado. Un pedido es lo que va entre el proceso y la
-- iteración: junta lo que el proceso necesita para empezar, dice en qué está y devuelve el
-- resultado en el mismo lugar.
--
-- El enlace es de un proceso, y por lo tanto de un solo dueño. No se guarda el enlace: se
-- guarda su id, y la dirección lleva una firma que sólo el servidor puede hacer
-- (`platform/pedidos/enlace.ts`). Leer esta tabla no alcanza para entrar.
--
-- `propuesta` es lo que quien lo hizo presenta para revisar; `entrega`, lo que una persona
-- aprobó. El cliente sólo ve `entrega`.

CREATE TABLE IF NOT EXISTS app_order_link (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proceso_id uuid NOT NULL,
  created_by uuid REFERENCES app_user(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS app_order_link_vigente_idx ON app_order_link (proceso_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS app_order (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL REFERENCES app_order_link(id) ON DELETE CASCADE,
  proceso_id uuid NOT NULL,
  numero integer NOT NULL CHECK (numero > 0),
  -- La manda el formulario: enviarlo dos veces deja un solo pedido.
  envio uuid NOT NULL,
  titulo text NOT NULL CHECK (length(titulo) BETWEEN 1 AND 200),
  solicitante text NOT NULL CHECK (length(solicitante) BETWEEN 1 AND 120),
  datos jsonb NOT NULL,
  estado text NOT NULL DEFAULT 'recibido'
    CHECK (estado IN ('recibido', 'esperando_cliente', 'en_curso', 'en_revision', 'entregado', 'cancelado')),
  iteracion_id uuid,
  propuesta jsonb,
  entrega jsonb,
  tomado_por uuid REFERENCES app_user(id) ON DELETE SET NULL,
  entregado_por uuid REFERENCES app_user(id) ON DELETE SET NULL,
  entregado_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (proceso_id, numero),
  UNIQUE (link_id, envio),
  CHECK (estado <> 'entregado' OR entrega IS NOT NULL),
  CHECK (estado <> 'en_revision' OR (propuesta IS NOT NULL AND iteracion_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS app_order_estado_idx ON app_order (estado, created_at);

-- `interno` es lo que se dice el equipo (por ejemplo, qué rehacer): nunca sale al cliente.
CREATE TABLE IF NOT EXISTS app_order_message (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES app_order(id) ON DELETE CASCADE,
  de text NOT NULL CHECK (de IN ('cliente', 'equipo', 'interno')),
  texto text NOT NULL CHECK (length(texto) BETWEEN 1 AND 4000),
  autor uuid REFERENCES app_user(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS app_order_message_order_idx ON app_order_message (order_id, created_at);

-- Como el resto de las tablas: RLS sin políticas, cerrada para cualquier API de datos del proveedor.
ALTER TABLE app_order_link ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_order ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_order_message ENABLE ROW LEVEL SECURITY;
