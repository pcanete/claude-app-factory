import { servirMcp } from "@/platform/mcp/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Fusible: ninguna herramienta tarda más de unos segundos. Si una invocación queda abierta,
// se corta al minuto y no a los 300 s, que era lo que consumía casi todo el plan (2.6.1).
export const maxDuration = 60;

/** El conector de una credencial de agente, o el de una persona en su primer espacio. */
const serve = (request: Request) => servirMcp(request);

export const GET = serve;
export const POST = serve;
export const DELETE = serve;
