/** GET /api/panel — right panel + top bar counts for polling (B7.8). Facts from the database (R13), RLS. */
import { loadPanel, zPanel } from "@/lib/panel";
import { withRequestUser } from "@/lib/session";

export async function GET() {
  const panel = zPanel.parse(await withRequestUser((tx) => loadPanel(tx)));
  return Response.json(panel, { headers: { "Cache-Control": "no-store" } });
}
