import { servirMcp } from "@/platform/mcp/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Fusible: ninguna herramienta tarda más de unos segundos. Si una invocación queda abierta,
// se corta al minuto y no a los 300 s, que era lo que consumía casi todo el plan (2.6.1).
export const maxDuration = 60;

/** El conector de un espacio en particular: una persona que está en varios conecta uno por cada uno. */
const serve = async (request: Request, { params }: { params: Promise<{ espacio: string }> }) =>
  servirMcp(request, (await params).espacio);

export const GET = serve;
export const POST = serve;
export const DELETE = serve;
