// D-rev11 (R4): what the snapshot after a gate's "continue" means (training `gateChecked`). Pure: no DB, no socket.
// The gate is done only when its page is gone. The same gate page again keeps the gate open and saves no step; a
// login page that came back as fill-first (a failed sign-in that cleared the user name) is the same gate page too:
// before, `still` read undefined there and the LOGIN step was saved as done.
import type { GateKind } from "@orchesh/shared";
import { scanGates, type DetectedGate, type Snapshot } from "@orchesh/snapshot";

export type AfterGate =
  /** Not done: open `kind` again. `announce` = tell the extension (its detector does not open a fill-first gate). */
  | { t: "reopen"; kind: GateKind; announce: boolean; shown: DetectedGate }
  /** Done: save the gate step; `next` = a new gate on the new page (OTP after login). */
  | { t: "done"; next?: GateKind; shown?: DetectedGate };

/** `gate` = the open gate's kind and the page it opened on; `snap` = the first snapshot after continue. */
export function afterGate(gate: { kind: string; sig: string }, snap: Snapshot): AfterGate {
  const scan = scanGates(snap);
  const shown = scan.gates[0];
  if (!shown) return { t: "done" };
  if (scan.fillFirst) {
    const own = scan.gates.find((g) => g.kind === gate.kind);
    return own ? { t: "reopen", kind: own.kind, announce: true, shown: own } : { t: "done" };
  }
  if (snap.page_sig === gate.sig) return { t: "reopen", kind: shown.kind, announce: false, shown };
  return { t: "done", next: shown.kind, shown };
}
