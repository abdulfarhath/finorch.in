/** GET /api/shell — side nav + right panel data for polling (FX3.3). Facts from the database, under RLS. */
import { loadShell } from "@/lib/shell-data";

export async function GET() {
  return Response.json(await loadShell(), { headers: { "Cache-Control": "no-store" } });
}
