/**
 * Qué es un proceso y qué es una iteración, sin base de datos ni red. Lo prueba
 * `scripts/test-process-definition.mjs` sobre este mismo archivo.
 *
 * Desde la plataforma 2.0 el sistema tiene un solo objetivo: registrar con fidelidad cómo
 * alguien hizo algo en su máquina, para que otra persona lo repita en otra máquina con otra
 * IA. Para eso alcanzan dos piezas:
 *
 * - El **proceso** dice qué hace, con qué skill, qué tiene que tener la máquina para hacerlo
 *   (requisitos que se pueden comprobar), qué tiene que dejar registrado cada vez y en qué
 *   carpeta de Dropbox va lo producido.
 * - La **iteración** es una vez que se hizo: la carpeta con lo producido, los datos que el
 *   proceso pide, la receta, la skill con su commit y la conversación.
 *
 * No hay etapas, colas, revisiones ni aprobaciones. Estado y responsable son opcionales.
 *
 * Desde la 2.4, si la aplicación tiene **almacén** propio (un bucket compatible con S3), lo
 * producido se sube a la aplicación y es ella la que comprueba que llegó: la carpeta de
 * Dropbox pasa a ser una referencia opcional y quien opera sólo necesita entrar a la
 * aplicación. Las funciones que dependen de eso reciben `{ almacen: true }`; sin esa opción
 * todo sigue como antes.
 */

/** Si la aplicación guarda lo producido en su almacén propio. */
export type Opciones = { almacen?: boolean };

export type TipoRequisito = "skill" | "libreria" | "programa" | "conector" | "variable" | "archivo";

/** Algo que la máquina tiene que tener, con cómo comprobarlo y cómo conseguirlo. */
export type Requisito = {
  nombre: string;
  tipo: TipoRequisito;
  /** Cómo comprobar que está: un comando o qué mirar. Lo ejecuta la IA en esa máquina. */
  verificar: string;
  /** Qué hacer si falta. */
  instalar?: string;
};

/** Un dato que cada iteración tiene que dejar. Lo declara el proceso, no lo inventa la persona. */
export type CampoDeRegistro = {
  clave: string;
  descripcion: string;
  /** Por defecto, obligatorio. */
  requerido?: boolean;
};

/** Lo que una persona lee para saber cómo se hace algo. */
export type Ficha = {
  /** Qué hace, en una línea. Es lo que muestra la tarjeta del proceso. */
  resumen?: string;
  /** Qué hay que darle para empezar. */
  entrada?: string;
  /** Qué entrega. */
  entrega?: string;
  /** La frase para pedírselo a una IA. */
  pedido_ejemplo?: string;
  /** La skill con la que se hace y su repositorio. La versión es el commit, no se anota acá. */
  skill?: { nombre: string; repo?: string };
};

export type Definicion = {
  /** La clave estable del proceso. Si falta, sale del nombre. */
  proceso?: string;
  ficha?: Ficha;
  /** Cómo se hace, en markdown, para procesos sin skill o como resumen de la skill. */
  metodo?: string;
  requisitos?: Requisito[];
  registro?: CampoDeRegistro[];
  /** La carpeta de Dropbox donde va cada iteración, por ejemplo «/Clientes/x/piezas/». */
  carpeta?: string;
  /**
   * Los recursos que el proceso trae (2.5): skills y carpetas de archivos publicados en el
   * almacén, por nombre. Quien lo repite los instala desde como_se_hace, sin acceso a
   * ningún repositorio ni carpeta compartida.
   */
  recursos?: string[];
  /**
   * Lo que el proceso le pide al cliente para empezar (2.14). Con esto, quien administra
   * puede darle un enlace para que haga pedidos sin tener usuario. No se llama `pedido`
   * porque las definiciones anteriores a la 2.0 traen un `pedido` que significaba otra cosa.
   */
  pide?: Pide;
};

export type TipoDeCampo = "texto" | "texto_largo" | "enlace" | "archivos";
export const TIPOS_DE_CAMPO: readonly TipoDeCampo[] = ["texto", "texto_largo", "enlace", "archivos"];

/** Un dato que el cliente completa en su pedido, dicho como se lo pregunta. */
export type CampoDePedido = {
  clave: string;
  pregunta: string;
  tipo: TipoDeCampo;
  /** Por defecto, obligatorio. */
  requerido?: boolean;
  /** Sólo en un enlace: la dirección tiene que estar dentro de ésta. */
  empieza_con?: string;
  /** Sólo en un enlace: la API de WordPress de donde salen las opciones, para elegir con foto. */
  catalogo?: string;
};

export type Pide = {
  /** Lo que lee el cliente arriba de su página: «Pedí el carrusel de un usado». */
  titulo: string;
  /** Una o dos frases: qué recibe y cuándo. */
  intro?: string;
  campos: CampoDePedido[];
};

/** Lo que es un recurso publicado: una skill o una carpeta de archivos de entrada. */
export type TipoRecurso = "skill" | "archivos";
export const TIPOS_DE_RECURSO: readonly TipoRecurso[] = ["skill", "archivos"];
/** El nombre de un recurso: es también el nombre de su carpeta en la máquina. */
export const NOMBRE_DE_RECURSO = /^[a-z0-9][a-z0-9._-]{0,59}$/;

/**
 * Dónde queda un recurso en la máquina de quien lo instala. No lo elige quien publica: así
 * un recurso no puede escribir fuera de su carpeta. `$HOME` sirve igual en bash y en PowerShell.
 */
export function destinoDeRecurso(tipo: TipoRecurso, nombre: string) {
  return tipo === "skill" ? `$HOME/.claude/skills/${nombre}` : `$HOME/.claude/recursos/${nombre}`;
}

/** Un recurso listo para instalar, como lo entrega como_se_hace. */
export type RecursoParaInstalar = {
  nombre: string;
  tipo: TipoRecurso;
  version: string;
  sha256: string;
  tamano: number;
  destino: string;
  url: string;
  vence: string;
};

