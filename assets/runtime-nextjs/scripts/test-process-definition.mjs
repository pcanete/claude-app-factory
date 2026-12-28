/**
 * Pruebas de qué es un proceso y qué es una iteración.
 *
 * Importa el módulo real (`platform/processes/definition.ts`, sin dependencias) con
 * --experimental-strip-types: una prueba que pasa habla del código que corre.
 *
 * Lo que tiene que valer:
 *   - un proceso declara requisitos que se pueden comprobar y qué se registra cada vez, y
 *     una definición mal escrita se rechaza diciendo dónde;
 *   - una definición vieja, con etapas, se sigue leyendo;
 *   - una iteración sin carpeta de Dropbox o sin archivos no se registra;
 *   - una iteración sin los datos que pide su proceso no se registra, y lo opcional no se exige;
 *   - la guía dice qué comprobar en la máquina, dónde guardar y qué registrar;
 *   - un proceso no se guarda si le falta algo de la ficha, sea quien sea el que lo guarde;
 *   - una iteración sin imágenes adjuntas está incompleta, y registrar_iteracion lo dice
 *     en vez de responder sólo «quedó registrada»;
 *   - requisitos y registro escritos por una persona, una línea por elemento, se entienden
 *     y vuelven a texto igual;
 *   - con almacén propio, Dropbox deja de exigirse en el proceso y en la iteración, la
 *     iteración sin lo producido guardado está incompleta y la guía dice cómo subirlo;
 *   - un proceso declara los recursos que trae; cada uno se instala en una carpeta que fija
 *     la plataforma, y la guía dice cómo, sin tocar nunca una carpeta enlazada o con .git;
 *   - si los procesos pertenecen a algo, se encuentra por nombre o por id sin adivinar, y se
 *     agrupan sin perder ninguno.
 */
import {
  agruparPorDueno,
  buscarDueno,
  claveDeNombre,
  datosFaltantes,
  destinoDeRecurso,
  instruccionesDeInstalacion,
  esCarpetaDeDropbox,
  esEnlaceDeConversacion,
  faltasDeFicha,
  faltasDeIteracion,
  faltasDeReceta,
  faltasParaCompletar,
  familiaDe,
  guiaDeProceso,
  iteracionIncompleta,
  mensajeDeRegistro,
  momento,
  nombreDeFamilia,
  quienesSaben,
  registroATexto,
  registroDeTexto,
  requisitosATexto,
  requisitosDeTexto,
  resumenCorto,
  skillDeIteracion,
  validarDefinicion,
} from "../src/platform/processes/definition.ts";

let fallos = 0;
function comprobar(nombre, condicion, detalle = "") {
  if (condicion) console.log(`  ok  ${nombre}`);
  else {
    fallos += 1;
    console.error(`  FALLA  ${nombre}${detalle ? `\n         ${detalle}` : ""}`);
  }
}

// --- El proceso --------------------------------------------------------------------------
const definicion = {
  proceso: "carrusel-p3-negocios",
  ficha: { resumen: "El negocio de un deportista en 9 láminas.", skill: { nombre: "carrusel-p3-negocios", repo: "https://github.com/x/prc-skills" } },
  requisitos: [
    { nombre: "carousel-builder", tipo: "skill", verificar: "existe .claude/skills/carousel-builder", instalar: "clonar prc-skills" },
    { nombre: "Pillow", tipo: "libreria", verificar: "python -c \"import PIL\"", instalar: "pip install pillow" },
    { nombre: "Dropbox", tipo: "conector", verificar: "list_folder responde" },
  ],
  registro: [
    { clave: "deportista", descripcion: "el deportista y el negocio" },
    { clave: "fuentes", descripcion: "los enlaces de cada dato" },
    { clave: "nota", descripcion: "algo para la próxima", requerido: false },
  ],
  carpeta: "/Clientes/www.p3planeta.com/p3-negocios/piezas/",
};
const valida = validarDefinicion(definicion);
comprobar("una definición completa valida", valida.ok, JSON.stringify(valida.errores ?? []));
comprobar("y conserva requisitos, registro y carpeta",
  valida.ok && valida.definicion.requisitos.length === 3 && valida.definicion.registro.length === 3 && valida.definicion.carpeta === definicion.carpeta);

