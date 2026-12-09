// Feature #8: the server browser's chrome.downloads over a fake CDP (the real-Chrome run is downloads-chrome.test.ts).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, statSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { CdpEvent, CdpLike } from "./cdp.ts";
import { GUID_RE, ServerDownloads, downloadDirFor } from "./downloads.ts";
import { makeChrome } from "./chrome-shim.ts";

const PDF = Buffer.from("%PDF-1.4\nGSTR-2B demo\n%%EOF\n");
const G1 = "11111111-aaaa-4bbb-8ccc-000000000001";
const G2 = "22222222-aaaa-4bbb-8ccc-000000000002";

function fakeCdp() {
  const sent: { method: string; params: Record<string, unknown> }[] = [];
  const hs = new Set<(e: CdpEvent) => void>();
  const cdp: CdpLike = { send: async (method, params) => (sent.push({ method, params: (params ?? {}) as Record<string, unknown> }), {}), on: (h) => (hs.add(h), () => void hs.delete(h)), close() {} };
  return { cdp, sent, emit: (method: string, params: Record<string, unknown>, sessionId?: string) => hs.forEach((h) => h({ method, params, ...(sessionId ? { sessionId } : {}) })) };
}
async function mk(o: Partial<ConstructorParameters<typeof ServerDownloads>[1]> = {}, root = mkdtempSync(join(tmpdir(), "finorch-dl-"))) {
  const f = fakeCdp();
  const dir = downloadDirFor(root, "user-a");
  const dl = new ServerDownloads(f.cdp, { dir, ...o });
  await dl.start();
  const created: unknown[] = [];
  const changed: unknown[] = [];
  dl.onCreated.addListener((i) => void created.push(i));
  dl.onChanged.addListener((d) => void changed.push(d));
  return { ...f, dl, dir, root, created, changed };
}
const begin = (guid = G1, extra: Record<string, unknown> = {}) => ({ guid, url: "https://gst.example.gov.in/dl/gstr2b", suggestedFilename: "GSTR2B_Dec.pdf", frameId: "F1", ...extra });
const done = (guid = G1, n = PDF.length) => ({ guid, state: "completed", receivedBytes: n, totalBytes: n });

// download-captured-and-linked-to-run (server browser leg: the worker's own input is a DownloadItem and a readable file)
test("setDownloadBehavior: allowAndName into the user's own 0700 directory with events on", async () => {
  const t = await mk();
  const c = t.sent.find((x) => x.method === "Browser.setDownloadBehavior")!;
  assert.deepEqual(c.params, { behavior: "allowAndName", downloadPath: t.dir, eventsEnabled: true });
  assert.equal(statSync(t.dir).mode & 0o777, 0o700);
  assert.ok(t.dir.startsWith(join(t.root, "_downloads")));
});

test("events map to onCreated / onChanged with DownloadItem-shaped objects; search returns the item", async () => {
  const t = await mk({ frameUrl: (f) => (f === "F1" ? "https://gst.example.gov.in/returns" : undefined) });
  t.emit("Browser.downloadWillBegin", begin());
  await t.dl.idle();
  assert.equal(t.created.length, 1);
  const c = t.created[0] as Record<string, unknown>;
  assert.equal(typeof c.id, "number");
  assert.equal(c.url, "https://gst.example.gov.in/dl/gstr2b");
  assert.equal(c.finalUrl, "https://gst.example.gov.in/dl/gstr2b");
  assert.equal(c.referrer, "https://gst.example.gov.in/returns");
  assert.equal(c.state, "in_progress");
  assert.match(String(c.filename), /GSTR2B_Dec\.pdf$/);
  writeFileSync(join(t.dir, G1), PDF);
  t.emit("Browser.downloadProgress", { guid: G1, state: "inProgress", receivedBytes: 5, totalBytes: PDF.length });
  t.emit("Browser.downloadProgress", done());
  await t.dl.idle();
  assert.equal(t.changed.length, 1);
  const d = t.changed[0] as { id: number; state: { previous: string; current: string } };
  assert.equal(d.id, c.id);
  assert.deepEqual(d.state, { previous: "in_progress", current: "complete" });
  const [item] = await t.dl.search({ id: d.id });
  assert.equal(item!.state, "complete");
  assert.equal(item!.fileSize, PDF.length);
  assert.equal(item!.mime, "application/pdf");
  assert.equal(item!.url, "https://gst.example.gov.in/dl/gstr2b", "the original URL stays");
  assert.ok(item!.finalUrl.startsWith("data:application/pdf;base64,"), "the worker reads the bytes from the data URL, no fetch");
  assert.equal(Buffer.from(item!.finalUrl.split(",")[1]!, "base64").equals(PDF), true);
  assert.deepEqual(await t.dl.search({ id: 999 }), []);
});