export type Receta = {
  pasos: string[];
  prompts?: string[];
  herramientas: string[];
  modelo: string;
  /** Desde dónde se hizo. Las iteraciones anteriores al 2026-12-16 no lo tienen. */
  entorno?: "claude_code" | "claude_ai" | "codex" | "chatgpt" | "otro";
  decisiones: string[];
  descartes?: string[];
};

export type Reproduccion = { salio_igual: boolean; que_falto?: string };

export const TIPOS_DE_REQUISITO: readonly TipoRequisito[] = ["skill", "libreria", "programa", "conector", "variable", "archivo"];
const CLAVE = /^[a-z][a-z0-9_]{0,47}$/;

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return Boolean(valor) && typeof valor === "object" && !Array.isArray(valor);
}

function textoNoVacio(valor: unknown): valor is string {
  return typeof valor === "string" && valor.trim().length > 0;
}

function listaDeTextos(valor: unknown): valor is string[] {
  return Array.isArray(valor) && valor.every((item) => typeof item === "string");
}

function esUrlWeb(valor: unknown) {
  if (typeof valor !== "string") return false;
  try {
    return ["https:", "http:"].includes(new URL(valor).protocol);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------
// El proceso
// ---------------------------------------------------------------------------------------

/**
 * Revisa una definición. Tolera campos de más —los procesos anteriores a la 2.0 traen
 * `etapas`, `proposito` y otros— y no los usa.
 */
export function validarDefinicion(valor: unknown): { ok: true; definicion: Definicion } | { ok: false; errores: string[] } {
  if (!esObjeto(valor)) return { ok: false, errores: ["La definición tiene que ser un objeto."] };
  const errores: string[] = [];

  if (valor.ficha !== undefined) {
    const ficha = valor.ficha;
    if (!esObjeto(ficha)) errores.push("ficha tiene que ser un objeto.");
    else {
      for (const campo of ["resumen", "entrada", "entrega", "pedido_ejemplo"] as const) {
        if (ficha[campo] !== undefined && !textoNoVacio(ficha[campo])) errores.push(`ficha.${campo} tiene que ser un texto.`);
      }
      if (textoNoVacio(ficha.resumen) && ficha.resumen.length > 200) {
        errores.push("ficha.resumen es lo que se lee en la tarjeta del proceso: una línea, hasta 200 caracteres.");
      }
      if (ficha.skill !== undefined) {
        const skill = ficha.skill;
        if (!esObjeto(skill) || !textoNoVacio(skill.nombre)) errores.push("ficha.skill necesita nombre.");
        else if (skill.repo !== undefined && !esUrlWeb(skill.repo)) {
          errores.push("ficha.skill.repo tiene que ser la dirección (https://…) del repositorio.");
        }
      }
    }
  }

  if (valor.metodo !== undefined && typeof valor.metodo !== "string") errores.push("metodo tiene que ser un texto.");
  if (valor.carpeta !== undefined && !textoNoVacio(valor.carpeta)) errores.push("carpeta tiene que ser la ruta de Dropbox, por ejemplo «/Clientes/x/piezas/».");

  if (valor.recursos !== undefined) {
    if (!Array.isArray(valor.recursos)) errores.push("recursos tiene que ser una lista de nombres.");
    else {
      const vistos = new Set<string>();
      for (const nombre of valor.recursos) {
        if (typeof nombre !== "string" || !NOMBRE_DE_RECURSO.test(nombre)) {
          errores.push(`El recurso «${String(nombre)}» tiene que ser un nombre en minúsculas, sin espacios: «carousel-builder».`);
        } else if (vistos.has(nombre)) errores.push(`recursos repite «${nombre}».`);
        else vistos.add(nombre);
      }
    }
  }

  if (valor.requisitos !== undefined) {
    if (!Array.isArray(valor.requisitos)) errores.push("requisitos tiene que ser una lista.");
    else {
      valor.requisitos.forEach((requisito, indice) => {
        const donde = `El requisito ${indice + 1}`;
        if (!esObjeto(requisito)) return void errores.push(`${donde} no es un objeto.`);
        if (!textoNoVacio(requisito.nombre)) errores.push(`${donde} necesita nombre.`);
        if (!TIPOS_DE_REQUISITO.includes(requisito.tipo as TipoRequisito)) {
          errores.push(`${donde} tiene que tener tipo: ${TIPOS_DE_REQUISITO.join(", ")}.`);
        }
        if (!textoNoVacio(requisito.verificar)) errores.push(`${donde} necesita «verificar»: cómo se comprueba que está.`);
        if (requisito.instalar !== undefined && typeof requisito.instalar !== "string") errores.push(`${donde}: «instalar» tiene que ser un texto.`);
      });
    }
  }

  if (valor.registro !== undefined) {
    if (!Array.isArray(valor.registro)) errores.push("registro tiene que ser una lista.");
    else {
      const vistas = new Set<string>();
      valor.registro.forEach((campo, indice) => {
        const donde = `El dato ${indice + 1} del registro`;
        if (!esObjeto(campo)) return void errores.push(`${donde} no es un objeto.`);
        if (typeof campo.clave !== "string" || !CLAVE.test(campo.clave)) {
          errores.push(`${donde} necesita una clave en minúsculas, sin espacios (por ejemplo «deportista»).`);
        } else if (vistas.has(campo.clave)) errores.push(`El registro repite la clave «${campo.clave}».`);
        else vistas.add(campo.clave);
        if (!textoNoVacio(campo.descripcion)) errores.push(`${donde} necesita una descripción.`);
        if (campo.requerido !== undefined && typeof campo.requerido !== "boolean") errores.push(`${donde}: «requerido» es sí o no.`);
      });
    }
  }

  if (valor.pide !== undefined) errores.push(...erroresDePide(valor.pide));

  if (errores.length) return { ok: false, errores };
  return {
    ok: true,
    definicion: {
      ...(textoNoVacio(valor.proceso) ? { proceso: valor.proceso } : {}),
      ...(esObjeto(valor.ficha) ? { ficha: valor.ficha as Ficha } : {}),
      ...(typeof valor.metodo === "string" && valor.metodo.trim() ? { metodo: valor.metodo } : {}),
      requisitos: (valor.requisitos as Requisito[] | undefined) ?? [],
      registro: (valor.registro as CampoDeRegistro[] | undefined) ?? [],
      ...(textoNoVacio(valor.carpeta) ? { carpeta: valor.carpeta } : {}),
      ...(Array.isArray(valor.recursos) && valor.recursos.length ? { recursos: valor.recursos as string[] } : {}),
      ...(valor.pide !== undefined ? { pide: valor.pide as Pide } : {}),
    },
  };
}

// ---------------------------------------------------------------------------------------
// Lo que el proceso le pide al cliente
// ---------------------------------------------------------------------------------------

const MAXIMO_DE_CAMPOS = 12;
const LARGO_MAXIMO: Record<Exclude<TipoDeCampo, "archivos">, number> = { texto: 300, texto_largo: 3000, enlace: 1000 };

function esHttps(valor: unknown): valor is string {
  if (typeof valor !== "string") return false;
  try {
    return new URL(valor).protocol === "https:";
  } catch {
    return false;
  }
}

function erroresDePide(valor: unknown): string[] {
  if (!esObjeto(valor)) return ["pide tiene que ser un objeto con titulo y campos."];
  const errores: string[] = [];
  if (!textoNoVacio(valor.titulo) || valor.titulo.length > 120) errores.push("pide.titulo es lo que lee el cliente arriba de su página: hasta 120 caracteres.");
  if (valor.intro !== undefined && (!textoNoVacio(valor.intro) || valor.intro.length > 600)) errores.push("pide.intro tiene que ser un texto de hasta 600 caracteres.");
  if (!Array.isArray(valor.campos) || !valor.campos.length) return [...errores, "pide.campos: al menos un dato para pedirle al cliente."];
  if (valor.campos.length > MAXIMO_DE_CAMPOS) errores.push(`pide.campos: hasta ${MAXIMO_DE_CAMPOS} datos.`);
  const vistas = new Set<string>();
  valor.campos.forEach((campo, indice) => {
    const donde = `El dato ${indice + 1} que se le pide al cliente`;
    if (!esObjeto(campo)) return void errores.push(`${donde} no es un objeto.`);
    if (typeof campo.clave !== "string" || !CLAVE.test(campo.clave)) errores.push(`${donde} necesita una clave en minúsculas, sin espacios.`);
    else if (vistas.has(campo.clave)) errores.push(`Lo que se le pide al cliente repite la clave «${campo.clave}».`);
    else vistas.add(campo.clave);
    if (!textoNoVacio(campo.pregunta) || campo.pregunta.length > 300) errores.push(`${donde} necesita una pregunta de hasta 300 caracteres.`);
    if (!TIPOS_DE_CAMPO.includes(campo.tipo as TipoDeCampo)) errores.push(`${donde} tiene que tener tipo: ${TIPOS_DE_CAMPO.join(", ")}.`);
    if (campo.requerido !== undefined && typeof campo.requerido !== "boolean") errores.push(`${donde}: «requerido» es sí o no.`);
    for (const extra of ["empieza_con", "catalogo"] as const) {
      if (campo[extra] === undefined) continue;
      if (campo.tipo !== "enlace") errores.push(`${donde}: «${extra}» es sólo para un enlace.`);
      else if (!esHttps(campo[extra])) errores.push(`${donde}: «${extra}» tiene que ser una dirección https://…`);
    }
  });
  return errores;
}

/** Cuántos archivos admite cada campo que los pide. */
export const ADJUNTOS_POR_CAMPO = 10;
const ID_DE_ARCHIVO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** «id,id,id», como lo manda la página del cliente. */
export function idsDeArchivos(crudo: unknown): { ids: string[]; error: string | null } {
  const ids = typeof crudo === "string" ? [...new Set(crudo.toLowerCase().split(",").filter(Boolean))] : [];
  if (ids.length > ADJUNTOS_POR_CAMPO) return { ids: [], error: `Son demasiados: hasta ${ADJUNTOS_POR_CAMPO} archivos.` };
  if (ids.some((id) => !ID_DE_ARCHIVO.test(id))) return { ids: [], error: "Hubo un problema con los archivos. Subilos de nuevo." };
  return { ids, error: null };
}

/**
 * Lo que mandó el cliente, contra lo que pide el proceso. Sólo pasan los campos declarados:
 * lo demás se descarta. Los errores están dichos para el cliente, no para el equipo. De los
 * archivos vienen los ids; que existan y sean de ese formulario lo comprueba `cliente.ts`.
 */
export function respuestasDelPedido(pide: Pide, valores: Record<string, unknown>) {
  const datos: Record<string, string> = {};
  const archivos: Record<string, string[]> = {};
  const errores: Record<string, string> = {};
  for (const campo of pide.campos) {
    const crudo = valores[campo.clave];
    if (campo.tipo === "archivos") {
      const { ids, error } = idsDeArchivos(crudo);
      if (error) errores[campo.clave] = error;
      else if (ids.length) archivos[campo.clave] = ids;
      else if (campo.requerido !== false) errores[campo.clave] = "Falta subir al menos un archivo.";
      continue;
    }
    const valor = typeof crudo === "string" ? crudo.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim() : "";
    if (!valor) {
      if (campo.requerido !== false) errores[campo.clave] = campo.catalogo ? "Elegí una opción o pegá el enlace." : "Falta completar esto.";
      continue;
    }
    if (valor.length > LARGO_MAXIMO[campo.tipo]) {
      errores[campo.clave] = `Es demasiado largo: hasta ${LARGO_MAXIMO[campo.tipo]} caracteres.`;
      continue;
    }
    if (campo.tipo === "enlace") {
      let url: URL | null = null;
      try {
        url = new URL(valor);
      } catch { /* no es una dirección */ }
      if (!url || url.protocol !== "https:" || url.username || url.password) {
        errores[campo.clave] = "Tiene que ser un enlace completo, que empiece con https://";
        continue;
      }
      if (campo.empieza_con) {
        const base = new URL(campo.empieza_con);
        if (url.host !== base.host || !url.pathname.startsWith(base.pathname) || url.pathname === base.pathname) {
          errores[campo.clave] = `Tiene que ser un enlace de ${base.host}${base.pathname}`;
          continue;
        }
      }
      datos[campo.clave] = url.href;
      continue;
    }
    datos[campo.clave] = valor;
  }
  return { datos, archivos, errores, valido: Object.keys(errores).length === 0 };
}

/** «clave | pregunta | tipo | opcional | empieza con | catálogo», una línea por dato. */
export function camposDePedidoDeTexto(texto: string) {
  const campos: CampoDePedido[] = [];
  const errores: string[] = [];
  for (const [indice, linea] of texto.split(/\r?\n/).entries()) {
    if (!linea.trim()) continue;
    const [clave, pregunta, tipo, marca, empiezaCon, catalogo] = linea.split("|").map((parte) => parte.trim());
    const tipoNormal = (tipo || "texto").toLowerCase().replace(/\s+/g, "_") as TipoDeCampo;
    if (!clave || !CLAVE.test(clave) || !pregunta || !TIPOS_DE_CAMPO.includes(tipoNormal) || (marca && !/^(opcional|obligatorio)$/i.test(marca))) {
      errores.push(`Línea ${indice + 1}: «clave | pregunta | tipo | opcional u obligatorio», con tipo ${TIPOS_DE_CAMPO.join(", ")}.`);
      continue;
    }
    campos.push({
      clave,
      pregunta,
      tipo: tipoNormal,
      ...(marca && /^opcional$/i.test(marca) ? { requerido: false } : {}),
      ...(empiezaCon ? { empieza_con: empiezaCon } : {}),
      ...(catalogo ? { catalogo } : {}),
    });
  }
  return { campos, errores };
}

export function camposDePedidoATexto(campos: readonly CampoDePedido[] | undefined) {
  return (campos ?? []).map((c) => [c.clave, c.pregunta, c.tipo, c.requerido === false ? "opcional" : "obligatorio", c.empieza_con ?? "", c.catalogo ?? ""]
    .join(" | ").replace(/(\s\|\s*)+$/, "")).join("\n");
}

/**
 * Lo que le falta a un proceso para que otra persona lo pueda repetir. Vacía: está completo.
 *
 * `validarDefinicion` revisa la forma y tolera procesos viejos a medias, para poder leerlos.
 * Ésta es la vara para guardar: un proceso no se crea ni se edita si le falta algo de esto,
 * lo haga una persona en el panel o su agente por MCP.
 */
export function faltasDeFicha(definicion: Definicion, opciones: Opciones = {}): string[] {
  const ficha = definicion.ficha ?? {};
  const faltas: string[] = [];
  if (!textoNoVacio(ficha.resumen)) faltas.push("qué hace, en una línea (ficha.resumen)");
  if (!textoNoVacio(ficha.entrada)) faltas.push("qué hay que darle para empezar (ficha.entrada)");
  if (!textoNoVacio(ficha.entrega)) faltas.push("qué entrega (ficha.entrega)");
  const conSkill = textoNoVacio(ficha.skill?.nombre) && textoNoVacio(ficha.skill?.repo);
  if (!conSkill && !textoNoVacio(definicion.metodo)) {
    faltas.push(textoNoVacio(ficha.skill?.nombre)
      ? "el repositorio de la skill (ficha.skill.repo)"
      : "la skill con su repositorio (ficha.skill) o, si no hay skill, cómo se hace (metodo)");
  }
  // Con almacén, lo producido se sube a la aplicación: la carpeta es opcional.
  if (!opciones.almacen && !esCarpetaDeDropbox(definicion.carpeta)) faltas.push("la carpeta de Dropbox donde va cada iteración (carpeta)");
  if (!(definicion.requisitos ?? []).length) faltas.push("al menos un requisito, con cómo comprobarlo (requisitos)");
  if (!(definicion.registro ?? []).length) faltas.push("al menos un dato que se registra cada vez (registro)");
  return faltas;
}

/** Una clave estable a partir de un nombre: «Carrusel P3 · estilo X» → «carrusel-p3-estilo-x». */
export function claveDeNombre(nombre: string) {
  return nombre
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "proceso";
}

/**
 * La clave estable de un proceso. La declara la definición (`proceso`); si no la declara,
 * sale del nombre. Los registros anteriores a la 1.12 llevaban « vN» al final del nombre:
 * comparten clave, y por eso se ven como uno.
 */
export function familiaDe(proceso: { nombre?: unknown; definicion?: unknown }) {
  const definicion = esObjeto(proceso.definicion) ? proceso.definicion : {};
  if (typeof definicion.proceso === "string" && definicion.proceso.trim()) return claveDeNombre(definicion.proceso);
  return claveDeNombre(String(proceso.nombre ?? "").replace(/\s+v\d+\s*$/i, ""));
}

/** El nombre para mostrar: sin el « vN» que llevaban los registros viejos. */
export function nombreDeFamilia(nombre: unknown) {
  return String(nombre ?? "").replace(/\s+v\d+\s*$/i, "").trim();
}

/** La primera oración, recortada. */
export function resumenCorto(texto: unknown, maximo = 140) {
  if (typeof texto !== "string") return "";
  const limpio = texto.replace(/\s+/g, " ").trim();
  const oracion = limpio.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? limpio;
  if (oracion.length <= maximo) return oracion;
  const corte = oracion.slice(0, maximo);
  return `${corte.slice(0, Math.max(corte.lastIndexOf(" "), maximo - 30)).replace(/[\s,;:—-]+$/, "")}…`;
}

// ---------------------------------------------------------------------------------------
// Requisitos y registro escritos por una persona, una línea por elemento
// ---------------------------------------------------------------------------------------

/**
 * Lee los requisitos del formulario: una línea por requisito,
 * «nombre | tipo | cómo verificar | cómo instalar». Devuelve también las líneas que no se
 * entendieron, para decirlas en vez de perderlas.
 */
export function requisitosDeTexto(texto: string) {
  const requisitos: Requisito[] = [];
  const errores: string[] = [];
  for (const [indice, linea] of texto.split(/\r?\n/).entries()) {
    if (!linea.trim()) continue;
    const [nombre, tipo, verificar, ...resto] = linea.split("|").map((parte) => parte.trim());
    const instalar = resto.join(" | ").trim();
    const tipoNormal = (tipo ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "") as TipoRequisito;
    if (!nombre || !TIPOS_DE_REQUISITO.includes(tipoNormal) || !verificar) {
      errores.push(`Línea ${indice + 1}: «nombre | tipo | cómo verificar | cómo instalar», con tipo ${TIPOS_DE_REQUISITO.join(", ")}.`);
      continue;
    }
    requisitos.push({ nombre, tipo: tipoNormal, verificar, ...(instalar ? { instalar } : {}) });
  }
  return { requisitos, errores };
}

export function requisitosATexto(requisitos: readonly Requisito[] | undefined) {
  return (requisitos ?? []).map((r) => [r.nombre, r.tipo, r.verificar, r.instalar ?? ""].join(" | ").replace(/\s\|\s$/, "")).join("\n");
}

/** «clave | descripción | opcional», una línea por dato. */
export function registroDeTexto(texto: string) {
  const registro: CampoDeRegistro[] = [];
  const errores: string[] = [];
  for (const [indice, linea] of texto.split(/\r?\n/).entries()) {
    if (!linea.trim()) continue;
    const [clave, descripcion, marca] = linea.split("|").map((parte) => parte.trim());
    if (!clave || !CLAVE.test(clave) || !descripcion) {
      errores.push(`Línea ${indice + 1}: «clave | descripción | opcional», con la clave en minúsculas y sin espacios.`);
      continue;
    }
    registro.push({ clave, descripcion, ...(marca && /^opcional$/i.test(marca) ? { requerido: false } : {}) });
  }
  return { registro, errores };
}

export function registroATexto(registro: readonly CampoDeRegistro[] | undefined) {
  return (registro ?? []).map((c) => [c.clave, c.descripcion, c.requerido === false ? "opcional" : ""].join(" | ").replace(/\s\|\s$/, "")).join("\n");
}

// ---------------------------------------------------------------------------------------
// La iteración
// ---------------------------------------------------------------------------------------

/**
 * Si una dirección sirve como enlace a la conversación donde se hizo algo. Además de la web,
 * vale `claude://`: es el enlace que da la app de Claude a una sesión de la propia máquina.
 */
export function esEnlaceDeConversacion(valor: unknown) {
  if (typeof valor !== "string") return false;
  try {
    return ["https:", "http:", "claude:"].includes(new URL(valor).protocol);
  } catch {
    return false;
  }
}

/**
 * Si una dirección es una carpeta de Dropbox: el enlace web (`https://www.dropbox.com/…`) o
 * la ruta dentro de Dropbox (`/Clientes/…`). Lo producido tiene que quedar ahí.
 */
export function esCarpetaDeDropbox(valor: unknown) {
  if (typeof valor !== "string" || !valor.trim()) return false;
  const texto = valor.trim();
  if (texto.startsWith("/")) return texto.length > 1 && !texto.includes("..");
  try {
    const url = new URL(texto);
    return url.protocol === "https:" && /(^|\.)dropbox\.com$/i.test(url.hostname);
  } catch {
    return false;
  }
}

/** Lo que le falta a una receta para que otra persona la pueda seguir. Vacía: está completa. */
export function faltasDeReceta(valor: unknown) {
  const faltas: string[] = [];
  const receta = esObjeto(valor) ? valor : {};
  if (!listaDeTextos(receta.pasos) || !receta.pasos.length) faltas.push("receta.pasos: qué se hizo, en orden, como lista de textos.");
  if (!listaDeTextos(receta.herramientas)) faltas.push("receta.herramientas: qué skills, conectores o programas se usaron (lista; vacía si ninguno).");
  if (!textoNoVacio(receta.modelo)) faltas.push("receta.modelo: qué IA se usó.");
  if (!listaDeTextos(receta.decisiones)) faltas.push("receta.decisiones: qué se eligió y por qué (lista; vacía si no hubo).");
  if (receta.prompts !== undefined && !listaDeTextos(receta.prompts)) faltas.push("receta.prompts: lista con los prompts textuales que funcionaron.");
  if (receta.descartes !== undefined && !listaDeTextos(receta.descartes)) faltas.push("receta.descartes: lista de lo que se probó y no funcionó.");
  return faltas;
}

/** Los datos que pide el registro del proceso y no vinieron. */
export function datosFaltantes(registro: readonly CampoDeRegistro[], datos: unknown) {
  const valores = esObjeto(datos) ? datos : {};
  return registro
    .filter((campo) => campo.requerido !== false)
    .filter((campo) => {
      const valor = valores[campo.clave];
      return valor === undefined || valor === null || (typeof valor === "string" && !valor.trim())
        || (Array.isArray(valor) && !valor.length);
    })
    .map((campo) => `datos.${campo.clave}: ${campo.descripcion}`);
}

/**
 * Todo lo que una iteración necesita para registrarse. Vacío: se puede guardar.
 *
 * Sin almacén, lo que no se negocia es la carpeta de Dropbox con lo producido y la lista de
 * archivos que quedaron ahí: es lo que otra persona va a abrir. Con almacén, lo producido se
 * sube después de registrar (la iteración queda incompleta hasta entonces) y la carpeta, si
 * viene, es una referencia más. Lo demás lo pide el proceso.
 */
export function faltasDeIteracion(definicion: Definicion, entrada: {
  titulo?: unknown;
  carpeta?: unknown;
  archivos?: unknown;
  datos?: unknown;
  receta?: unknown;
  conversacion?: unknown;
  reproduccion?: unknown;
}, opciones: Opciones = {}) {
  const faltas: string[] = [];
  if (!textoNoVacio(entrada.titulo)) faltas.push("titulo: qué se hizo esta vez.");
  if (opciones.almacen) {
    if (entrada.carpeta !== undefined && entrada.carpeta !== null && entrada.carpeta !== "" && !textoNoVacio(entrada.carpeta)) {
      faltas.push("carpeta: si mandás una, que sea un texto con la ruta o el enlace.");
    }
    if (entrada.archivos !== undefined && !listaDeTextos(entrada.archivos)) faltas.push("archivos: una lista de nombres.");
  } else {
    if (!esCarpetaDeDropbox(entrada.carpeta)) {
      faltas.push("carpeta: la carpeta de Dropbox donde quedó lo producido (https://www.dropbox.com/… o /Clientes/…).");
    }
    if (!listaDeTextos(entrada.archivos) || !entrada.archivos.length) {
      faltas.push("archivos: los archivos que quedaron en esa carpeta, comprobados con el conector de Dropbox. Sin archivos en Dropbox no hay iteración.");
    }
  }
  faltas.push(...faltasDeReceta(entrada.receta));
  faltas.push(...datosFaltantes(definicion.registro ?? [], entrada.datos));
  if (entrada.conversacion !== undefined && entrada.conversacion !== "" && !esEnlaceDeConversacion(entrada.conversacion)) {
    faltas.push("conversacion: la dirección de la conversación (https://… o claude://…).");
  }
  if (entrada.reproduccion !== undefined) {
    const r = entrada.reproduccion;
    if (!esObjeto(r) || typeof r.salio_igual !== "boolean") faltas.push("reproduccion.salio_igual: si salió igual que la receta.");
    else if (!r.salio_igual && !textoNoVacio(r.que_falto)) faltas.push("reproduccion.que_falto: si no salió igual, qué faltó.");
  }
  return faltas;
}

/** Con qué skill y commit se hizo, según lo registrado. */
export function skillDeIteracion(valor: { skill?: unknown; receta?: unknown }) {
  if (textoNoVacio(valor.skill)) return valor.skill.trim();
  const receta = esObjeto(valor.receta) ? valor.receta : {};
  if (textoNoVacio(receta.skill)) return receta.skill.trim();
  const herramientas = Array.isArray(receta.herramientas) ? receta.herramientas : [];
  const encontrada = herramientas.find((h): h is string => typeof h === "string" && /^skill\s+\S/i.test(h.trim()));
  return encontrada ? encontrada.trim().replace(/^skill\s+/i, "") : null;
}

/**
 * Una iteración sin imágenes adjuntas está incompleta: en el panel no se ve qué salió y la
 * próxima IA no tiene qué mirar antes de repetirla. Lo pesado queda en Dropbox; las láminas
 * o la portada, livianas, van adjuntas.
 */
export function iteracionIncompleta(imagenes: number, guardados?: number) {
  return faltasParaCompletar(imagenes, guardados).length > 0;
}

/**
 * Quiénes saben hacer un proceso: quienes lo hicieron alguna vez, salvo en una reproducción
 * que no salió igual. Se calcula sobre todas las iteraciones, no sobre la página que se
 * muestra: con `limite: 1` la respuesta no puede decir que nadie sabe (2.5.6). Una
 * iteración original sin `salio_igual` cuenta; `false` sólo descuenta si es reproducción.
 */
export function quienesSaben(iteraciones: ReadonlyArray<{ autor?: unknown; origen?: unknown; salio_igual?: unknown }>) {
  const ids: string[] = [];
  for (const it of iteraciones) {
    if (typeof it.autor !== "string" || !it.autor) continue;
    if (it.origen === "reproduccion" && it.salio_igual === false) continue;
    if (!ids.includes(it.autor)) ids.push(it.autor);
  }
  return ids;
}

/**
 * Qué le falta a una iteración ya registrada. `guardados` es cuántos archivos de lo producido
 * están comprobados en el almacén; sin almacén no se pasa y no cuenta.
 */
export function faltasParaCompletar(imagenes: number, guardados?: number) {
  const faltas: string[] = [];
  if (guardados !== undefined && guardados <= 0) faltas.push("subir lo producido con subir_producido y confirmarlo con confirmar_producido");
  if (imagenes <= 0) {
    // Con almacén, las imágenes subidas quedan como vista previa al confirmar (2.5.4): si
    // todavía no se subió nada, subir alcanza. Si ya se subió y no hay imágenes, lo
    // producido no las tiene (un video) y falta adjuntar la portada.
    if (guardados === undefined) faltas.push("adjuntar las láminas con adjuntar_a_iteracion");
    else if (guardados > 0) faltas.push("adjuntar la portada con adjuntar_a_iteracion, porque lo producido no tiene imágenes");
  }
  return faltas;
}

/** Lo que responde registrar_iteracion: nunca un «quedó registrada» a secas si falta algo. */
export function mensajeDeRegistro(entrada: { iteracion: string; procesoNuevo: boolean; imagenes: number; guardados?: number }) {
  const registrada = entrada.procesoNuevo
    ? "Quedó registrada, y el proceso quedó creado con su ficha."
    : "Quedó registrada.";
  const faltas = faltasParaCompletar(entrada.imagenes, entrada.guardados);
  if (!faltas.length) return registrada;
  const partes = [`${registrada} Falta ${faltas.join(" y ")} (iteracion ${entrada.iteracion}): hasta entonces queda incompleta.`];
  if (entrada.guardados !== undefined && entrada.guardados <= 0) {
    partes.push("Lo producido se guarda en la aplicación, no en una carpeta personal: subí los archivos finales con las direcciones que da subir_producido y confirmalos; sin eso nadie más los puede abrir.");
    if (entrada.imagenes <= 0) {
      partes.push("Las imágenes que subas (las láminas) quedan solas como vista previa al confirmar: no hace falta adjuntarlas. Sólo si lo producido no tiene imágenes (un video), adjuntá la portada con adjuntar_a_iteracion.");
    }
  } else if (entrada.imagenes <= 0) {
    partes.push(
      "Adjuntar es parte de registrar, no un paso opcional: sin imágenes el panel la marca incompleta y la próxima IA no tiene qué mirar.",
      "Adjuntá las láminas de un carrusel o la portada de un video, y comprobá con iteraciones_de_proceso que aparecen.",
    );
  }
  return partes.join(" ");
}

// ---------------------------------------------------------------------------------------
// Lo que lee la IA
// ---------------------------------------------------------------------------------------

function lista(items: readonly string[], numerada = false) {
  return items.map((item, indice) => `${numerada ? `${indice + 1}.` : "-"} ${item}`).join("\n");
}

/**
 * Cómo instala la IA los recursos de un proceso. Cada recurso es un .zip con un archivo
 * `.version` adentro; la carpeta de destino la fija la plataforma.
 *
 * La regla que no se negocia: una carpeta que es un enlace o que tiene `.git` es la de quien
 * edita ese recurso, y borrarla para reemplazarla borraría el original. Esa no se toca.
 */
export function instruccionesDeInstalacion(recursos: readonly RecursoParaInstalar[]) {
  const pasos = [
    "Cada recurso se instala en su carpeta de esta máquina, sin acceso a ningún repositorio ni carpeta compartida. Para cada uno:",
    "1. Si la carpeta de destino es un enlace (symlink o junction) o tiene una carpeta .git adentro, no la toques: en esta máquina se edita ese recurso. Seguí con el siguiente.",
    "2. Si existe <destino>/.version y dice la versión indicada, ya está instalado.",
    "3. Si no, bajá el .zip de su url desde un script o una terminal (no por el chat; la url vence en una hora), comprobá que su SHA-256 sea el indicado, borrá la carpeta de destino si existe, creala y descomprimí ahí el .zip. En Windows, con PowerShell: `Expand-Archive <archivo.zip> -DestinationPath <destino>` (el `tar` de Git Bash no abre .zip; el de Windows sí: `C:\\Windows\\System32\\tar.exe -xf <archivo.zip> -C <destino>`). En Mac y Linux: `unzip <archivo.zip> -d <destino>`. El .zip ya trae su .version.",
    "4. Si la descarga falla o el SHA-256 no coincide, pará y avisá: no instales a medias.",
    "Las skills recién instaladas se usan en una conversación nueva.",
  ];
  if (recursos.length) {
    pasos.push(
      "",
      ...recursos.map((r) => `- **${r.nombre}** (${r.tipo}) versión ${r.version}, ${Math.max(1, Math.round(r.tamano / 1024))} KB → ${r.destino} — SHA-256 ${r.sha256} — ${r.url}`),
    );
  }
  return pasos.join("\n");
}

/**
 * La guía para repetir un proceso en otra máquina: qué comprobar antes, cómo se hace, qué
 * hay que registrar y dónde guardar. Es texto para la IA de quien lo va a hacer.
 */
export function guiaDeProceso(entrada: {
  nombre: string;
  definicion: Definicion;
  recientes: Array<{ titulo: string; skill?: string | null; receta: unknown; carpeta: unknown; imagenes?: Array<{ id: string; nombre: string }> }>;
  almacen?: boolean;
  /** Los recursos publicados que el proceso trae, con su dirección de descarga. */
  recursos?: RecursoParaInstalar[];
  /** Los que el proceso declara y todavía no tienen ninguna versión publicada. */
  recursosFaltantes?: string[];
}) {
  const { definicion } = entrada;
  const partes = [`# ${entrada.nombre}`];
  if (definicion.ficha?.resumen) partes.push("", definicion.ficha.resumen);

  const recursos = entrada.recursos ?? [];
  if (recursos.length || entrada.recursosFaltantes?.length) {
    partes.push("", "## 0. Instalá lo que trae el proceso", "", instruccionesDeInstalacion(recursos));
    if (entrada.recursosFaltantes?.length) {
      partes.push("", `Todavía no se publicaron: ${entrada.recursosFaltantes.join(", ")}. Avisale a quien administra; mientras tanto, usá lo que dicen los requisitos.`);
    }
  }
  const traidos = new Set(recursos.map((r) => r.nombre));

  partes.push("", "## 1. Antes de empezar: comprobá la máquina");
  const skill = definicion.ficha?.skill;
  const requisitos = [...(definicion.requisitos ?? [])].map((r) => (traidos.has(r.nombre)
    ? { ...r, instalar: "viene con el proceso: instalalo como dice «Instalá lo que trae el proceso»" }
    : r));
  if (skill?.nombre && !requisitos.some((r) => r.tipo === "skill" && r.nombre === skill.nombre)) {
    requisitos.unshift({
      nombre: skill.nombre,
      tipo: "skill",
      verificar: `que la skill ${skill.nombre} esté instalada en esta máquina`,
      ...(traidos.has(skill.nombre)
        ? { instalar: "viene con el proceso: instalalo como dice «Instalá lo que trae el proceso»" }
        : skill.repo ? { instalar: `clonar ${skill.repo} y enlazar la skill` } : {}),
    });
  }
  if (requisitos.length) {
    partes.push(
      "",
      "Comprobá cada uno en esta máquina antes de hacer nada. Si falta alguno, instalalo con lo que dice o avisale a la persona y pará: no lo reemplaces por otra cosa.",
      "",
      ...requisitos.map((r, i) => `${i + 1}. **${r.nombre}** (${r.tipo}) — comprobar: ${r.verificar}${r.instalar ? ` — si falta: ${r.instalar}` : ""}`),
    );
  } else {
    partes.push("", "El proceso no declara requisitos.");
  }
  if (skill?.nombre) {
    partes.push("", `Traé la última versión de la skill ${skill.nombre} antes de usarla, y anotá su commit: va en el registro.`);
  }

  partes.push("", "## 2. Cómo se hace");
  if (skill?.nombre) partes.push("", `Seguí la skill ${skill.nombre}${skill.repo ? ` (${skill.repo})` : ""}: el método vigente es el suyo.`);
  if (definicion.metodo) partes.push("", definicion.metodo.trim());
  if (!skill?.nombre && !definicion.metodo) partes.push("", "Seguí la receta de las últimas veces que salió bien, más abajo.");

  partes.push("", "## 3. Dónde guardar lo producido");
  if (entrada.almacen) {
    partes.push(
      "",
      "En la aplicación: no hace falta acceso a Dropbox ni a otra cuenta. Después de registrar, pedí con subir_producido una dirección por cada archivo final, subilo con un PUT desde esta máquina (con las cabeceras que te da) y confirmalo con confirmar_producido. La aplicación comprueba que llegó entero; hasta entonces la iteración queda incompleta.",
    );
    if (definicion.carpeta) partes.push(`Si además lo guardás en ${definicion.carpeta}, anotalo en carpeta: es una referencia, no reemplaza la subida.`);
  } else {
    partes.push(
      "",
      definicion.carpeta
        ? `En Dropbox, dentro de ${definicion.carpeta}, una carpeta por iteración.`
        : "En la carpeta compartida del cliente en Dropbox, una carpeta por iteración.",
      "Antes de registrar, comprobá con el conector de Dropbox que los archivos están en esa carpeta. Sin eso, no se registra.",
    );
  }

  partes.push("", "## 4. Al terminar, registrá la iteración");
  const registro = definicion.registro ?? [];
  partes.push(
    "",
    entrada.almacen
      ? "Llamá registrar_iteracion con la receta (pasos, prompts que funcionaron, herramientas, modelo, entorno, decisiones, descartes), la skill con su commit y el enlace a esta conversación. Después subí lo producido y adjuntá las láminas: registrar no termina hasta que la iteración está completa."
      : "Llamá registrar_iteracion con la carpeta, la lista de archivos comprobados, la receta (pasos, prompts que funcionaron, herramientas, modelo, entorno, decisiones, descartes), la skill con su commit y el enlace a esta conversación.",
  );
  if (registro.length) {
    partes.push("", "Este proceso pide además estos datos, en «datos»:", "", lista(registro.map((c) => `${c.clave}: ${c.descripcion}${c.requerido === false ? " (opcional)" : ""}`)));
  }
  partes.push("", "Si estabas repitiendo algo que ya estaba registrado, decí en «reproduccion» si salió igual y, si no, qué faltó.");

  if (definicion.pide) {
    partes.push(
      "",
      "## 5. Si te lo pidió un cliente",
      "",
      "Este proceso recibe pedidos. Miralos con ver_pedidos, tomá el que vas a hacer con tomar_pedido y usá sus datos para empezar; lo que haya mandado el cliente viene en «archivos_del_cliente», con una dirección para bajarlo. Cuando la iteración esté registrada y con lo producido guardado, presentalo con presentar_pedido, eligiendo qué archivos son para el cliente. El cliente no recibe nada hasta que una persona lo aprueba en el panel.",
    );
  }

  if (entrada.recientes.length) {
    partes.push("", "## Las últimas veces que se hizo");
    for (const reciente of entrada.recientes) {
      const receta = esObjeto(reciente.receta) ? reciente.receta : {};
      partes.push("", `### ${reciente.titulo}`);
      const detalle = [typeof receta.modelo === "string" ? `Con ${receta.modelo}${typeof receta.entorno === "string" ? ` en ${receta.entorno}` : ""}` : null, reciente.skill ? `skill ${reciente.skill}` : null].filter(Boolean);
      if (detalle.length) partes.push(`${detalle.join(", ")}.`);
      if (listaDeTextos(receta.pasos)) partes.push(lista(receta.pasos, true));
      if (listaDeTextos(receta.prompts) && receta.prompts.length) {
        partes.push("Prompts:", ...receta.prompts.map((prompt) => `> ${prompt.replace(/\n/g, "\n> ")}`));
      }
      if (listaDeTextos(receta.descartes) && receta.descartes.length) partes.push("No funcionó:", lista(receta.descartes));
      if (typeof reciente.carpeta === "string") partes.push(`Carpeta: ${reciente.carpeta}`);
      if (reciente.imagenes?.length) {
        partes.push(
          `Imágenes (${reciente.imagenes.length}): miralas con read_attachment antes de empezar.`,
          ...reciente.imagenes.map((imagen, indice) => `${indice + 1}. ${imagen.nombre} — ${imagen.id}`),
        );
      }
    }
  }
  return partes.join("\n");
}

/**
 * Un momento como número, para ordenar. La base devuelve fechas como `Date`, y compararlas
 * como texto las ordena por el nombre del día («Wed…» antes que «Mon…»). Vacía o ilegible: 0.
 */
export function momento(valor: unknown) {
  const ms = valor ? new Date(valor as string | number | Date).valueOf() : 0;
  return Number.isNaN(ms) ? 0 : ms;
}

// ---------------------------------------------------------------------------------------
// De quién es un proceso
// ---------------------------------------------------------------------------------------

/** El registro al que pertenece un proceso, si la AppSpec relaciona `proceso` con otra entidad. */
export type Dueno = { id: string; nombre: string };

/**
 * Encuentra una opción por su id o por su nombre, sin distinguir mayúsculas ni acentos. No
 * adivina: un nombre parecido o repetido no se elige, se devuelve lo que se podría haber
 * querido decir para que quien escribe lo corrija.
 */
export function buscarDueno(opciones: ReadonlyArray<{ id: string; label: string }>, pedido: string): { id: string } | { parecidos: string[]; repetido: boolean } {
  const valor = pedido.trim();
  const porId = opciones.find((opcion) => opcion.id === valor.toLowerCase());
  if (porId) return { id: porId.id };
  const plano = (texto: string) => texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  const buscado = plano(valor);
  const iguales = opciones.filter((opcion) => plano(opcion.label) === buscado);
  if (iguales.length === 1) return { id: iguales[0].id };
  const parecidos = iguales.length
    ? iguales
    : opciones.filter((opcion) => buscado.length > 1 && plano(opcion.label).includes(buscado));
  return { parecidos: parecidos.slice(0, 5).map((opcion) => opcion.label), repetido: iguales.length > 1 };
}

/**
 * Agrupa los procesos por aquello a lo que pertenecen, sin cambiar el orden en que llegan:
 * el grupo de quien tiene lo primero va primero. Los que no tienen dueño, al final.
 */
export function agruparPorDueno<P extends { dueno: Dueno | null }>(procesos: readonly P[]): Array<{ dueno: Dueno | null; procesos: P[] }> {
  const grupos = new Map<string, { dueno: Dueno | null; procesos: P[] }>();
  for (const proceso of procesos) {
    const clave = proceso.dueno?.id ?? "";
    const grupo = grupos.get(clave) ?? { dueno: proceso.dueno, procesos: [] };
    grupo.procesos.push(proceso);
    grupos.set(clave, grupo);
  }
  return [...grupos.values()].sort((a, b) => Number(!a.dueno) - Number(!b.dueno));
}
