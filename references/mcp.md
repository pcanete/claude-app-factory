# Acceso de agentes mediante MCP

Este contrato se aplica cuando Riel, Codex, Claude u otro coordinador necesita leer u operar los datos de una aplicación generada. La fábrica y el agente son sistemas separados: la aplicación generada controla autenticación, autorización, datos y auditoría; el agente externo aporta su propio modelo y orquestación.

## Superficie de herramientas

El runtime expone Streamable HTTP sin estado en `/api/mcp` mediante el SDK oficial de MCP para TypeScript.

Con varias organizaciones en la instalación, una persona conecta cada espacio por separado en `/api/mcp/e/<espacio>`; `/api/mcp` a secas es el primero en que estuvo. La credencial de un agente vale sólo para su espacio. Ver [espacios.md](espacios.md).

Herramientas de lectura:

- `list_entities`: descubre entidades autorizadas;
- `describe_entity`: describe campos, relaciones, adjuntos y capacidades;
- `count_records`: cuenta una consulta acotada;
- `query_records`: busca, filtra, ordena y pagina hasta 100 registros;
- `get_record`: obtiene un registro por UUID;
- `export_snapshot`: exporta hasta 10 entidades y 100 registros por entidad con huella de contenido.

`read_attachment` devuelve una imagen como bloque de imagen de MCP, no como texto en base64: una
imagen dentro de un JSON es, para la IA que la recibe, un bloque de letras; como imagen, la puede
mirar. Los demás archivos vuelven en base64, como siempre.

Herramientas de escritura:

- `create_record`: crea un registro;
- `update_record`: modifica exclusivamente los campos enviados;
- `delete_record`: elimina un registro y sus adjuntos con confirmación explícita.

No se ofrece SQL arbitrario, ejecución de código ni acceso directo a tablas internas.

Cada herramienta declara qué hace con los datos mediante las anotaciones de MCP: si sólo lee
(`readOnlyHint`), si pisa o borra lo que había (`destructiveHint`), si repetirla tiene efecto
(`idempotentHint`) y si toca algo fuera de la aplicación (`openWorldHint`; ninguna lo hace). Los
clientes usan esas marcas para decidir cuándo pedir confirmación: sin ellas, ChatGPT la pide en
cada llamada, también para leer. Las marcas viven en un solo lugar,
`src/platform/mcp/annotations.ts`; `scripts/test-mcp-annotations.mjs` falla si una herramienta se
registra sin la suya o si una que modifica datos queda marcada como lectura. Son una pista para
el cliente, no un control: los permisos siguen en el servidor.

Si la AppSpec tiene las entidades `proceso` e `iteracion`, se suman cuatro herramientas
(`como_se_hace`, `registrar_iteracion`, `iteraciones_de_proceso`, `adjuntar_a_iteracion`), los
prompts `registrar`, `reproducir` y `mejorar_proceso`, y las instrucciones de servidor le dicen a
la IA que traiga cómo se hace algo antes de improvisarlo y que registre lo que sale bien. El
contrato está en [`procesos.md`](procesos.md).

## Instrucciones de servidor

Todo cliente MCP recibe, al conectarse y antes de llamar a ninguna herramienta, las
instrucciones del servidor. Son el manual de inducción: le dicen a cualquier IA —la de la
organización o la que cada persona compró— dónde está, como quién opera y por dónde empezar,
sin instalar nada.

La fábrica pone una base mínima: el nombre y la descripción de la aplicación, el nombre y el rol
de quien se conecta, a nombre de quién queda lo que escriba, el identificador de persona que tiene
que usar en los campos `person` (el suyo, o el de quien responde por el agente), y que empiece por
`list_entities`. Sin ese identificador una IA no puede ponerse a sí misma como responsable de nada:
no hay herramienta que responda "quién soy".
El resto lo escribe la organización en la configuración, bajo `mcp` / `instrucciones`, y se
cambia sin desplegar:

```json
{
  "general": "Todo trabajo de un cliente se registra en una instancia de su proceso.",
  "roles": {
    "colaborador": "Empezá buscando las instancias en cola de tu etapa.",
    "director": "Revisá las instancias en revisión antes que las nuevas."
  }
}
```

Cada rol recibe lo general más lo suyo, nunca lo de otro rol. Un texto plano en lugar del objeto
se envía a todos. Si la configuración falta, está mal formada o no se puede leer, la conexión
sigue con la base: unas instrucciones ausentes empobrecen la sesión, y un servidor que no arranca
la impide. El total se recorta a 16.000 caracteres.

Escribirlas requiere el alcance de configuración, como cualquier otra opción del sistema.

## Archivos

`list_attachments` devuelve la metadata de los archivos de un registro —nombre, tipo, tamaño y
hash— sin el contenido. `read_attachment` devuelve el contenido en base64 junto con su `sha256`,
que el agente puede verificar antes de usarlo.

