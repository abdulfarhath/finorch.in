import { AppFrame } from "@/components/shell/AppFrame";
import "@/components/shell/shell.css";
import { extensionId } from "@/lib/extension-id";
import { loadShell } from "@/lib/shell-data";
import { requireUser } from "@/lib/session";

/**
 * Signed-in shell (FX3.3, design/screens/Main.html): side nav, page, right panel (your turn, on mission, tokens).
 * The proxy already sends signed-out users to /login; requireUser is the second line (and keeps the dev bypass working).
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  const shell = await loadShell();
  return <AppFrame initial={shell} extensionId={extensionId()}>{children}</AppFrame>;
}
