// D-158 (P5b): permission state handling, which downloads belong to the run, how a file is read, the type/size filter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DOWNLOAD_MAX_BYTES } from "@orchesh/shared";
import {
  belongsToRun, decodeDataUrl, downloadsOn, downloadsReply, fromB64, hostOf, planDownload, readCapped, readWay, serial, type DownloadInfo, type PermissionsApi,
} from "./downloads.ts";

/** A fake chrome.permissions holding `downloads` or not. */
function fakePerms(on: boolean, opts: { grantOnAsk?: boolean; throws?: boolean } = {}) {
  const state = { on, removed: 0, asked: 0 };
  const api: PermissionsApi = {
    contains: async (p) => {
      if (opts.throws) throw new Error("no api");
      assert.deepEqual(p, { permissions: ["downloads"] });
      return state.on;
    },
    remove: async () => { state.removed++; state.on = false; return true; },
  };
  const ask = async () => { state.asked++; if (opts.grantOnAsk) state.on = true; return "closed" as const; };
  return { api, state, ask };
}

test("permission: status reads the browser's grant; a failing call counts as off", async () => {
  assert.equal(await downloadsOn(fakePerms(true).api), true);
  assert.equal(await downloadsOn(fakePerms(false).api), false);
  assert.equal(await downloadsOn(fakePerms(true, { throws: true }).api), false);
  const f = fakePerms(true);
  assert.deepEqual(await downloadsReply(f.api, undefined, f.ask), { ok: true, on: true });
  assert.equal(f.state.asked, 0, "status never asks");
});

test("permission: on asks once through the grant window; the reply is the browser's answer", async () => {
  const yes = fakePerms(false, { grantOnAsk: true });
  assert.deepEqual(await downloadsReply(yes.api, true, yes.ask), { ok: true, on: true });
  assert.equal(yes.state.asked, 1);
  const no = fakePerms(false);
  assert.deepEqual(await downloadsReply(no.api, true, no.ask), { ok: true, on: false }, "the user said no in the browser prompt");
  const held = fakePerms(true);
  assert.deepEqual(await downloadsReply(held.api, true, held.ask), { ok: true, on: true });
  assert.equal(held.state.asked, 0, "already on: no prompt");
  const nowin = fakePerms(false);
  assert.deepEqual(await downloadsReply(nowin.api, true, async () => "no_window"), { ok: false, error: "no_window" });
});

test("permission: off removes it (no prompt); already off does nothing", async () => {
  const on = fakePerms(true);
  assert.deepEqual(await downloadsReply(on.api, false, on.ask), { ok: true, on: false });
  assert.equal(on.state.removed, 1);
  const off = fakePerms(false);
  assert.deepEqual(await downloadsReply(off.api, false, off.ask), { ok: true, on: false });
  assert.equal(off.state.removed, 0);
});

test("manifest: downloads is optional, never asked at install", () => {
  const m = JSON.parse(readFileSync(join(import.meta.dirname, "../static/manifest.json"), "utf8")) as { permissions: string[]; optional_permissions?: string[] };
  assert.ok(!m.permissions.includes("downloads"));
  assert.deepEqual(m.optional_permissions, ["downloads"]);
});

test("only downloads from the run's site count; never another extension's; no run = none", () => {
  const base = { url: "https://portal.example.in/receipt?id=1", finalUrl: "https://portal.example.in/receipt?id=1", referrer: "https://portal.example.in/pay" };
  assert.equal(belongsToRun(base, "portal.example.in"), true);
  assert.equal(belongsToRun({ url: "blob:https://portal.example.in/0b1c", referrer: "" }, "portal.example.in"), true);
  assert.equal(belongsToRun({ url: "https://cdn.other.com/f.pdf", referrer: "https://portal.example.in/x" }, "portal.example.in"), true, "started from the run page");
  assert.equal(belongsToRun({ url: "https://other.com/f.pdf", referrer: "https://other.com/" }, "portal.example.in"), false);
  assert.equal(belongsToRun({ url: "data:application/pdf;base64,JVBERi0=", referrer: "" }, "portal.example.in"), false);
  assert.equal(belongsToRun({ ...base, byExtensionId: "abc" }, "portal.example.in"), false);
  assert.equal(belongsToRun(base, undefined), false);
  assert.equal(hostOf("ftp://x.com/a"), undefined);
});

test("read way: data decoded, same-origin and blob in the run tab, other allowed https from the worker, else none", () => {
  const tab = "https://portal.example.in";
  const allowed = (u: string) => ["portal.example.in", "files.example.in"].includes(new URL(u).hostname);
  assert.equal(readWay("data:text/csv,a%2Cb", tab, allowed), "data");
  assert.equal(readWay("blob:https://portal.example.in/0b1c", tab, allowed), "page");
  assert.equal(readWay("blob:https://evil.com/0b1c", tab, allowed), "none");
  assert.equal(readWay("https://portal.example.in/r.pdf", tab, allowed), "page");
  assert.equal(readWay("https://files.example.in/r.pdf", tab, allowed), "worker");
  // Review fix: never a credentialed worker fetch to a host off the allow-list (another site, or the app itself).
  assert.equal(readWay("https://mail.example.com/inbox.csv", tab, allowed), "none");
  assert.equal(readWay("https://app.finorch.test/api/files/evidence/x", tab, allowed), "none");
  assert.equal(readWay("http://localhost:3100/api/files/evidence/x", tab, () => false), "none");
  assert.equal(readWay("http://portal.example.in/r.pdf", tab, allowed), "none");
  assert.equal(readWay("http://localhost:4000/lite/r.pdf", "http://localhost:4000", () => false), "page");
  assert.equal(readWay("file:///home/x/r.pdf", tab, allowed), "none");
  assert.deepEqual([...decodeDataUrl("data:text/csv,a%2Cb")!], [...new TextEncoder().encode("a,b")]);
  assert.deepEqual([...decodeDataUrl("data:application/pdf;base64,JVBERi0=")!], [...new TextEncoder().encode("%PDF-")]);
  assert.equal(decodeDataUrl("https://x"), null);
  assert.deepEqual([...fromB64("JVBERi0=")], [...new TextEncoder().encode("%PDF-")]);
});