const mala = validarDefinicion({
  requisitos: [{ nombre: "x", tipo: "plugin" }, { tipo: "skill", verificar: "y" }],
  registro: [{ clave: "Con Espacios", descripcion: "x" }, { clave: "a", descripcion: "" }, { clave: "a", descripcion: "otra" }],
  ficha: { skill: { nombre: "x", repo: "github.com/x" }, resumen: "x".repeat(201) },
});
const errores = mala.ok ? [] : mala.errores;
comprobar("rechaza un tipo de requisito que no existe y uno sin cómo comprobarlo",
  errores.some((e) => e.includes("requisito 1") && e.includes("tipo")) && errores.some((e) => e.includes("requisito 1") && e.includes("verificar")) && errores.some((e) => e.includes("requisito 2") && e.includes("nombre")), JSON.stringify(errores));
comprobar("rechaza claves de registro inválidas, sin descripción o repetidas",
  errores.some((e) => e.includes("dato 1")) && errores.some((e) => e.includes("dato 2") && e.includes("descripción")) && errores.some((e) => e.includes("repite")), JSON.stringify(errores));
comprobar("rechaza un repositorio que no es una dirección y un resumen largo",
  errores.some((e) => e.includes("skill.repo")) && errores.some((e) => e.includes("ficha.resumen")));
comprobar("una definición que no es objeto no valida", !validarDefinicion(null).ok && !validarDefinicion([]).ok);

const vieja = validarDefinicion({ proposito: "algo", etapas: [{ orden: 1, nombre: "Hacerlo" }], ficha: { resumen: "Algo." } });
comprobar("una definición vieja, con etapas, se sigue leyendo", vieja.ok && vieja.definicion.requisitos.length === 0 && vieja.definicion.ficha?.resumen === "Algo.");

comprobar("la clave sale del nombre", claveDeNombre("Carrusel P3 · estilo Concepto") === "carrusel-p3-estilo-concepto");
comprobar("la clave declarada manda sobre el nombre", familiaDe({ nombre: "Otra cosa v4", definicion: { proceso: "post-valentina" } }) === "post-valentina");
comprobar("los registros viejos con « vN» comparten clave",
  familiaDe({ nombre: "Carrusel P3 v2", definicion: {} }) === familiaDe({ nombre: "Carrusel P3 v1", definicion: {} }));
comprobar("el nombre se muestra sin « vN»", nombreDeFamilia("Carrusel P3 v12") === "Carrusel P3");
comprobar("el resumen corto es la primera oración", resumenCorto("Una cosa. Otra cosa.") === "Una cosa.");

// --- La iteración ------------------------------------------------------------------------
const receta = { pasos: ["Investigar", "Renderizar"], herramientas: ["carousel-builder"], modelo: "Claude", decisiones: [] };
const completa = {
  titulo: "Federer y On",
  carpeta: "https://www.dropbox.com/home/Clientes/www.p3planeta.com/p3-negocios/piezas/2026-11-11-federer-on",
  archivos: ["slide-01.jpg", "caption.txt"],
  datos: { deportista: "Federer y On", fuentes: ["https://a", "https://b"] },
  receta,
  conversacion: "claude://claude.ai/epitaxy/local_1",
};
const dv = valida.ok ? valida.definicion : {};
comprobar("una iteración completa se registra", faltasDeIteracion(dv, completa).length === 0, JSON.stringify(faltasDeIteracion(dv, completa)));

const sinDropbox = faltasDeIteracion(dv, { ...completa, carpeta: "C:/Users/x/Desktop", archivos: [] });
comprobar("sin carpeta de Dropbox y sin archivos no se registra",
  sinDropbox.some((f) => f.startsWith("carpeta")) && sinDropbox.some((f) => f.startsWith("archivos")), JSON.stringify(sinDropbox));
comprobar("la carpeta puede ser la ruta dentro de Dropbox", esCarpetaDeDropbox("/Clientes/x/piezas/2026-11-11-algo"));
comprobar("o el enlace web de Dropbox", esCarpetaDeDropbox("https://www.dropbox.com/scl/fo/abc"));
comprobar("y no otra cosa", !esCarpetaDeDropbox("https://drive.google.com/x") && !esCarpetaDeDropbox("/Clientes/../x") && !esCarpetaDeDropbox("http://www.dropbox.com/x") && !esCarpetaDeDropbox(""));