test("the bytes are handed over once; the disk copy is gone as soon as the download is complete", async () => {
  const t = await mk();
  t.emit("Browser.downloadWillBegin", begin());
  writeFileSync(join(t.dir, G1), PDF);
  t.emit("Browser.downloadProgress", done());
  await t.dl.idle();
  assert.deepEqual(readdirSync(t.dir), [], "no file stays on the server disk");
  const id = (t.created[0] as { id: number }).id;
  assert.ok((await t.dl.search({ id }))[0]!.finalUrl.startsWith("data:"));
  assert.equal((await t.dl.search({ id }))[0]!.finalUrl, "about:blank", "second read: nothing to fetch");
});

test("the real chrome.downloads of the shim is the ServerDownloads (the worker's view)", async () => {
  const t = await mk();
  const shim = makeChrome({ extId: "a".repeat(32), version: "1", browser: { onUpdated: new Set(), onRemoved: new Set(), tabs: new Map() } as never, downloads: t.dl });
  const seen: number[] = [];
  shim.chrome.downloads.onCreated.addListener((i: { id: number }) => void seen.push(i.id));
  t.emit("Browser.downloadWillBegin", begin());
  await t.dl.idle();
  assert.deepEqual(seen, [1]);
  assert.equal((await shim.chrome.downloads.search({ id: 1 })).length, 1);
  assert.equal(await shim.chrome.permissions.contains({ permissions: ["downloads"] }), true);
});

// other-users-file-refused (host leg)
test("per-user directories: user B's shim never sees or reads user A's download", async () => {
  const root = mkdtempSync(join(tmpdir(), "finorch-dl-"));
  const a = await mk({}, root);
  const fb = fakeCdp();
  const b = new ServerDownloads(fb.cdp, { dir: downloadDirFor(root, "user-b") });
  await b.start();
  assert.notEqual(downloadDirFor(root, "user-a"), downloadDirFor(root, "user-b"));
  assert.equal(downloadDirFor(root, "a/b") === downloadDirFor(root, "a_b"), false);
  a.emit("Browser.downloadWillBegin", begin());
  writeFileSync(join(a.dir, G1), PDF);
  a.emit("Browser.downloadProgress", done());
  await a.dl.idle();
  assert.deepEqual(await b.search({}), [], "B knows no download of A");
  assert.deepEqual(await b.search({ id: 1 }), []);
  // B is told about the same guid (it cannot be, but if it were): B's own directory has no such file.
  fb.emit("Browser.downloadWillBegin", begin());
  fb.emit("Browser.downloadProgress", done());
  await b.idle();
  const [item] = await b.search({ id: 1 });
  assert.equal(item!.finalUrl, "about:blank", "A's bytes never reach B");
  assert.equal(readdirSync(a.dir).length, 0);
});

test("path traversal: a guid that is not a plain id never becomes a path; a suggested name is only a label", async () => {
  const t = await mk();
  writeFileSync(join(t.root, "secret.pdf"), PDF);
  for (const bad of ["../secret", "..%2fsecret", "a/b", "", "x".repeat(200), ".hidden-guid-xx"]) {
    assert.equal(GUID_RE.test(bad), false, bad);
    assert.equal(t.dl.filePath(bad), undefined);
    t.emit("Browser.downloadWillBegin", begin(bad));
  }
  await t.dl.idle();
  assert.equal(t.created.length, 0, "no download is created for an unsafe guid");
  assert.equal(existsSync(join(t.root, "secret.pdf")), true, "nothing outside the directory was touched");
  t.emit("Browser.downloadWillBegin", begin(G1, { suggestedFilename: "../../../etc/passwd.pdf" }));
  await t.dl.idle();
  const f = (t.created[0] as { filename: string }).filename;
  assert.equal(f, join(t.dir, "passwd.pdf"), "base name only, inside the directory");
});

