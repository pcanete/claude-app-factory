import { marcas } from "@/platform/mcp/annotations";
import "server-only";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { runtimeSpec } from "@/lib/spec";
import type { AgentPrincipal } from "@/platform/mcp/store";
import {
  adjuntarAIteracion,
  borrarProducido,
  comoSeHace,
  administraProcesos,
  confirmarProducido,
  confirmarRecurso,
  descargarProducido,
  iteracionesDeProceso,
  mejorarProceso,
  motorDisponible,
  publicarRecurso,
  registrarIteracion,
  relacionDeDueno,
  subirProducido,
} from "@/platform/processes/engine";
import { almacenConfigurado } from "@/platform/storage/almacen";
import { NOMBRE_DE_RECURSO, TIPOS_DE_CAMPO, TIPOS_DE_RECURSO, TIPOS_DE_REQUISITO, type Pide, type TipoDeCampo, type TipoRecurso, type TipoRequisito } from "@/platform/processes/definition";

type ResultadoMcp = {
  content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }>;
  structuredContent: Record<string, unknown>;
};

/** El rastreo de `server.ts`: deja la actividad del agente igual que cualquier otra herramienta. */
export type Rastreo = (
  herramienta: string,
  entrada: Record<string, unknown>,
  ejecutar: (agentEventId?: string) => Promise<{ value: Record<string, unknown>; resultCount?: number }>,
) => Promise<ResultadoMcp>;

const textos = z.array(z.string().max(4_000)).max(100);

// La ficha de un proceso, igual para crearlo y para mejorarlo. Qué es obligatorio lo decide
// el motor (`faltasDeFicha`), no el esquema: así el panel y el MCP exigen lo mismo.
const ficha = z.object({
  resumen: z.string().min(10).max(200).describe("Qué hace, en una línea."),
  entrada: z.string().max(500).describe("Qué hay que darle para empezar."),
  entrega: z.string().max(500).describe("Qué entrega."),
  pedido_ejemplo: z.string().max(300).optional().describe("La frase para pedírselo a una IA."),
  skill: z.object({
    nombre: z.string().min(1).max(120),
    repo: z.string().url().max(500).describe("La dirección (https://…) del repositorio de la skill."),
  }).optional().describe("La skill con que se hace. Si no hay skill, mandá metodo."),
});
const requisitos = z.array(z.object({
  nombre: z.string().min(1).max(200),
  tipo: z.enum(TIPOS_DE_REQUISITO as unknown as [TipoRequisito, ...TipoRequisito[]]),
  verificar: z.string().min(1).max(1_000).describe("Cómo se comprueba en una máquina que está: un comando o qué mirar."),
  instalar: z.string().max(1_000).optional().describe("Qué hacer si falta."),
})).min(1).max(50).describe("Lo que la máquina tiene que tener: skills, librerías, programas, conectores, variables y archivos.");
const registro = z.array(z.object({
  clave: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/).describe("En minúsculas, sin espacios: «deportista»."),
  descripcion: z.string().min(1).max(500),
  requerido: z.boolean().optional().describe("Por defecto, sí."),
})).min(1).max(50).describe("Los datos que cada iteración tiene que dejar. Carpeta, archivos, receta, skill y conversación se registran siempre.");
const carpeta = z.string().max(500).describe("La carpeta de Dropbox donde va cada iteración: «/Clientes/<cliente>/…/piezas/». Con almacén propio es opcional, una referencia.");
const metodo = z.string().max(20_000).describe("Cómo se hace, en markdown. Sólo si no hay skill.");
const recursos = z.array(z.string().regex(NOMBRE_DE_RECURSO)).max(30).describe("Los recursos publicados que el proceso trae (skills y carpetas de archivos), por nombre: quien lo repite los instala desde como_se_hace. Se reemplaza la lista entera.");
const pide = z.object({
  titulo: z.string().min(3).max(120).describe("Lo que lee el cliente arriba de su página: «Pedí el carrusel de un usado»."),
  intro: z.string().max(600).optional().describe("Una o dos frases: qué recibe y en cuánto tiempo."),
  campos: z.array(z.object({
    clave: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/),
    pregunta: z.string().min(2).max(300).describe("Como se la harías al cliente."),
    tipo: z.enum(TIPOS_DE_CAMPO as unknown as [TipoDeCampo, ...TipoDeCampo[]]),
    requerido: z.boolean().optional().describe("Por defecto, sí."),
    empieza_con: z.string().url().max(500).optional().describe("Sólo en un enlace: la dirección tiene que estar dentro de ésta."),
    catalogo: z.string().url().max(500).optional().describe("Sólo en un enlace: la API de WordPress con las opciones (https://…/wp-json/wp/v2/<tipo>), para que el cliente elija con foto."),
  })).min(1).max(12),
}).describe("Lo que el proceso le pide al cliente. Con esto, quien administra puede crear en el panel un enlace para que haga pedidos sin usuario. Se reemplaza entero.");

