/**
 * CORE2-6 (D-live1): what BuildBadge shows, from the page's first build id and the latest /api/build answer. Pure,
 * so it is tested without a browser. Words: BUILD_TERMS.
 */
import { BUILD_TERMS as W, type BuildInfo, buildStale } from "@orchesh/shared";

export interface BuildView {
  /** Small muted text, e.g. "build 310a956+". */
  label: string;
  /** Tooltip: the full id, the start time, and in dev "server runs older code: restart needed". */
  title: string;
  /** Dev only: HEAD moved since the server started. */
  restart: boolean;
  /** The server now runs another build than the one this page loaded with: show the reload line. */
  stale: boolean;
}

/** `seen` = the id this page got first (null before the first answer); `now` = the latest answer (null = no answer). */
export function buildView(seen: string | null, now: BuildInfo | null, time: (iso: string) => string): BuildView | null {
  if (!now) return null;
  const label = `${W.build} ${now.sha ?? W.noGit}${now.dirty ? "+" : ""}`;
  const restart = now.head_moved === true;
  const title = [`${W.build} ${now.id}`, W.started(time(now.started_at)), ...(restart ? [W.restartNeeded] : [])].join(" · ");
  return { label, title, restart, stale: buildStale(seen, now.id) };
}