const sinDatos = faltasDeIteracion(dv, { ...completa, datos: { deportista: " " } });
comprobar("sin los datos que pide el proceso no se registra, y dice cuáles",
  sinDatos.some((f) => f.startsWith("datos.deportista")) && sinDatos.some((f) => f.startsWith("datos.fuentes")), JSON.stringify(sinDatos));
comprobar("lo opcional no se exige", !sinDatos.some((f) => f.startsWith("datos.nota")));
comprobar("una lista vacía cuenta como que falta", datosFaltantes([{ clave: "fuentes", descripcion: "x" }], { fuentes: [] }).length === 1);

comprobar("sin receta completa no se registra", faltasDeIteracion(dv, { ...completa, receta: { pasos: [] } }).some((f) => f.startsWith("receta.pasos")));
comprobar("la receta pide pasos, herramientas, modelo y decisiones", faltasDeReceta({}).length === 4);
comprobar("una reproducción que no salió igual dice qué faltó",
  faltasDeIteracion(dv, { ...completa, reproduccion: { salio_igual: false } }).some((f) => f.includes("que_falto"))
  && faltasDeIteracion(dv, { ...completa, reproduccion: { salio_igual: true } }).length === 0);
comprobar("la conversación acepta enlaces web y de la app de Claude",
  esEnlaceDeConversacion("https://claude.ai/share/x") && esEnlaceDeConversacion("claude://claude.ai/epitaxy/local_1"));
comprobar("y no otros esquemas", !esEnlaceDeConversacion("javascript:alert(1)") && !esEnlaceDeConversacion("la de ayer"));
comprobar("la skill sale del campo, de la receta o de una herramienta «skill …»",
  skillDeIteracion({ skill: "x @ abc" }) === "x @ abc"
  && skillDeIteracion({ receta: { skill: "y @ def" } }) === "y @ def"
  && skillDeIteracion({ receta: { herramientas: ["skill z v1"] } }) === "z v1"
  && skillDeIteracion({ receta: {} }) === null);

// --- La guía -----------------------------------------------------------------------------
const guia = guiaDeProceso({
  nombre: "Carrusel P3 Negocios",
  definicion: dv,
  recientes: [{ titulo: "Messi y sus hoteles", skill: "carrusel-p3-negocios @ f31eaf4", receta: { ...receta, prompts: ["Escribí 9 láminas,\nuna por idea"] }, carpeta: "/Clientes/x" }],
});
comprobar("la guía empieza por comprobar la máquina, con cómo y qué hacer si falta",
  guia.indexOf("Antes de empezar") < guia.indexOf("Cómo se hace") && guia.includes("python -c \"import PIL\"") && guia.includes("pip install pillow"));
comprobar("la guía dice que no se reemplaza lo que falta", guia.includes("no lo reemplaces"));
comprobar("la guía dice dónde guardar y que se comprueba en Dropbox antes de registrar",
  guia.includes(definicion.carpeta) && guia.includes("conector de Dropbox"));
comprobar("la guía lista lo que hay que registrar, con lo opcional marcado",
  guia.includes("deportista: el deportista y el negocio") && guia.includes("nota: algo para la próxima (opcional)"));
comprobar("la guía manda a la skill y a anotar su commit", guia.includes("Seguí la skill carrusel-p3-negocios") && guia.includes("commit"));
comprobar("la guía trae las últimas veces, con los prompts tal cual", guia.includes("Messi y sus hoteles") && guia.includes("> Escribí 9 láminas,") && guia.includes("> una por idea"));
comprobar("la guía no habla de etapas ni de versiones del proceso", !/etapa|versión vigente|tomar_caso|cerrar_etapa/i.test(guia));

const guiaSinNada = guiaDeProceso({ nombre: "Algo", definicion: { requisitos: [], registro: [] }, recientes: [] });
comprobar("sin requisitos ni skill, la guía lo dice y no inventa", guiaSinNada.includes("no declara requisitos") && guiaSinNada.includes("receta de las últimas veces"));

