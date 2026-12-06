/**
 * CORE2-5 A3: the run statuses the stale-run reaper (stale-runs.ts) may end. Only runs that should be moving: a run
 * that waits for a person (waiting_human, paused, needs_repair, and ready_to_submit = WAIT_APPROVE, D-rev20) is never
 * reaped. With one active run per chat (R-5) and
 * one hands-run per browser (A2), a waiting run in chat A has no socket while chat B's run holds the browser; it must
 * still be there when the user comes back to chat A.
 */
import { zRunStatus, type RunStatus } from "@orchesh/shared";

const S = zRunStatus.enum;
export const REAP_STATUSES: readonly RunStatus[] = [S.queued, S.running];
