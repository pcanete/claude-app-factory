-- ESPACIOS: una instalación, varias organizaciones, ninguna ve a la otra.
--
-- La separación la impone la base, no cada consulta. La aplicación entra a cada operación con
-- el rol `app_space_member` y el espacio puesto en `app.space`; las políticas de fila dejan ver
-- y escribir sólo lo de ese espacio. Sin espacio puesto no se ve nada: un olvido rompe una
-- pantalla, nunca abre los datos de otro.
--
-- La persona es una sola (`app_user`, un mail). Lo que puede hacer está en `app_membership`:
-- la misma persona dirige un espacio y es colaboradora en otro.

CREATE TABLE IF NOT EXISTS app_space (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  active boolean NOT NULL DEFAULT TRUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Todo lo que ya existe queda en un primer espacio.
INSERT INTO app_space (slug, name)
SELECT 'principal', 'Principal' WHERE NOT EXISTS (SELECT 1 FROM app_space);

CREATE TABLE IF NOT EXISTS app_membership (
  space_id uuid NOT NULL REFERENCES app_space(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  role_key text NOT NULL REFERENCES app_role(key) ON UPDATE CASCADE ON DELETE RESTRICT,
  -- El titular da y saca permisos y nadie lo puede sacar. Uno por espacio.
  owner boolean NOT NULL DEFAULT FALSE,
  active boolean NOT NULL DEFAULT TRUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, user_id),
  CHECK (NOT owner OR active)
);
CREATE UNIQUE INDEX IF NOT EXISTS app_membership_owner_idx ON app_membership (space_id) WHERE owner;
CREATE INDEX IF NOT EXISTS app_membership_user_idx ON app_membership (user_id);

INSERT INTO app_membership (space_id, user_id, role_key, active)
SELECT (SELECT id FROM app_space ORDER BY created_at, id LIMIT 1), id, role_key, active FROM app_user
ON CONFLICT DO NOTHING;

-- El espacio de la operación en curso. NULL si nadie lo puso: con NULL ninguna política da verdadero.
CREATE OR REPLACE FUNCTION app_current_space() RETURNS uuid
  LANGUAGE sql STABLE SET search_path = pg_catalog, public
AS $$ SELECT nullif(current_setting('app.space', true), '')::uuid $$;

-- A qué espacio va una fila nueva. Si no hay ninguno puesto y existe uno solo, es ése: así la
-- versión anterior de la aplicación sigue escribiendo mientras se publica la nueva. Con dos o
-- más espacios devuelve NULL y la fila se rechaza.
CREATE OR REPLACE FUNCTION app_space_for_insert() RETURNS uuid
  LANGUAGE sql STABLE SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(app_current_space(),
    (SELECT (array_agg(id))[1] FROM app_space HAVING count(*) = 1))
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_space_member') THEN
    CREATE ROLE app_space_member NOLOGIN;
  END IF;
  IF NOT pg_has_role(current_user, 'app_space_member', 'MEMBER')
     OR NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    EXECUTE format('GRANT app_space_member TO %I', current_user);
  END IF;
END $$;

/*
 * Pone una tabla bajo la regla. La llama `apply-migrations.mjs` con todas las tablas al final de
 * cada corrida, así que una entidad nueva nace separada sin que nadie se acuerde. Repetirla no
 * cambia nada.
 */
CREATE OR REPLACE FUNCTION app_space_protect(tabla text) RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  filas bigint;
  unico uuid;
  r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = tabla AND column_name = 'space_id') THEN
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN space_id uuid', tabla);
    EXECUTE format('SELECT count(*) FROM public.%I', tabla) INTO filas;
    IF filas > 0 THEN
      SELECT (array_agg(id))[1] INTO unico FROM app_space HAVING count(*) = 1;
      IF unico IS NULL THEN
        RAISE EXCEPTION 'La tabla % ya tiene datos y hay más de un espacio: no se puede saber de quién son.', tabla;
      END IF;
      -- Sin disparadores: agregar el espacio no es una edición, no mueve updated_at.
      EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', tabla);
      EXECUTE format('UPDATE public.%I SET space_id = %L', tabla, unico);
      EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', tabla);
    END IF;
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN space_id SET DEFAULT app_space_for_insert(),
                    ALTER COLUMN space_id SET NOT NULL,
                    ADD CONSTRAINT %I FOREIGN KEY (space_id) REFERENCES app_space(id) ON DELETE RESTRICT',
                   tabla, left(tabla, 45) || '_space_fkey');
    EXECUTE format('CREATE INDEX %I ON public.%I (space_id)', left(tabla, 45) || '_space_idx', tabla);
  END IF;

  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tabla);
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = tabla AND policyname = 'app_space_policy') THEN
    -- El subselect hace que se evalúe una vez por consulta y no una por fila.
    EXECUTE format('CREATE POLICY app_space_policy ON public.%I FOR ALL TO app_space_member
                    USING (space_id = (SELECT app_current_space()))
                    WITH CHECK (space_id = (SELECT app_current_space()))', tabla);
  END IF;
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO app_space_member', tabla);
  -- Una fila no se muda de espacio: ni por error ni a propósito.
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = format('public.%I', tabla)::regclass AND tgname = 'app_space_fixed') THEN
    EXECUTE format('CREATE TRIGGER app_space_fixed BEFORE UPDATE OF space_id ON public.%I
                    FOR EACH ROW WHEN (OLD.space_id IS DISTINCT FROM NEW.space_id) EXECUTE FUNCTION app_space_is_fixed()', tabla);
  END IF;

  -- «Único» en una entidad quiere decir único en su espacio. Si no, el rechazo le contaría a
  -- uno que el otro ya tiene ese valor cargado.
  IF tabla NOT LIKE 'app\_%' THEN
    FOR r IN
      SELECT c.conname, (SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.n)
                           FROM unnest(c.conkey) WITH ORDINALITY k(num, n)
                           JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.num) AS columnas
        FROM pg_constraint c
       WHERE c.conrelid = format('public.%I', tabla)::regclass AND c.contype = 'u'
         AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.conrelid AND a.attname = 'space_id' AND a.attnum = ANY (c.conkey))
    LOOP
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', tabla, r.conname);
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I UNIQUE (space_id, %s)', tabla, r.conname, r.columnas);
    END LOOP;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION app_space_is_fixed() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$ BEGIN RAISE EXCEPTION 'Un registro no cambia de espacio.'; END; $$;

