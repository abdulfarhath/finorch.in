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

test("live run 5: a frame's raw_doc flag (a JSON / text tab) is read; a bad value parses to absent, never a dropped frame", () => {
  const frame = { epoch: 2, host: "httpbin.org", snapshot: { page_sig: sig, url_path: "/post", text_hashes: [], els: [{ id: 0, role: "text", shape: { len: 600, digits: true } }] } };
  const on = zSnapshotFrame.safeParse({ ...frame, raw_doc: true });
  assert.ok(on.success);
  assert.equal(on.data.raw_doc, true);
  const odd = zSnapshotFrame.safeParse({ ...frame, raw_doc: "yes" });
  assert.ok(odd.success, "an odd value never drops the snapshot");
  assert.equal(odd.data.raw_doc, undefined);
  assert.equal(zSnapshotFrame.safeParse(frame).data?.raw_doc, undefined);
});