// --- Lo que escribe una persona ----------------------------------------------------------
const leidos = requisitosDeTexto("carousel-builder | skill | existe la carpeta | clonar prc-skills\nPillow | librería | python -c \"import PIL\"\n\nmal escrito");
comprobar("los requisitos se leen de a una línea, con «librería» con tilde",
  leidos.requisitos.length === 2 && leidos.requisitos[1].tipo === "libreria" && !leidos.requisitos[1].instalar, JSON.stringify(leidos));
comprobar("una línea que no se entiende se informa, no se pierde", leidos.errores.length === 1 && leidos.errores[0].startsWith("Línea 4"));
comprobar("y vuelven a texto igual", requisitosDeTexto(requisitosATexto(leidos.requisitos)).requisitos.length === 2
  && requisitosATexto(leidos.requisitos).split("\n")[1] === "Pillow | libreria | python -c \"import PIL\"");
const registro = registroDeTexto("deportista | el deportista\nnota | algo | opcional\nCon Espacio | x");
comprobar("el registro se lee de a una línea, con lo opcional", registro.registro.length === 2 && registro.registro[1].requerido === false && registro.errores.length === 1);
comprobar("y vuelve a texto igual", registroATexto(registro.registro) === "deportista | el deportista\nnota | algo | opcional");

// Un proceso completo: lo mínimo para que otra persona lo repita.
const completo = {
  ficha: { resumen: "Un carrusel", entrada: "Un deportista", entrega: "9 láminas", skill: { nombre: "carrusel-p3-negocios", repo: "https://github.com/pcanete/prc-skills" } },
  carpeta: "/Clientes/www.p3planeta.com/p3-negocios/piezas/",
  requisitos: [{ nombre: "Node", tipo: "programa", verificar: "node --version" }],
  registro: [{ clave: "deportista", descripcion: "el deportista" }],
};
comprobar("un proceso completo no tiene faltas", faltasDeFicha(completo).length === 0, faltasDeFicha(completo).join("; "));
const vacio = faltasDeFicha({ requisitos: [], registro: [] });
comprobar("a un proceso vacío le faltan siete cosas", vacio.length === 7, vacio.join("; "));
comprobar("sin requisitos ni registro, faltan los dos",
  faltasDeFicha({ ...completo, requisitos: [], registro: [] }).some((f) => f.includes("requisito")) && faltasDeFicha({ ...completo, registro: [] }).some((f) => f.includes("registro")));
const sinRepo = faltasDeFicha({ ...completo, ficha: { ...completo.ficha, skill: { nombre: "x" } } });
comprobar("una skill sin repositorio falta, y lo dice", sinRepo.length === 1 && sinRepo[0].includes("repositorio"), sinRepo.join("; "));
comprobar("sin skill, el método escrito alcanza", faltasDeFicha({ ...completo, ficha: { ...completo.ficha, skill: undefined }, metodo: "1. Hacer esto" }).length === 0);
comprobar("sin skill ni método, falta uno de los dos", faltasDeFicha({ ...completo, ficha: { ...completo.ficha, skill: undefined } }).length === 1);
comprobar("una carpeta que no es de Dropbox no cuenta", faltasDeFicha({ ...completo, carpeta: "C:/Users/x/Escritorio" }).some((f) => f.includes("Dropbox")));

// Una iteración sin imágenes: la respuesta no puede ser «quedó registrada» a secas.
const ID_IT = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
comprobar("sin imágenes, la iteración está incompleta", iteracionIncompleta(0) === true);
comprobar("con una imagen, ya no", iteracionIncompleta(1) === false);
const sinLaminas = mensajeDeRegistro({ iteracion: ID_IT, procesoNuevo: false, imagenes: 0 });
comprobar("registrar sin imágenes avisa que falta adjuntar las láminas",
  sinLaminas.includes("Falta adjuntar las láminas con adjuntar_a_iteracion"), sinLaminas);
