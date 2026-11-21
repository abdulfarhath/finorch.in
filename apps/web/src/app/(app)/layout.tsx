import { SideNav } from "@/components/SideNav";
import { TopBar } from "@/components/TopBar";
import { RightPanel } from "@/components/RightPanel";
import { PanelProvider } from "@/components/usePanel";
import { loadPanel } from "@/lib/panel";
import { requireUser, withRequestUser } from "@/lib/session";

/** Signed-in shell. The proxy already sends signed-out users to /login; this check is the second line. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  // First paint of the right panel and top bar counts; PanelProvider then polls /api/panel (B7.8).
  const panel = await withRequestUser((tx) => loadPanel(tx));
  return (
    <PanelProvider initial={panel}>
      <SideNav />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main id="main" tabIndex={-1} className="flex-1 overflow-y-auto">
          {children}
        </main>
      </div>
      <RightPanel />
    </PanelProvider>
  );
}
