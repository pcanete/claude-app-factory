# Espacios: varias organizaciones en una instalación (2.15.0)

Una instalación puede alojar a varias organizaciones. Cada una tiene su espacio: su gente, sus
datos, su configuración, sus conectores, sus archivos y su auditoría. Ninguna ve a las demás. Una
aplicación de una sola organización funciona igual que siempre, con un espacio llamado `principal`.

## Quién es quién

- **La persona** es una sola (`app_user`, un correo) aunque esté en varios espacios.
- **La membresía** (`app_membership`) dice qué rol tiene en cada uno.
- **El titular** (uno por espacio) da y saca los permisos. Nadie le cambia el rol ni lo saca, y
  sólo él reparte roles que administran usuarios. Un espacio sin titular se comporta como antes.
- **El correo** se corrige sólo mientras la persona no entró. Después es el que verificó: cambiarlo
  serviría para recibir lo que le den a otro.
- **Quien administra la instalación** es el titular del primer espacio: crea los demás desde
  *Espacios*. Entra en uno nuevo sólo si lo elige al crearlo, y el titular lo ve en *Usuarios* y lo
  puede sacar. Quien opera la base siempre puede ver todo: eso no lo cambia ningún permiso de acá.

## Cómo se separa

Lo hace PostgreSQL, no cada consulta (`database/platform/250_espacios.sql`):

1. Toda tabla con datos tiene `space_id`, y una política de fila que deja ver y escribir sólo el
   espacio en curso. `apply-migrations.mjs` llama a `app_space_protect_all()` al final de cada
   corrida: una entidad nueva nace separada.
2. `sql` y `withTransaction` abren cada operación con el rol `app_space_member` y el espacio en
   `app.space`. Sin espacio, fallan; y si se saltearan ese control, la base no devuelve nada.
3. Una relación no puede apuntar a un registro de otro espacio, y un registro no cambia de espacio.
4. `sqlSistema` y `transaccionSistema` no filtran. Los usan sólo los archivos de la lista de
   `scripts/test-espacios-codigo.mjs`.

El espacio sale de la sesión; de la credencial o la dirección, en el MCP (`/api/mcp/e/<espacio>`);
y del registro firmado, en los enlaces de pedidos y los tickets de subida. `/api/mcp` a secas es,
para una persona, el primer espacio en que estuvo: nunca cambia solo a otro.

Una función propia que corra sin sesión (un webhook, una tarea programada) tiene que averiguar el
espacio con su propia llave y correr adentro de `enEspacio`.

## Dos pestañas

El espacio elegido es uno por navegador. Si cambia en otra pestaña, los formularios de la que quedó
atrás no se envían hasta recargarla (`components/guardia-de-espacio.tsx`). Es una ayuda para no
cargar algo en el lugar equivocado, no una barrera de seguridad: la persona tiene permiso en los dos.

## Actualizar una aplicación que ya tiene datos

Todo lo existente pasa al espacio `principal`, sin titular. Para nombrarlo, una migración propia en
`database/custom/` con `UPDATE app_space …` y `UPDATE app_membership SET owner = TRUE …`, o
`pnpm auth:bootstrap --titular` con `BOOTSTRAP_ADMIN_EMAIL`. Sin `--titular`, ese comando no le cambia
nada a quien ya está: corre en cada publicación.

Mientras haya un solo espacio, la versión anterior de la aplicación sigue funcionando sobre la base
ya migrada y se puede volver atrás. Al crear el segundo, ya no.

El rol de la base que corre las migraciones tiene que poder crear roles. Al restaurar una copia en
un servidor nuevo, creá antes el rol (`CREATE ROLE app_space_member NOLOGIN`) y corré después
`pnpm db:apply`, que le devuelve los permisos.