comprobar("y nombra la iteración a la que hay que adjuntarlas", sinLaminas.includes(ID_IT), sinLaminas);
comprobar("y dice que adjuntar no es opcional", sinLaminas.includes("no un paso opcional"), sinLaminas);
comprobar("y no termina en «Quedó registrada.» a secas", sinLaminas.trim() !== "Quedó registrada.", sinLaminas);
const nuevoSinLaminas = mensajeDeRegistro({ iteracion: ID_IT, procesoNuevo: true, imagenes: 0 });
comprobar("al crear el proceso también avisa", nuevoSinLaminas.includes("proceso quedó creado") && nuevoSinLaminas.includes("adjuntar_a_iteracion"), nuevoSinLaminas);
comprobar("con imágenes, no hay advertencia", mensajeDeRegistro({ iteracion: ID_IT, procesoNuevo: false, imagenes: 7 }) === "Quedó registrada.");

// --- Con almacén propio -----------------------------------------------------------------
// Lo producido se sube a la aplicación: nadie necesita acceso a Dropbox para registrar.
const conAlmacen = { almacen: true };
const sinCarpeta = { ...completa, carpeta: undefined, archivos: undefined };
comprobar("con almacén, una iteración sin carpeta ni archivos se registra",
  faltasDeIteracion(dv, sinCarpeta, conAlmacen).length === 0, JSON.stringify(faltasDeIteracion(dv, sinCarpeta, conAlmacen)));
comprobar("sin almacén, la misma iteración no se registra", faltasDeIteracion(dv, sinCarpeta).some((f) => f.startsWith("carpeta")));
comprobar("con almacén, una carpeta de otro lado vale como referencia",
  faltasDeIteracion(dv, { ...completa, carpeta: "https://drive.google.com/x" }, conAlmacen).length === 0);
comprobar("con almacén, lo demás se sigue exigiendo",
  faltasDeIteracion(dv, { ...sinCarpeta, receta: { pasos: [] } }, conAlmacen).some((f) => f.startsWith("receta.pasos"))
  && faltasDeIteracion(dv, { ...sinCarpeta, datos: {} }, conAlmacen).some((f) => f.startsWith("datos.")));
comprobar("con almacén, un proceso sin carpeta está completo",
  faltasDeFicha({ ...completo, carpeta: undefined }, conAlmacen).length === 0, faltasDeFicha({ ...completo, carpeta: undefined }, conAlmacen).join("; "));
comprobar("sin almacén, le falta la carpeta", faltasDeFicha({ ...completo, carpeta: undefined }).some((f) => f.includes("Dropbox")));

comprobar("con almacén, sin lo producido guardado está incompleta aunque tenga imágenes", iteracionIncompleta(3, 0) === true);
comprobar("con lo producido y las imágenes, completa", iteracionIncompleta(3, 2) === false);
comprobar("sin almacén, lo producido no cuenta", iteracionIncompleta(3) === false && iteracionIncompleta(3, undefined) === false);
// Con almacén, las láminas subidas quedan como vista previa al confirmar (2.5.4): a una
// recién registrada le falta subir, no subir y además adjuntar.
comprobar("a una recién registrada con almacén le falta subir lo producido, y nada más",
  faltasParaCompletar(0, 0).length === 1 && faltasParaCompletar(0, 0)[0].startsWith("subir"), faltasParaCompletar(0, 0).join("; "));
comprobar("y sigue incompleta", iteracionIncompleta(0, 0) === true);
comprobar("con lo producido guardado pero sin imágenes (un video), falta la portada",
  faltasParaCompletar(0, 1).length === 1 && faltasParaCompletar(0, 1)[0].startsWith("adjuntar la portada"), faltasParaCompletar(0, 1).join("; "));
comprobar("sin almacén, sin imágenes sigue faltando adjuntar las láminas", faltasParaCompletar(0)[0] === "adjuntar las láminas con adjuntar_a_iteracion");
const recienConAlmacen = mensajeDeRegistro({ iteracion: ID_IT, procesoNuevo: false, imagenes: 0, guardados: 0 });
comprobar("registrar con almacén avisa que falta subir lo producido",
  recienConAlmacen.includes("subir_producido") && recienConAlmacen.includes("confirmar_producido"), recienConAlmacen);
