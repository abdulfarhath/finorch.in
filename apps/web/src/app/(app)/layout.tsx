import { SideNav } from "@/components/SideNav";
import { TopBar } from "@/components/TopBar";
import { RightPanel } from "@/components/RightPanel";
import { requireUser } from "@/lib/session";

/** Signed-in shell. The proxy already sends signed-out users to /login; this check is the second line. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  return (
    <>
      <SideNav />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main id="main" tabIndex={-1} className="flex-1 overflow-y-auto">
          {children}
        </main>
      </div>
      <RightPanel />
    </>
  );
}