El permiso se resuelve sobre la entidad dueña del archivo y exige `read`, así que conocer el
identificador de un archivo no permite saltear la matriz de permisos. Ambas herramientas quedan
registradas en la actividad del agente como cualquier otra.

El límite sigue siendo el del adaptador incluido: 4 MB por archivo almacenados en PostgreSQL. Un
agente que necesite archivos grandes requiere un adaptador de almacenamiento propio.

## Identidad, alcances y autorización

Después de aplicar migraciones, creá una credencial distinta por agente:

```bash
pnpm mcp:agent:create -- --name "Riel" --role admin --access write --expires-days 90
```

Los niveles disponibles son:

- `read`: `schema:read` y `records:read`;
- `write`: agrega `records:write` para crear y actualizar;
- `full`: agrega también `records:delete`;
- `admin`: agrega `settings:read` y `settings:write`.

La configuración del sistema no viene incluida en `full` a propósito: cambiar cómo se
comporta la aplicación es una superficie distinta de leer y escribir sus datos, y se
otorga eligiéndola. Aun otorgada, sólo sirve si además el rol de la credencial tiene la
capacidad `manage_users`: el alcance habilita, el rol autoriza, y hacen falta los dos.

El token se imprime una sola vez. Guardalo como secreto del agente consumidor; PostgreSQL conserva sólo su hash SHA-256. El rol debe existir en AppSpec. Una operación se autoriza únicamente cuando coinciden el alcance de la credencial y el permiso `list`, `read`, `create`, `update` o `delete` de ese rol sobre la entidad. Y un agente nunca puede más que su persona (2.17.0): si el rol de quien responde por él no tiene ese permiso, el agente tampoco, aunque la credencial tenga uno más alto; bajarle el rol a la persona baja a sus agentes en el acto. Lo mismo vale para la configuración del sistema: un token de sólo lectura emitido para un rol administrador no puede escribirla.

Todo cambio de configuración por MCP queda en `app_audit_log` con la identidad de quien lo hizo —`agent_id` para una credencial de agente, `actor_id` para una persona por OAuth—, igual que si se hubiera hecho desde el panel.

Conectá `https://<host>/api/mcp` con `Authorization: Bearer <token>`. En Vercel se admiten automáticamente la URL del deployment, la rama y el dominio estable indicado por `VERCEL_PROJECT_PRODUCTION_URL`. Configurá correctamente `NEXT_PUBLIC_APP_URL` y usá `MCP_ALLOWED_HOSTS` sólo para hosts adicionales explícitos.

## Seguridad de las mutaciones

Cada creación, actualización o eliminación:

- exige `idempotencyKey` única para el agente y la intención;
- rechaza reutilizar la misma clave con una entrada diferente;
- valida campos y relaciones contra AppSpec;
- ejecuta las mismas reglas deterministas que la interfaz humana;
- se realiza en una transacción PostgreSQL;
- registra la mutación en `app_audit_log` con `agent_id` y `agent_event_id`;
- limita la entrada a 100 campos y 64 KB;
- respeta un máximo de 120 herramientas por agente y minuto.

`delete_record` requiere además `records:delete` y `confirm: true`. Cuando una entidad necesite aprobación humana, segregación de funciones o efectos externos, debe añadirse un adaptador específico; no se debe debilitar este núcleo genérico.

## Trazabilidad

Toda llamada crea un `app_agent_event` antes de acceder a registros y finaliza como completada o fallida. Se almacenan agente, herramienta, entidad opcional, resumen acotado de entrada, cantidad de resultados, duración y error. Los valores enviados en una mutación se resumen mediante nombres de campos y una huella; no se guardan credenciales en texto plano ni registros devueltos.

Las mutaciones generan además el mismo evento de auditoría transaccional que una operación humana, enlazado con la identidad y la ejecución MCP.

Desactivá o hacé vencer la credencial en `app_agent` cuando deje de utilizarse. Nunca compartas una misma credencial entre agentes o ambientes independientes.

El asistente embebido es opcional e independiente. MCP debe funcionar aunque la aplicación no tenga claves de OpenAI, Anthropic o AI Gateway.

## Conectar una credencial de agente

`/agents` arma el bloque para pegar, ya resuelto para Claude Code, Codex, archivo de configuración o
datos sueltos. Dos decisiones que parecen detalles y evitan los dos problemas más comunes:

**El nombre de la conexión lo deriva el servidor**, con la clave de la aplicación adelante:
`mi-app-claude`, no `factory`. Cada cliente MCP guarda sus servidores en una lista donde el
nombre es la clave, así que dos entradas con el mismo nombre no dan error: **la segunda reemplaza a la
primera** y una conexión desaparece sin aviso. Con dos aplicaciones generadas por esta fábrica en la
misma máquina, el nombre genérico garantiza el choque. Al crear un agente, el servidor además rechaza
un nombre cuyo derivado ya exista.