/*
 * Las claves foráneas las comprueba la base sin mirar políticas de fila: alguien que supiera el
 * id de un registro ajeno podría apuntarle. Esto lo impide para toda relación entre dos tablas
 * separadas, aunque la consulta no haya pasado por la aplicación.
 */
CREATE OR REPLACE FUNCTION app_space_same() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  destino uuid := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
  igual boolean;
BEGIN
  IF destino IS NULL THEN RETURN NEW; END IF;
  EXECUTE format('SELECT space_id = $1 FROM public.%I WHERE id = $2', TG_ARGV[1]) INTO igual USING NEW.space_id, destino;
  -- Si no existe, lo dice la clave foránea.
  IF igual IS FALSE THEN RAISE EXCEPTION 'El registro relacionado no existe.' USING ERRCODE = 'foreign_key_violation'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app_space_same() FROM PUBLIC;

/* Lo que no es de un espacio: la instalación, las personas y sus preferencias. */
CREATE OR REPLACE FUNCTION app_space_protect_all() RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE t record;
BEGIN
  -- Los permisos van acá y no sueltos en la migración: una copia restaurada suele venir sin
  -- ellos, y alcanza con volver a correr `db:apply` para tenerlos.
  GRANT USAGE ON SCHEMA public TO app_space_member;
  GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO app_space_member;
  GRANT SELECT ON app_space, app_membership, app_user, app_role TO app_space_member;
  GRANT SELECT, INSERT, UPDATE, DELETE ON app_user_setting TO app_space_member;
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN
    ('app_migration', 'app_role', 'app_space', 'app_membership', 'app_user', 'app_user_setting')
  LOOP
    PERFORM app_space_protect(t.tablename);
  END LOOP;

  FOR t IN
    SELECT o.relname AS origen, d.relname AS destino, a.attname AS columna
      FROM pg_constraint c
      JOIN pg_class o ON o.oid = c.conrelid JOIN pg_class d ON d.oid = c.confrelid
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      JOIN pg_attribute b ON b.attrelid = c.confrelid AND b.attnum = c.confkey[1] AND b.attname = 'id'
     WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND c.connamespace = 'public'::regnamespace
       AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = o.oid AND x.attname = 'space_id' AND NOT x.attisdropped)
       AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = d.oid AND x.attname = 'space_id' AND NOT x.attisdropped)
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_trigger
      WHERE tgrelid = format('public.%I', t.origen)::regclass AND tgname = left('app_space_same_' || t.columna, 63));
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OF %I ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION app_space_same(%L, %L)',
                   left('app_space_same_' || t.columna, 63), t.columna, t.origen, t.columna, t.destino);
  END LOOP;