test("a symlink named as the guid is refused (never followed), and removed", async () => {
  const t = await mk();
  writeFileSync(join(t.root, "secret.pdf"), PDF);
  symlinkSync(join(t.root, "secret.pdf"), join(t.dir, G1));
  t.emit("Browser.downloadWillBegin", begin());
  t.emit("Browser.downloadProgress", done());
  await t.dl.idle();
  const [item] = await t.dl.search({ id: 1 });
  assert.equal(item!.finalUrl, "about:blank");
  assert.equal(item!.state, "complete");
  assert.deepEqual(readdirSync(t.dir), [], "the link is removed");
  assert.equal(existsSync(join(t.root, "secret.pdf")), true, "its target is not");
});

test("a directory named as the guid is not read", async () => {
  const t = await mk();
  mkdirSync(join(t.dir, G1));
  t.emit("Browser.downloadWillBegin", begin());
  t.emit("Browser.downloadProgress", done());
  await t.dl.idle();
  assert.equal((await t.dl.search({ id: 1 }))[0]!.finalUrl, "about:blank");
});

test("a download that is cancelled or too big is interrupted and its partial file removed", async () => {
  const t = await mk({ maxBytes: 100 });
  t.emit("Browser.downloadWillBegin", begin(G1));
  writeFileSync(join(t.dir, `${G1}.crdownload`), "x");
  t.emit("Browser.downloadProgress", { guid: G1, state: "canceled", receivedBytes: 1, totalBytes: 0 });
  t.emit("Browser.downloadWillBegin", begin(G2));
  writeFileSync(join(t.dir, `${G2}.crdownload`), "x".repeat(10));
  t.emit("Browser.downloadProgress", { guid: G2, state: "inProgress", receivedBytes: 50, totalBytes: 5000 });
  await t.dl.idle();
  assert.deepEqual(readdirSync(t.dir), []);
  assert.deepEqual((t.changed as { state: { current: string } }[]).map((c) => c.state.current), ["interrupted", "interrupted"]);
  assert.ok(t.sent.some((c) => c.method === "Browser.cancelDownload" && c.params.guid === G2), "an oversized file is stopped in Chrome");
  assert.equal((await t.dl.search({ id: 2 }))[0]!.error, "FILE_TOO_LARGE");
});

test("a download from a private address is cancelled and never shown to the worker", async () => {
  const t = await mk({ blocked: async (u) => u.includes("169.254.169.254") });
  t.emit("Browser.downloadWillBegin", begin(G1, { url: "http://169.254.169.254/latest/meta-data.pdf" }));
  await t.dl.idle();
  assert.equal(t.created.length, 0);
  assert.ok(t.sent.some((c) => c.method === "Browser.cancelDownload" && c.params.guid === G1));
  assert.deepEqual(await t.dl.search({}), []);
});

test("memory copy and a forgotten disk file go after the TTL; a stuck download is stopped", async () => {
  const t = await mk({ memoryTtlMs: 40, diskTtlMs: 60 });
  t.emit("Browser.downloadWillBegin", begin(G1));
  writeFileSync(join(t.dir, G1), PDF);
  t.emit("Browser.downloadProgress", done(G1));
  t.emit("Browser.downloadWillBegin", begin(G2)); // never finishes
  writeFileSync(join(t.dir, `${G2}.crdownload`), "part");
  await t.dl.idle();
  await new Promise((r) => setTimeout(r, 200));
  await t.dl.idle();
  assert.deepEqual(await t.dl.search({ id: 1 }), [], "expired: forgotten");
  assert.deepEqual(readdirSync(t.dir), [], "the stuck download's partial file is gone");
  assert.ok(t.sent.some((c) => c.method === "Browser.cancelDownload" && c.params.guid === G2));
});