function acotado(valor: unknown, limite: number, etiqueta: string) {
  if (JSON.stringify(valor ?? null).length > limite) throw new Error(`${etiqueta} supera ${Math.round(limite / 1024)} KB.`);
}

/**
 * Cuatro herramientas: cómo se hace algo, registrar una vez que se hizo, ver las veces que
 * se hizo y adjuntar lo liviano para mirarlo. Una quinta, editar_proceso, sólo para el
 * agente de quien administra. Se registran sólo si la AppSpec tiene
 * `proceso` e `iteracion`.
 *
 * Las descripciones son parte del contrato: es lo que lee la IA de quien opera para saber
 * cuándo usarlas.
 */
export function registrarHerramientasDeProcesos(server: McpServer, agent: AgentPrincipal, rastreo: Rastreo) {
  if (!motorDisponible()) return;
  // Con almacén propio lo producido se sube a la aplicación y Dropbox deja de ser obligatorio:
  // las descripciones dicen lo que vale en esta aplicación, no las dos cosas.
  const almacen = almacenConfigurado();
  // Si los procesos pertenecen a algo (un cliente, un área), se pide con ese mismo nombre.
  const dueno = relacionDeDueno();
  const nombreDeDueno = z.string().min(2).max(200);
  const pedirDueno = (dueno ? {
    [dueno.clave]: nombreDeDueno.describe(`${dueno.etiqueta} al que pertenece el proceso: su nombre exacto o su id (query_records sobre ${dueno.entidad}). Cada proceso es de uno solo.`),
  } : {}) as Record<never, never>;
  const cambiarDueno = (dueno ? {
    [dueno.clave]: nombreDeDueno.optional().describe(`${dueno.etiqueta} al que pertenece, por nombre exacto o id. Sólo si cambia.`),
  } : {}) as Record<never, never>;
  /** Pasa el dato pedido con el nombre de la relación al nombre que usa el motor. */
  function conDueno<T extends object>(datos: T): T & { dueno?: string } {
    if (!dueno) return datos;
    const { [dueno.clave]: valor, ...resto } = datos as Record<string, unknown>;
    return { ...resto, ...(typeof valor === "string" ? { dueno: valor } : {}) } as T & { dueno?: string };
  }

  server.registerTool("como_se_hace", {
    annotations: marcas("como_se_hace"),
    description:
      `Cómo se hace algo que el equipo ya sabe hacer: qué tiene que tener esta máquina (requisitos con cómo comprobarlos y cómo instalarlos), con qué skill se hace, ${almacen ? "cómo se sube lo producido a la aplicación" : "dónde se guarda en Dropbox"}, qué hay que registrar al terminar y las últimas veces que se hizo. Usalo antes de empezar cuando la persona pide algo que el equipo ya hizo, comprobá los requisitos en esta máquina y recién después ejecutá.`,
    inputSchema: z.object({
      proceso: z.string().min(2).max(200).describe("El nombre del proceso, por ejemplo «Carrusel P3 Negocios», o su id."),
    }),
  }, async (entrada) => rastreo("como_se_hace", entrada, async () => ({
    value: await comoSeHace(agent, entrada.proceso),
    resultCount: 1,
  })));

  server.registerTool("registrar_iteracion", {
    annotations: marcas("registrar_iteracion"),
    description: almacen
      ? "Registra una vez que se hizo un proceso. Mandá los datos que el proceso pide (como_se_hace los lista en «registro»), la receta armada de esta conversación, la skill con su commit y el enlace a la conversación; carpeta y archivos son opcionales. Si el proceso todavía no existe y administrás, mandá nuevo_proceso con la ficha completa; si no administrás, pedile a quien administra que lo cree. Registrar no termina acá: con el id que devuelve, subí lo producido con subir_producido y confirmar_producido; las láminas que subas quedan solas como vista previa. Sólo si lo producido no tiene imágenes (un video), adjuntá la portada con adjuntar_a_iteracion. Hasta entonces la iteración queda incompleta."
      : "Registra una vez que se hizo un proceso. Antes de llamarla, lo producido tiene que estar en Dropbox y tenés que haber comprobado con el conector de Dropbox que los archivos están en la carpeta: sin carpeta y archivos no se registra. Mandá los datos que el proceso pide (como_se_hace los lista en «registro»), la receta armada de esta conversación, la skill con su commit y el enlace a la conversación. Si el proceso todavía no existe y administrás, mandá nuevo_proceso con la ficha completa; si no administrás, pedile a quien administra que lo cree. Registrar no termina acá: después adjuntá las láminas o la portada con adjuntar_a_iteracion, con el id que devuelve; sin imágenes la iteración queda incompleta.",
    inputSchema: z.object({
      proceso: z.string().max(200).optional().describe("El nombre o el id del proceso."),
      nuevo_proceso: z.object({
        nombre: z.string().min(3).max(120),
        ...pedirDueno,
        ficha,
        requisitos,
        registro,
        carpeta,
        metodo: metodo.optional(),
        recursos: recursos.optional(),
      }).optional().describe("Sólo si es la primera vez que se hace, y sólo si quien registra administra: crea el proceso con su ficha completa en el mismo paso. Los datos de esta iteración tienen que cumplir el registro que declares."),
      titulo: z.string().min(3).max(200).describe("Qué se hizo esta vez, por ejemplo «Federer y On»."),
      carpeta: almacen
        ? z.string().max(1_000).optional().describe("Opcional: si además quedó en una carpeta (Dropbox, Drive), su ruta o enlace. Lo producido se sube igual con subir_producido.")
        : z.string().max(1_000).describe("La carpeta de Dropbox donde quedó lo producido: https://www.dropbox.com/… o /Clientes/…"),
      archivos: almacen
        ? textos.optional().describe("Opcional: los archivos de esa carpeta.")
        : textos.min(1).describe("Los archivos que quedaron en esa carpeta, como los devolvió el conector de Dropbox al comprobarlos."),
      datos: z.record(z.string(), z.unknown()).optional().describe("Los datos que pide el registro del proceso, con su clave."),
      receta: z.object({
        pasos: textos.min(1).describe("Qué se hizo, en orden, para que otra persona lo repita."),
        prompts: textos.optional().describe("Los prompts que funcionaron, textuales."),
        herramientas: textos.describe("Skills, conectores y programas usados. Vacía si ninguno."),
        modelo: z.string().max(200).describe("Sólo el modelo, sin el entorno: «Claude Opus 5.5», «GPT-6»."),
        entorno: z.enum(["claude_code", "claude_ai", "codex", "chatgpt", "otro"]).describe("Desde dónde se hizo: claude_code (Claude Code, en la app de escritorio o la terminal), claude_ai (el chat de Claude, web o app), codex, chatgpt u otro. El mismo modelo en otro entorno no tiene las mismas herramientas."),
        decisiones: textos.describe("Qué se eligió y por qué."),
        descartes: textos.optional().describe("Lo que se probó y no funcionó."),
      }),
      skill: z.string().max(200).optional().describe("Con qué skill y commit se hizo: «carrusel-p3-negocios @ f31eaf4». El commit sale del repositorio de la skill en esta máquina; no lo inventes."),
      conversacion: z.string().max(2_000).optional().describe("El enlace de esta conversación (https://… o claude://…)."),
      reproduccion: z.object({
        salio_igual: z.boolean(),
        que_falto: z.string().max(4_000).optional(),
      }).optional().describe("Sólo si esto fue repetir un proceso siguiendo como_se_hace."),
      estado: z.enum(["en_curso", "terminada", "publicada"]).optional().describe("Opcional."),
      responsable: z.string().uuid().optional().describe("Opcional: el id de la persona que responde por esto."),
    }),
  }, async (entrada) => rastreo("registrar_iteracion", { ...entrada, receta: "(omitida)", datos: "(omitidos)" }, async (eventId) => {
    acotado(entrada.receta, 64_000, "receta");
    acotado(entrada.datos, 64_000, "datos");
    const { nuevo_proceso, ...resto } = entrada;
    return { value: await registrarIteracion(agent, { ...resto, ...(nuevo_proceso ? { nuevo_proceso: conDueno(nuevo_proceso) } : {}) }, eventId), resultCount: 1 };
  }));

  // Sólo lo ve el agente de quien administra: es el único que puede cambiar un proceso.
  if (administraProcesos(agent)) {
    server.registerTool("editar_proceso", {
      annotations: marcas("editar_proceso"),
      description:
        `Mejora un proceso que ya existe: cambiá sólo lo que mandes (ficha, requisitos, registro, carpeta o método${dueno ? `, o ${dueno.clave}` : ""}) y el resto queda como está. Requisitos y registro se reemplazan enteros: mandá la lista completa. El proceso tiene que quedar completo, si no, no se guarda. Lo que es método de la skill va a su repositorio, no acá.`,
      inputSchema: z.object({
        proceso: z.string().min(2).max(200).describe("El nombre o el id del proceso."),
        nombre: z.string().min(3).max(120).optional(),
        ...cambiarDueno,
        ficha: ficha.partial().optional(),
        requisitos: requisitos.optional(),
        registro: registro.optional(),
        carpeta: carpeta.optional(),
        metodo: metodo.optional(),
        recursos: recursos.optional(),
        ...(almacen ? { pide: pide.nullable().optional().describe("Lo que le pide al cliente; null lo saca y el proceso deja de recibir pedidos.") } : {}),
      }),
    }, async ({ proceso, ...cambios }) => rastreo("editar_proceso", { proceso, cambios: Object.keys(cambios) }, async () => ({
      value: await mejorarProceso(agent, proceso, { ...conDueno(cambios), pide: cambios.pide as Pide | null | undefined }),
      resultCount: 1,
    })));
  }

  server.registerTool("iteraciones_de_proceso", {
    annotations: marcas("iteraciones_de_proceso"),
    description:
      `Las veces que se hizo un proceso: quién, cuándo, ${almacen ? "lo producido guardado en la aplicación (bajalo con descargar_producido)" : "dónde quedó en Dropbox"}, con qué skill y commit, la receta, los datos, qué le falta a cada una y, en las reproducciones, si salió igual y qué faltó. Es lo que se mira para mejorar el proceso o su skill.`,
    inputSchema: z.object({
      proceso: z.string().min(2).max(200).describe("El nombre o el id del proceso."),
      limite: z.number().int().min(1).max(100).optional(),
    }),
  }, async (entrada) => rastreo("iteraciones_de_proceso", entrada, async () => {
    const value = await iteracionesDeProceso(agent, entrada.proceso, entrada.limite);
    return { value, resultCount: value.iteraciones.length };
  }));

  server.registerTool("adjuntar_a_iteracion", {
    annotations: marcas("adjuntar_a_iteracion"),
    description:
      `Adjunta imágenes o PDF livianos a una iteración registrada —las láminas de un carrusel, la portada de un video— para que se vean en el panel y otra IA las mire. ${almacen ? "Lo pesado va con subir_producido, y las imágenes que se suben con subir_producido quedan solas como vista previa al confirmarlas: esta herramienta hace falta sólo si lo producido no tiene imágenes (la portada de un video) o para reemplazar la vista previa. Una iteración sin imágenes queda marcada incompleta." : "Lo pesado queda en Dropbox. Es obligatorio para piezas visuales: es parte de registrar, no un paso opcional, y una iteración sin imágenes queda marcada incompleta."} Para no pasar las imágenes en base64 por el chat, usá un script que lea los archivos del disco y llame a esta herramienta por HTTP contra este mismo servidor MCP, con la credencial ya configurada en la máquina (si el repositorio de skills de la organización tiene uno, usá ese). Después comprobá con iteraciones_de_proceso que aparecen.`,
    inputSchema: z.object({
      iteracion: z.string().uuid().describe("El id que devolvió registrar_iteracion."),
      archivos: z.array(z.object({
        nombre: z.string().min(1).max(255).describe("Con el orden si importa: «slide-01.jpg»."),
        tipo: z.string().max(100).describe("image/jpeg, image/png, image/webp o application/pdf."),
        contenido: z.string().max(4_500_000).describe("El archivo en base64."),
      })).min(1).max(10),
    }),
  }, async (entrada) => rastreo("adjuntar_a_iteracion", { iteracion: entrada.iteracion, archivos: entrada.archivos.map((a) => a.nombre) }, async () => {
    const value = await adjuntarAIteracion(agent, entrada.iteracion, entrada.archivos.map((archivo) => ({
      nombre: archivo.nombre,
      tipo: archivo.tipo,
      contenido: Buffer.from(archivo.contenido, "base64"),
    })));
    return { value, resultCount: value.adjuntados };
  }));

  // Publicar recursos: sólo quien administra, y sólo con almacén.
  if (almacen && administraProcesos(agent)) {
    server.registerTool("publicar_recurso", {
      annotations: marcas("publicar_recurso"),
      description:
        "Publica una versión de un recurso que los procesos traen —una skill o una carpeta de archivos de entrada— para que cualquiera con acceso al proceso la instale sin acceso al repositorio ni a carpetas compartidas. El recurso es un .zip con un archivo .version en la raíz que dice la versión. Devuelve una dirección para subirlo con un PUT desde esta máquina; después llamá confirmar_recurso. Para que un proceso lo traiga, sumalo a su lista recursos con editar_proceso.",
      inputSchema: z.object({
        nombre: z.string().regex(NOMBRE_DE_RECURSO).describe("En minúsculas, sin espacios: es el nombre de su carpeta en la máquina («carousel-builder»)."),
        tipo: z.enum(TIPOS_DE_RECURSO as unknown as [TipoRecurso, ...TipoRecurso[]]).describe("skill: se instala en ~/.claude/skills/<nombre>. archivos: en ~/.claude/recursos/<nombre>."),
        version: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/).describe("El commit de la skill («ad5df58») o algo que identifique el contenido. Una versión publicada no se pisa."),
        tamano: z.number().int().positive().describe("El tamaño del .zip en bytes."),
        md5: z.string().min(22).max(32).describe("El MD5 del .zip, en hexadecimal o en base64."),
        sha256: z.string().length(64).describe("El SHA-256 del .zip, en hexadecimal: con él comprueba quien lo instala."),
      }),
    }, async (entrada) => rastreo("publicar_recurso", { nombre: entrada.nombre, version: entrada.version }, async () => ({
      value: await publicarRecurso(agent, entrada),
      resultCount: 1,
    })));

    server.registerTool("confirmar_recurso", {
      annotations: marcas("confirmar_recurso"),
      description:
        "Después de subir el .zip con la dirección de publicar_recurso: la aplicación comprueba en su almacén que llegó entero y deja esa versión publicada. Desde ahí es la que instalan todos.",
      inputSchema: z.object({
        nombre: z.string().regex(NOMBRE_DE_RECURSO),
        version: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
      }),
    }, async (entrada) => rastreo("confirmar_recurso", entrada, async () => ({
      value: await confirmarRecurso(agent, entrada.nombre, entrada.version),
      resultCount: 1,
    })));
  }

  // Lo producido en el almacén propio. Sin almacén estas herramientas no existen: lo
  // producido va a Dropbox, como antes.
  if (almacen) {
    server.registerTool("subir_producido", {
      annotations: marcas("subir_producido"),
      description:
        "Prepara la subida de lo producido en una iteración registrada —el video final, el PDF, los JPG de un carrusel— al almacén de la aplicación, sin que haga falta Dropbox ni otra cuenta. Devuelve un ticket (ticket.url) y, por cada archivo, una dirección que vale una hora. Si el repositorio de skills de la organización tiene un script de subida, pasale ticket.url y los archivos: sube todo sin ninguna clave en esta máquina. Si no, subí cada archivo con un PUT a su dirección, con las cabeceras que te da, sin pasar el archivo por el chat. Repetir el pedido no duplica: un archivo con el mismo nombre y el mismo MD5 que ya está guardado se reutiliza (viene marcado ya_guardado y no hace falta volver a subirlo), y uno pendiente igual se reemplaza. Antes calculá el tamaño en bytes y el MD5 de cada archivo en esta máquina (por ejemplo certutil -hashfile <archivo> MD5, Get-FileHash -Algorithm MD5 o md5sum). Después llamá confirmar_producido.",
      inputSchema: z.object({
        iteracion: z.string().uuid().describe("El id que devolvió registrar_iteracion."),
        archivos: z.array(z.object({
          nombre: z.string().min(1).max(255).describe("El nombre del archivo, con su extensión: «federer-on-final.mp4»."),
          tipo: z.string().min(3).max(127).describe("El tipo MIME: video/mp4, image/jpeg, application/pdf, application/zip…"),
          tamano: z.number().int().positive().describe("El tamaño en bytes, medido en esta máquina."),
          md5: z.string().min(22).max(32).describe("El MD5 del archivo, en hexadecimal o en base64."),
        })).min(1).max(50),
      }),
    }, async (entrada) => rastreo("subir_producido", { iteracion: entrada.iteracion, archivos: entrada.archivos.map((a) => a.nombre) }, async () => {
      const value = await subirProducido(agent, entrada.iteracion, entrada.archivos);
      return { value, resultCount: value.subidas.length };
    }));

    server.registerTool("confirmar_producido", {
      annotations: marcas("confirmar_producido"),
      description:
        "Después de subir con las direcciones de subir_producido: la aplicación comprueba en su almacén que cada archivo llegó con el tamaño y el MD5 declarados y lo deja guardado. Si la iteración todavía no tiene imágenes, las que se subieron (las láminas) quedan como vista previa en el panel: no hace falta adjuntarlas. Lo que todavía no llegó sigue pendiente; podés volver a llamarla. Dice qué le falta a la iteración para quedar completa.",
      inputSchema: z.object({
        iteracion: z.string().uuid().describe("El id de la iteración."),
      }),
    }, async (entrada) => rastreo("confirmar_producido", entrada, async () => {
      const value = await confirmarProducido(agent, entrada.iteracion);
      return { value, resultCount: value.confirmados.length };
    }));

    server.registerTool("descargar_producido", {
      annotations: marcas("descargar_producido"),
      description:
        "Una dirección para bajar un archivo de lo producido —su id sale de iteraciones_de_proceso, en «producido»—, que vale una hora. Bajalo a esta máquina con un script o una terminal, no por el chat.",
      inputSchema: z.object({
        archivo: z.string().uuid().describe("El id del archivo."),
      }),
    }, async (entrada) => rastreo("descargar_producido", entrada, async () => ({
      value: await descargarProducido(agent, entrada.archivo),
      resultCount: 1,
    })));

    server.registerTool("borrar_producido", {
      annotations: marcas("borrar_producido"),
      description:
        "Borra un archivo de lo producido de una iteración —su id sale de iteraciones_de_proceso, en «producido»—: lo saca de la aplicación y del almacén y, si había quedado como vista previa, también de ahí (salvo que quede otro archivo igual guardado). Sirve para sacar un archivo equivocado o uno que quedó repetido. Lo borra quien hizo la iteración, quien responde por ella o quien administra. No se deshace: para reemplazar un archivo, borralo y subí el nuevo con subir_producido.",
      inputSchema: z.object({
        archivo: z.string().uuid().describe("El id del archivo de lo producido."),
      }),
    }, async (entrada) => rastreo("borrar_producido", entrada, async () => ({
      value: await borrarProducido(agent, entrada.archivo),
      resultCount: 1,
    })));
  }

  // Los prompts aparecen como comandos en los clientes que los muestran: quien no sabe qué
  // pedirle a su IA elige uno.
  const aplicacion = runtimeSpec.app.name;
  const mensaje = (text: string) => ({ messages: [{ role: "user" as const, content: { type: "text" as const, text } }] });

  server.registerPrompt("registrar", {
    title: "Registrar lo que hice",
    description: "Guarda cómo se hizo esto, en esta conversación, como iteración de un proceso.",
  }, () => mensaje([
    `Quiero registrar en «${aplicacion}» lo que hicimos en esta conversación.`,
    `1. Fijate a qué proceso pertenece con como_se_hace (o query_records sobre proceso). Si no existe y administro, proponeme la ficha completa —${dueno ? `${dueno.clave}, ` : ""}qué hace, qué entra, qué entrega, skill y repositorio, carpeta, requisitos con cómo comprobarlos y qué se registra— para crearlo con nuevo_proceso. Si no administro, decímelo: lo tiene que crear quien administra.`,
    almacen
      ? "2. Juntá los archivos finales de lo producido: después de registrar los subís a la aplicación con subir_producido y confirmar_producido. No hace falta Dropbox."
      : "2. Asegurate de que lo producido esté en la carpeta de Dropbox del proceso, y comprobalo con el conector de Dropbox: anotá los archivos que están.",
    "3. Armá la receta de esta conversación —pasos en orden, prompts que funcionaron textuales, herramientas, modelo, entorno (desde dónde lo hiciste), decisiones y descartes— y los datos que pide el proceso.",
    "4. Anotá la skill con su commit, si se hizo con una, y el enlace de esta conversación.",
    "5. Mostrame todo y, cuando lo apruebe, llamá registrar_iteracion.",
    almacen
      ? "6. Subí lo producido con subir_producido y confirmalo con confirmar_producido: las láminas quedan solas como vista previa. Si lo producido no tiene imágenes (un video), adjuntá la portada con adjuntar_a_iteracion. Comprobá con iteraciones_de_proceso que la iteración no quedó incompleta."
      : "6. Adjuntá las láminas o la portada con adjuntar_a_iteracion —es parte de registrar, no opcional— y comprobá con iteraciones_de_proceso que aparecen.",
  ].join("\n")));

  server.registerPrompt("reproducir", {
    title: "Hacer algo que el equipo ya sabe hacer",
    description: "Comprueba la máquina, sigue el proceso y registra si salió igual.",
    argsSchema: z.object({ proceso: z.string().describe("El nombre del proceso, por ejemplo «Carrusel P3 Negocios»") }),
  }, ({ proceso }) => mensaje([
    `Quiero hacer «${proceso}». Traé cómo se hace con como_se_hace.`,
    "Primero comprobá en esta máquina cada requisito, uno por uno, y decime cuáles están y cuáles faltan. Lo que falte, instalalo con lo que dice el proceso o decime qué hacer; no lo reemplaces por otra cosa.",
    "Después seguí la skill o el método, mirando antes las imágenes de referencia con read_attachment.",
    almacen
      ? "Al terminar, mostrame el resultado, preguntame si salió igual, registralo con registrar_iteracion como reproducción y subí lo producido con subir_producido y confirmar_producido."
      : "Al terminar, guardá en Dropbox, comprobalo, mostrame el resultado, preguntame si salió igual y registralo con registrar_iteracion como reproducción.",
  ].join(" ")));

  server.registerPrompt("mejorar_proceso", {
    title: "Mejorar un proceso",
    description: "Mira las veces que se hizo y propone qué cambiar.",
    argsSchema: z.object({ proceso: z.string().describe("El nombre del proceso") }),
  }, ({ proceso }) => mensaje([
    `Mirá con iteraciones_de_proceso las veces que se hizo «${proceso}» y con como_se_hace cómo se hace hoy.`,
    "Fijate qué se repite en lo que salió bien, qué faltó en las reproducciones que no salieron igual y qué requisito o dato del registro falta.",
    "Proponeme qué cambiar, cada cambio con la iteración que lo justifica.",
    "Lo que es método va a la skill, con un commit que diga qué cambió y por qué. Lo que es ficha, requisito, registro o carpeta se cambia con editar_proceso, si administro, cuando lo apruebe; si no, lo edita quien administra en el panel.",
  ].join(" ")));
}