END;
$$;

SELECT app_space_protect_all();

-- Lo único por nombre pasa a ser único por espacio. El hash de una credencial y la dirección de
-- un archivo guardado siguen siendo únicos en toda la instalación.
ALTER TABLE app_setting DROP CONSTRAINT app_setting_pkey;
ALTER TABLE app_setting ADD PRIMARY KEY (space_id, namespace, key);
ALTER TABLE app_agent_mutation DROP CONSTRAINT app_agent_mutation_principal_pkey;
ALTER TABLE app_agent_mutation ADD CONSTRAINT app_agent_mutation_principal_pkey PRIMARY KEY (space_id, principal_id, idempotency_key);
-- Mientras hay un solo espacio se conservan las llaves de antes: la versión anterior de la
-- aplicación las nombra al escribir, y tiene que poder seguir (o volver) sobre esta base.
CREATE UNIQUE INDEX app_setting_un_solo_espacio ON app_setting (namespace, key);
CREATE UNIQUE INDEX app_agent_mutation_un_solo_espacio ON app_agent_mutation (principal_id, idempotency_key);
CREATE OR REPLACE FUNCTION app_space_second() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  DROP INDEX IF EXISTS public.app_setting_un_solo_espacio;
  DROP INDEX IF EXISTS public.app_agent_mutation_un_solo_espacio;
  RETURN NULL;
END;
$$;
CREATE TRIGGER app_space_second AFTER INSERT ON app_space FOR EACH STATEMENT EXECUTE FUNCTION app_space_second();
ALTER TABLE app_resource DROP CONSTRAINT app_resource_nombre_version_key;
ALTER TABLE app_resource ADD CONSTRAINT app_resource_nombre_version_key UNIQUE (space_id, nombre, version);
DROP INDEX app_agent_name_normalized_uidx;
CREATE UNIQUE INDEX app_agent_name_normalized_uidx ON app_agent (space_id, lower(trim(name)));

-- Desde adentro de un espacio se ve ese espacio, quiénes están en él y nada más. Escribir en
-- estas tablas es de la aplicación, no de una consulta de un espacio.
ALTER TABLE app_space ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_membership ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_user ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_role ENABLE ROW LEVEL SECURITY;
CREATE POLICY app_space_policy ON app_space FOR SELECT TO app_space_member USING (id = (SELECT app_current_space()));
CREATE POLICY app_space_policy ON app_membership FOR SELECT TO app_space_member USING (space_id = (SELECT app_current_space()));
CREATE POLICY app_space_policy ON app_role FOR SELECT TO app_space_member USING (TRUE);
CREATE POLICY app_space_policy ON app_user FOR SELECT TO app_space_member
  USING (EXISTS (SELECT 1 FROM app_membership m WHERE m.user_id = app_user.id));
CREATE POLICY app_space_policy ON app_user_setting FOR ALL TO app_space_member
  USING (EXISTS (SELECT 1 FROM app_membership m WHERE m.user_id = app_user_setting.user_id))
  WITH CHECK (EXISTS (SELECT 1 FROM app_membership m WHERE m.user_id = app_user_setting.user_id));
