/**
 * M3 C3 root cause (6 Dec 2026): a loaded WhatsApp Web page sends chat rows as `{ role: "button", row: true }`
 * (@orchesh/snapshot SnapEl.row). The server's strict element schema had no `row` key, so every snapshot with a chat
 * row failed to parse and onSnapshot dropped it with no log: the run waited for a page it never accepted, the socket
 * slept and reconnected, and the loading wait started over (run …4642 stayed queued).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { zSnapshotFrame } from "./frames";

const sig = "0123456789abcdef";

test("C3: a snapshot with a WhatsApp chat row (row: true) is accepted, and row stays a flag only", () => {
  const frame = {
    epoch: 1, host: "web.whatsapp.com",
    snapshot: {
      page_sig: sig, url_path: "/", text_hashes: [],
      els: [
        { id: 0, role: "textbox", label: "Search input textbox" },
        { id: 1, role: "button", label: "Chinnu", row: true },
        { id: 2, role: "button", label: "New chat", icon: true },
      ],
    },
  };
  const p = zSnapshotFrame.safeParse(frame);
  assert.ok(p.success, p.success ? "" : JSON.stringify(p.error.issues[0]));
  assert.equal(p.data.snapshot.els[1]!.row, true);
  assert.ok(!zSnapshotFrame.safeParse({ ...frame, snapshot: { ...frame.snapshot, els: [{ id: 1, role: "button", row: "yes" }] } }).success);
});