comprobar("y dice que las láminas subidas quedan como vista previa, sin pedir adjuntarlas",
  recienConAlmacen.includes("quedan solas como vista previa") && !recienConAlmacen.includes("no un paso opcional"), recienConAlmacen);
comprobar("con lo producido y las láminas, no hay advertencia",
  mensajeDeRegistro({ iteracion: ID_IT, procesoNuevo: false, imagenes: 2, guardados: 1 }) === "Quedó registrada.");

const guiaConAlmacen = guiaDeProceso({ nombre: "Carrusel P3 Negocios", definicion: dv, recientes: [], almacen: true });
comprobar("la guía con almacén dice que se sube a la aplicación", guiaConAlmacen.includes("subir_producido") && guiaConAlmacen.includes("confirmar_producido"), guiaConAlmacen);
comprobar("y no pide el conector de Dropbox", !guiaConAlmacen.includes("conector de Dropbox"), guiaConAlmacen);
const guiaSinAlmacen = guiaDeProceso({ nombre: "Carrusel P3 Negocios", definicion: dv, recientes: [] });
// --- Recursos que trae el proceso -----------------------------------------------------
const conRecursos = validarDefinicion({ ...completo, recursos: ["carrusel-p3-negocios", "carousel-builder", "marca-p3-carrusel"] });
comprobar("un proceso declara los recursos que trae", conRecursos.ok && conRecursos.definicion.recursos?.length === 3, JSON.stringify(conRecursos));
const malos = validarDefinicion({ ...completo, recursos: ["Carousel Builder", "../afuera", "x", "x"] });
comprobar("un nombre con espacios, una ruta o uno repetido se rechazan",
  !malos.ok && malos.errores.some((e) => e.includes("Carousel Builder")) && malos.errores.some((e) => e.includes("../afuera")) && malos.errores.some((e) => e.includes("repite")),
  JSON.stringify(malos));
comprobar("sin recursos, la definición no inventa la lista", validarDefinicion(completo).ok && validarDefinicion(completo).definicion.recursos === undefined);
comprobar("una skill se instala entre las skills", destinoDeRecurso("skill", "carousel-builder") === "$HOME/.claude/skills/carousel-builder");
comprobar("una carpeta de archivos, entre los recursos", destinoDeRecurso("archivos", "marca-p3-carrusel") === "$HOME/.claude/recursos/marca-p3-carrusel");

const recurso = { nombre: "carrusel-p3-negocios", tipo: "skill", version: "ad5df58", sha256: "a".repeat(64), tamano: 24_000, destino: "$HOME/.claude/skills/carrusel-p3-negocios", url: "https://almacen.example/x.zip?firma", vence: "2026-11-16T18:00:00Z" };
const instrucciones = instruccionesDeInstalacion([recurso]);
comprobar("instalar nunca toca una carpeta enlazada o con .git", instrucciones.includes("enlace") && instrucciones.includes(".git") && instrucciones.includes("no la toques"), instrucciones);
comprobar("e instala comprobando la versión y el SHA-256", instrucciones.includes(".version") && instrucciones.includes("SHA-256") && instrucciones.includes(recurso.sha256) && instrucciones.includes(recurso.url));
const guiaRecursos = guiaDeProceso({ nombre: "Carrusel P3 Negocios", definicion: { ...dv, recursos: ["carrusel-p3-negocios", "marca-p3-carrusel"] }, recientes: [], almacen: true, recursos: [recurso], recursosFaltantes: ["marca-p3-carrusel"] });
comprobar("la guía empieza por instalar lo que trae el proceso",
  guiaRecursos.indexOf("Instalá lo que trae el proceso") > 0 && guiaRecursos.indexOf("Instalá lo que trae el proceso") < guiaRecursos.indexOf("Antes de empezar"), guiaRecursos);
comprobar("y avisa lo que todavía no se publicó", guiaRecursos.includes("Todavía no se publicaron: marca-p3-carrusel"));
comprobar("la skill que viene con el proceso ya no se instala clonando el repositorio",
  !guiaRecursos.includes("clonar https://github.com/x/prc-skills y enlazar") && guiaRecursos.includes("viene con el proceso"), guiaRecursos);
comprobar("sin recursos la guía no tiene esa sección", !guiaConAlmacen.includes("Instalá lo que trae el proceso"));

