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

// Live run 6 (docs-three-pages, nodejs.org fs.html): a page over 5000 elements was refused here on every look, and the run
// waited with no word. The snapshotter now cuts to the frame's own limits, so such a page is accepted.
test("run 6: a snapshot of a huge reference page is accepted (the snapshotter keeps to the frame limits)", async () => {
  const { snapshot } = await import("@orchesh/snapshot");
  const kids = Array.from({ length: 7000 }, (_, i) => ({ tag: i % 2 ? "a" : "p", attrs: i % 2 ? { href: `/x${i}` } : {}, text: `entry number ${i}`, children: [] }));
  const root = { tag: "body", attrs: {}, text: "", children: [...kids, { tag: "button", attrs: {}, text: "Next", children: [] }] };
  const snap = snapshot(root, { url: "https://nodejs.org/docs/latest/api/fs.html" }).snapshot;
  const p = zSnapshotFrame.safeParse({ epoch: 1, host: "nodejs.org", snapshot: snap });
  assert.ok(p.success, p.success ? "" : JSON.stringify(p.error.issues[0]?.path));
  assert.equal(p.data.snapshot.els.at(-1)?.role, "button");
});
