import type { Metadata } from "next";
import { STATE_TERMS as T } from "@orchesh/shared";
import { ListEmpty } from "@/components/states";
import "@/components/shell/shell.css";

export const metadata: Metadata = { title: T.notFoundTitle };

/** Any unknown address (and every notFound() call): Orchesh says so and links home. */
export default function NotFound() {
  return (
    <div className="shell-scroll">
      <main id="main" tabIndex={-1} className="hm main">
        <div className="section-head"><h1>{T.notFoundTitle}</h1></div>
        <ListEmpty text={T.notFound} action={{ label: T.goHome, href: "/" }} />
      </main>
    </div>
  );
}