comprobar("sin almacén la guía sigue pidiendo Dropbox", guiaSinAlmacen.includes("conector de Dropbox") && !guiaSinAlmacen.includes("subir_producido"));

// 2.5.6: quiénes saben se calcula sobre todas las iteraciones y sólo descuenta una
// reproducción que no salió igual. Una original con salio_igual en false (un formulario que
// guardó «no» donde no había valor) no deja a su autor afuera.
{
  const its = [
    { autor: "ana", origen: "original", salio_igual: false },
    { autor: "beto", origen: "reproduccion", salio_igual: false },
    { autor: "caro", origen: "reproduccion", salio_igual: true },
    { autor: "ana", origen: "original", salio_igual: null },
    { autor: null, origen: "original" },
  ];
  const saben = quienesSaben(its);
  comprobar("saben: cuenta a quien hizo una original aunque diga salio_igual false",
    saben.includes("ana"), saben.join(","));
  comprobar("saben: deja afuera a quien sólo tiene una reproducción que no salió igual",
    !saben.includes("beto"), saben.join(","));
  comprobar("saben: sin repetidos y en orden de aparición", saben.join(",") === "ana,caro", saben.join(","));
}

// 2.12.0: las fechas llegan de la base como Date; como texto se ordenaban por día de la semana.
{
  const dias = [21, 25, 22, 24, 23].map((dia) => new Date(Date.UTC(2026, 11, dia, 12)));
  const orden = [...dias].sort((a, b) => momento(b) - momento(a)).map((d) => d.getUTCDate()).join(",");
  comprobar("fechas: lo último primero, no por el nombre del día", orden === "25,24,23,22,21", orden);
  comprobar("fechas: iguales vengan como Date o como texto", momento(dias[0]) === momento(dias[0].toISOString()));
  comprobar("fechas: sin fecha o ilegible va al fondo", momento(null) === 0 && momento("ayer") === 0);
}

// 2.12.0: de quién es un proceso.
{
  const opciones = [
    { id: "11111111-1111-4111-8111-111111111111", label: "norte.example" },
    { id: "22222222-2222-4222-8222-222222222222", label: "Sur Ganadería" },
    { id: "33333333-3333-4333-8333-333333333333", label: "sur-obras.example" },
    { id: "44444444-4444-4444-8444-444444444444", label: "Repetido" },
    { id: "55555555-5555-4555-8555-555555555555", label: "repetido" },
  ];
  comprobar("dueño: se encuentra por nombre, sin distinguir mayúsculas ni acentos",
    buscarDueno(opciones, " sur ganaderia ").id === opciones[1].id);
  comprobar("dueño: se encuentra por id", buscarDueno(opciones, opciones[0].id.toUpperCase()).id === opciones[0].id);
  const parecido = buscarDueno(opciones, "sur");
  comprobar("dueño: un nombre parecido no se elige, se sugiere",
    !("id" in parecido) && !parecido.repetido && parecido.parecidos.length === 2, JSON.stringify(parecido));
  const repetido = buscarDueno(opciones, "Repetido");
  comprobar("dueño: un nombre repetido no se elige", !("id" in repetido) && repetido.repetido, JSON.stringify(repetido));
  comprobar("dueño: uno que no existe no trae nada", buscarDueno(opciones, "este").parecidos.length === 0);

  const a = { id: "a", nombre: "A" };
  const b = { id: "b", nombre: "B" };
  const grupos = agruparPorDueno([
    { n: 1, dueno: null }, { n: 2, dueno: b }, { n: 3, dueno: a }, { n: 4, dueno: { ...b } }, { n: 5, dueno: null },
  ]);
  comprobar("dueño: agrupa en el orden en que llegan y deja al final los que no tienen",
    grupos.map((g) => `${g.dueno?.nombre ?? "-"}:${g.procesos.map((p) => p.n).join("")}`).join(" ") === "B:24 A:3 -:15",
    JSON.stringify(grupos));
}

if (fallos) {
  console.error(`\n${fallos} comprobación(es) fallaron.`);
  process.exit(1);
}
console.log("\nProcesos e iteraciones: todas las comprobaciones pasaron.");
