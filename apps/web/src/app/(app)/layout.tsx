import { AppFrame } from "@/components/shell/AppFrame";
import { getBuild } from "@/lib/build-info";
import { BUILD_META } from "@/lib/build-view";
import "@/components/shell/shell.css";
// templates.css once here (chat cards, run page buttons): a second import in a route made dev reload loops (M7 G1).
import "@/components/templates/templates.css";
import { extensionId } from "@/lib/extension-id";
import { loadShell } from "@/lib/shell-data";
import { requireUser } from "@/lib/session";

/**
 * Signed-in shell (FX3.3, pre-cleanup-2026-12-06:archive/design-old/screens/Main.html): side nav, page, right panel (your turn, on mission, tokens).
 * The proxy already sends signed-out users to /login; requireUser is the second line (and keeps the dev bypass working).
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  const shell = await loadShell();
  return (
    <>
      {/* CORE2-6 (D-rev15): the build this page is served with; BuildBadge compares /api/build against it. */}
      <meta name={BUILD_META} content={getBuild().id} />
      <AppFrame initial={shell} extensionId={extensionId()}>{children}</AppFrame>
    </>
  );
}
