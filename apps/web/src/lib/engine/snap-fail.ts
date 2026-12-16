/**
 * M9 H2: what a training run does when a snapshot WAIT finds no page and the run has none yet (pure; tested).
 *
 * Run 01a2486c: the tab was held by the side panel's human step after a hint; each WAIT came back `human_step`, all
 * four were counted as "no page", and the run paused with "The page of web.chat-app.test did not load" (false alarm).
 * Now only `no_page`, `snapshot_failed`, `exec_error` and unknown codes count. A held tab (HELD: human_step, paused,
 * taken_over) or a `gate` is looked at again after RELOOK_MS without counting. The pause card is posted only when the
 * run is still `running` in phase `explore`; otherwise the count resets quietly.
 */
import { HELD } from "./frames";

export const RELOOK_MS = 1000;
/** The run is working: it may look again and may get the "did not load" card. */
const WORKING: ReadonlySet<string> = new Set(["queued", "running"]);
/** Wait between counted looks. */
const RETRY_MS = 3000;
/** The look that posts the "did not load" card (the first three only look again). */
export const NO_PAGE_PAUSE_AT = 4;

type FailureClass = "held" | "no_page";

/** `held`: the tab is the user's for now (or a gate is open); `no_page`: the page really did not answer. */
export const failureClass = (failure: string | undefined): FailureClass =>
  failure !== undefined && (HELD.has(failure) || failure === "gate") ? "held" : "no_page";

type SnapFailStep =
  | { do: "relook"; fails: number; ms: number }
  | { do: "retry"; fails: number; ms: number }
  | { do: "pause"; fails: 0 }
  | { do: "quiet"; fails: 0 };

/** Next step and the new count, from the failure code, the count so far and the run's status + phase now. */
export function snapFailStep(
  failure: string | undefined,
  fails: number,
  run: { status: string; phase?: string } | undefined,
): SnapFailStep {
  // Review 6 Dec: look again only while the run works (queued / running); a paused or waiting run is looked at again
  // by resume / continue (advance), so no 1 s polling all night.
  if (failureClass(failure) === "held") {
    return run && WORKING.has(run.status) ? { do: "relook", fails, ms: RELOOK_MS } : { do: "quiet", fails: 0 };
  }
  const n = fails + 1;
  if (n < NO_PAGE_PAUSE_AT) return { do: "retry", fails: n, ms: RETRY_MS };
  // Review 6 Dec: a new run is still `queued` while it waits for its first page: it must get the card too.
  return run && WORKING.has(run.status) && run.phase === "explore" ? { do: "pause", fails: 0 } : { do: "quiet", fails: 0 };
}

/** D-rev23: the replay's lost looks before it gives up (about 6.5 minutes of looking: 5+10+20+40+60*5 s). */
export const LOST_LOOKS_MAX = 10;
const LOST_FIRST_MS = 5_000;
const LOST_MAX_MS = 60_000;

/**
 * D-core2-5h, D-rev23: the replay loop's look again after a lost look (`no_page` / `snapshot_failed`). A lost look
 * does not prove the tab is gone (a slow page answers no_page): look again after 5 s, doubling, at most 60 s; after
 * LOST_LOOKS_MAX in a row give up (the caller makes it a could-not-open SETUP wait). A good look resets the count
 * (the caller keeps it). The tab hold comes only from the extension's `tab_gone`.
 */
export function lostLook(fails: number): { do: "retry"; fails: number; ms: number } | { do: "give_up"; fails: 0 } {
  const n = fails + 1;
  if (n >= LOST_LOOKS_MAX) return { do: "give_up", fails: 0 };
  return { do: "retry", fails: n, ms: Math.min(LOST_MAX_MS, LOST_FIRST_MS * 2 ** (n - 1)) };
}

/** Live run 10 (weather-hyderabad): looks again at a page the run already read before it goes on with that page. */
export const KNOWN_LOOK_RETRIES = 2;

/**
 * Live run 10 (weather-hyderabad): a look failed (`snapshot_failed`: the tab kept loading, as the weather site's ads reload it;
 * `no_page`, ...) while the run holds the page it read just before (a step's own snapshot). The reply used to be dropped and
 * nothing asked again: the run sat on "running" with no word. Now: look again (3 s, 6 s), then go on with the page it holds
 * (the explorer reads it; an act on a page that moved meanwhile is refused as stale by the extension and looked at again).
 * A held tab (the user's turn, a gate) is not a failed look: the caller leaves it to the owner's answer as before.
 */
export function knownPageLook(failure: string | undefined, fails: number): { do: "retry"; fails: number; ms: number } | { do: "go_on"; fails: 0 } | { do: "held"; fails: number } {
  if (failureClass(failure) === "held") return { do: "held", fails };
  const n = fails + 1;
  if (n > KNOWN_LOOK_RETRIES) return { do: "go_on", fails: 0 };
  return { do: "retry", fails: n, ms: RETRY_MS * 2 ** (n - 1) };
}