const item = (filename: string, fileSize = 100, mime = ""): DownloadInfo =>
  ({ id: 7, url: "https://p.in/f", finalUrl: "https://p.in/f", referrer: "", filename, mime, fileSize, totalBytes: fileSize });
const pdf = new TextEncoder().encode("%PDF-1.7 body");

test("filter: kept types go up with headers (cleaned name, step); others are skipped before any read", async () => {
  let reads = 0;
  const read = async () => { reads++; return pdf; };
  const p = await planDownload(item("/home/u/Downloads/receipt 1.pdf"), "s04", read);
  assert.ok(p.upload);
  assert.deepEqual(p.headers, { "content-type": "application/pdf", "x-download-type": "pdf", "x-file-name": "receipt%201.pdf", "x-step-id": "s04" });
  assert.deepEqual(await planDownload(item("setup.exe"), "s04", read), { upload: false, skip: "file_type" });
  assert.deepEqual(await planDownload(item("big.zip", DOWNLOAD_MAX_BYTES + 1), "s04", read), { upload: false, skip: "file_size" });
  assert.equal(reads, 1, "nothing is read for a file that cannot be kept");
});

test("filter: unread, too big once read, or bytes not of the type are skipped", async () => {
  assert.deepEqual(await planDownload(item("r.pdf", -1), undefined, async () => null), { upload: false, skip: "file_unread" });
  assert.deepEqual(await planDownload(item("r.pdf", -1), undefined, async () => { throw new Error("x"); }), { upload: false, skip: "file_unread" });
  assert.deepEqual(await planDownload(item("r.pdf", -1), undefined, async () => new Uint8Array(DOWNLOAD_MAX_BYTES + 1)), { upload: false, skip: "file_size" });
  assert.deepEqual(await planDownload(item("r.pdf"), undefined, async () => new TextEncoder().encode("<html>login</html>")), { upload: false, skip: "file_unread" });
  const ok = await planDownload(item("r.pdf"), undefined, async () => pdf);
  assert.ok(ok.upload && !("x-step-id" in ok.headers));
});

test("grant window: heading, plain line, allow as the main button, not now, a status line", async () => {
  const { grantView } = await import("./grant-view.ts");
  type El = { tag: string; id?: string; className?: string; type?: string; textContent?: string; attrs: Record<string, string>; kids: El[] };
  const doc = {
    createElement: (tag: string): El & { setAttribute(k: string, v: string): void; append(...k: El[]): void } => {
      const el = { tag, attrs: {} as Record<string, string>, kids: [] as El[] };
      return Object.assign(el, { setAttribute: (k: string, v: string) => { el.attrs[k] = v; }, append: (...k: El[]) => { el.kids.push(...k); } });
    },
  } as unknown as Document;
  const box = grantView(doc) as unknown as El;
  const { DOWNLOADS_TERMS } = await import("@orchesh/shared");
  assert.equal(box.attrs["aria-labelledby"], "grant-h");
  assert.deepEqual(box.kids.map((k) => k.id ?? k.tag), ["grant-h", "p", "grant-allow", "grant-no", "grant-said"]);
  assert.equal(box.kids[0]!.textContent, DOWNLOADS_TERMS.grant.title);
  assert.equal(box.kids[2]!.className, "btn btn--primary");
  assert.equal(box.kids[2]!.textContent, "allow");
  assert.equal(box.kids[4]!.attrs.role, "status");
  const html = readFileSync(join(import.meta.dirname, "../static/grant.html"), "utf8");
  assert.match(html, /<script src="grant.js" defer><\/script>/);
  assert.doesNotMatch(html, /<script>(?!<)/, "no inline script (CSP self only)");
});

test("readCapped: the body up to the cap; a bigger body (said or streamed) or a failed response is null", async () => {
  const body = (n: number, length?: number) =>
    new Response(new Uint8Array(n).fill(65), { headers: length === undefined ? {} : { "content-length": String(length) } });
  assert.equal((await readCapped(body(10), 10))?.length, 10);
  assert.equal(await readCapped(body(10, 11), 10), null, "content-length over the cap: not read");
  const streamed = new Response(new ReadableStream({
    start(c) { c.enqueue(new Uint8Array(6)); c.enqueue(new Uint8Array(6)); c.close(); },
  }));
  assert.equal(await readCapped(streamed, 10), null, "no length header: stops once the stream passes the cap");
  assert.equal(await readCapped(new Response("x", { status: 404 }), 10), null);
  assert.equal(await readCapped(null, 10), null);
});

test("serial: two pending-list updates that start together both land", async () => {
  const lock = serial();
  let store: Record<string, number> = {};
  const add = (k: string) => lock(async () => {
    const copy = { ...store };
    await new Promise((r) => setTimeout(r, 5));
    copy[k] = 1;
    store = copy;
  });
  await Promise.all([add("a"), add("b"), add("c")]);
  assert.deepEqual(Object.keys(store).sort(), ["a", "b", "c"]);
  await assert.rejects(lock(async () => { throw new Error("x"); }));
  assert.equal(await lock(async () => 7), 7, "a failed step does not block the next");
});