**La credencial no va dentro del comando.** Se guarda primero en una variable de entorno y el comando
la nombra:

```powershell
[Environment]::SetEnvironmentVariable("MI_APP_CLAUDE_TOKEN", "<credencial>", "User")
claude mcp add --transport http mi-app-claude --scope user https://<host>/api/mcp --header 'Authorization: Bearer ${MI_APP_CLAUDE_TOKEN}'
```

Las comillas simples importan: sin ellas el shell expande `${...}` antes de tiempo y el valor termina
escrito en la configuración, que es justo lo que se quiere evitar. Un comando con la credencial adentro
queda en el historial del shell, en texto plano, para siempre.

Después de guardar la variable hay que cerrar y volver a abrir el cliente para que la lea.

## Conectar un cliente MCP remoto (Claude, ChatGPT)

Un cliente remoto no puede recibir un token pegado a mano: llega sin credencial, recibe un `401` con
`WWW-Authenticate`, y desde ahí descubre dónde autenticarse. Esa cadena la sirve la aplicación sola.
Lo que hay que preparar es del lado del proveedor de identidad.

### Por qué falla la primera vez

El cliente intenta **registrarse solo** (RFC 7591). Si el servidor de autorización no publica
`registration_endpoint`, no puede, y el cliente pide un **Client ID** ya creado. Con Clerk hay dos
caminos, y la diferencia importa:

| | Registro dinámico | Aplicación OAuth creada a mano |
|---|---|---|
| Qué abre | un endpoint público donde **cualquiera** registra aplicaciones contra tu instancia | nada |
| Riesgo | alguien registra una con nombre creíble y se la ofrece a tus usuarios para que la aprueben | ninguno |
| Efecto secundario | la pantalla de consentimiento queda forzada y ya no se puede desactivar | ninguno |
| Cuándo conviene | una plataforma abierta a integraciones de terceros | conectar unos pocos clientes conocidos |

Para conectar dos o tres clientes propios, **la aplicación creada a mano es la opción correcta**. El
registro dinámico resuelve un problema de escala que no se tiene.

### El procedimiento

1. En el panel de Clerk, instancia de **producción**: `Configure → OAuth applications → Add`.
2. Nombre el del cliente (una aplicación por cliente: así se revocan por separado).
3. **Public activado.** Habilita PKCE, que es la razón por la que al cliente le alcanza con el Client
   ID y no necesita un secreto.
4. **Pantalla de consentimiento activada.** Es la que deja ver qué permisos se otorgan.
5. Alcances `email`, `profile` y `offline_access`. El último permite renovar la sesión sin volver a
   autorizar cada vez.
6. Guardá el Client ID. Clerk muestra además un Client Secret una sola vez: con `Public` activado no
   se usa, y si algún día hace falta se regenera.
7. **Agregá la URL de retorno del cliente y guardá.** Para Claude es
   `https://claude.ai/api/mcp/auth_callback`.
8. Pegá el Client ID en el conector.

### El paso que se pasa por alto

En el paso 7, cargar la URL la muestra en pantalla como una etiqueta **pero todavía no la guarda**:
aparece una barra de `Unsaved changes` con un botón `Save`. Si no se confirma, el conector falla con:

> The 'redirect_uri' parameter does not match any of the OAuth 2.0 Client's pre-registered redirect urls.

El mensaje sugiere que la URL está mal escrita, y en realidad no hay ninguna registrada. Después de
guardar, conviene recargar la página y comprobar que la URL figura en la lista.

### Cómo averiguar la URL exacta de un cliente

No la adivines: si no coincide carácter por carácter, el intento se rechaza. Cada intento fallido
queda en `Logs` de la instancia, y el evento `oauth_authorization.failed` incluye el `redirect_uri`
que el cliente envió, junto con el `oauth_client_id`. Ese registro es la fuente: dice exactamente qué
pidió el cliente, y comparándolo con lo registrado se ve de qué lado está el problema.

## Al probar el endpoint a mano

El servidor responde `text/event-stream`, así que un cliente que espere JSON plano tiene que quedarse
con la línea `data:` de la respuesta.

Y una advertencia que cuesta un rato descubrir: **no pases el JSON por el shell en Windows.** Git Bash
con una configuración regional que no sea UTF-8 reemplaza cada carácter acentuado por `U+FFFD` antes
de que `curl` lo envíe, y los datos llegan corruptos a la base. Parece un defecto del servidor y no lo
es: el mismo pedido enviado desde Node con `fetch` llega intacto.

Si al probar aparecen acentos rotos, verificá el cliente antes que la aplicación.