test("events that carry a session id (a page's own, deprecated) are ignored; dispose removes the directory", async () => {
  const t = await mk();
  t.emit("Browser.downloadWillBegin", begin(), "S1");
  await t.dl.idle();
  assert.equal(t.created.length, 0);
  writeFileSync(join(t.dir, "left"), "x");
  await t.dl.dispose();
  assert.equal(existsSync(t.dir), false);
  t.emit("Browser.downloadWillBegin", begin());
  await t.dl.idle();
  assert.equal(t.created.length, 0, "after dispose nothing is handled");
});

test("start empties a directory an earlier session left behind", async () => {
  const root = mkdtempSync(join(tmpdir(), "finorch-dl-"));
  const dir = downloadDirFor(root, "user-a");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "old"), "x");
  await new ServerDownloads(fakeCdp().cdp, { dir }).start();
  assert.deepEqual(readdirSync(dir), []);
});

// L4: memory is bounded per user, and a list call never encodes or hands over bytes.
test("search without an id lists items without bytes and keeps them for search({id})", async () => {
  const t = await mk();
  t.emit("Browser.downloadWillBegin", begin());
  writeFileSync(join(t.dir, G1), PDF);
  t.emit("Browser.downloadProgress", done());
  await t.dl.idle();
  const id = (t.created[0] as { id: number }).id;
  const list = await t.dl.search();
  assert.equal(list.length, 1);
  assert.equal(list[0]!.finalUrl, "about:blank", "no data: URL bytes in a list");
  assert.ok((await t.dl.search({ id }))[0]!.finalUrl.startsWith("data:application/pdf;base64,"), "a list call did not take the bytes");
});

test("held bytes are capped per user: the oldest finished file loses its bytes (file_unread), the newest keeps them", async () => {
  const big = (c: string) => Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(400, c)]);
  const t = await mk({ maxHeldBytes: 1000 }); // three files of ~409 bytes: the third pushes the first out
  const guids = ["aaaaaaaa-0000-4000-8000-000000000001", "aaaaaaaa-0000-4000-8000-000000000002", "aaaaaaaa-0000-4000-8000-000000000003"];
  for (const [i, g] of guids.entries()) {
    const b = big(String(i));
    t.emit("Browser.downloadWillBegin", begin(g));
    writeFileSync(join(t.dir, g), b);
    t.emit("Browser.downloadProgress", done(g, b.length));
    await t.dl.idle();
  }
  const ids = t.created.map((c) => (c as { id: number }).id);
  assert.equal((await t.dl.search({ id: ids[0]! }))[0]!.finalUrl, "about:blank", "oldest: bytes dropped");
  assert.ok((await t.dl.search({ id: ids[1]! }))[0]!.finalUrl.startsWith("data:"), "second still held");
  assert.ok((await t.dl.search({ id: ids[2]! }))[0]!.finalUrl.startsWith("data:"), "newest still held");
});

test("L-a: bytes are evicted by completion time, and a file that just completed keeps its bytes even if it began first", async () => {
  const big = (c: string) => Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(400, c)]);
  const t = await mk({ maxHeldBytes: 500 }); // room for one file of ~409 bytes
  const A = "bbbbbbbb-0000-4000-8000-00000000000a";
  const B = "bbbbbbbb-0000-4000-8000-00000000000b";
  const a = big("a");
  const b = big("b");
  t.emit("Browser.downloadWillBegin", begin(A)); // A begins first ...
  t.emit("Browser.downloadWillBegin", begin(B));
  writeFileSync(join(t.dir, B), b);
  t.emit("Browser.downloadProgress", done(B, b.length)); // ... B finishes first ...
  await t.dl.idle();
  writeFileSync(join(t.dir, A), a);
  t.emit("Browser.downloadProgress", done(A, a.length)); // ... A finishes last and must not lose its bytes
  await t.dl.idle();
  const idA = (t.created[0] as { id: number }).id;
  const idB = (t.created[1] as { id: number }).id;
  assert.ok((await t.dl.search({ id: idA }))[0]!.finalUrl.startsWith("data:"), "the file that just completed keeps its bytes");
  assert.equal((await t.dl.search({ id: idB }))[0]!.finalUrl, "about:blank", "the one that completed earlier lost them");
});
