/**
 * D-fetchflow1, dev and test only: the fetch flow driven by scripted fixtures shaped exactly like the real events, for
 * the screenshots and the video of .github/workflows/ui-shots.yml. Not served in production (404). No data, no session.
 * ?state=connect|fetch|read|error|done|folded (a still), ?play=1 (the whole sequence), ?theme=light|dark.
 */
import { notFound } from "next/navigation";
import { FetchFlowDemo } from "./Demo";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const q = await searchParams;
  return <FetchFlowDemo state={q.state ?? "done"} play={q.play === "1"} theme={q.theme === "light" ? "light" : "dark"} />;
}
