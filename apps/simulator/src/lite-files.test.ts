// Feature #8 simulator pages: downloads, blob page, upload checks, acknowledgement. Route level (no server) plus one
// real HTTP check of the response headers (the server is started on its own port).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { test } from "node:test";
import { CANARY } from "@orchesh/shared";
import { MAX_UPLOAD, PERIODS, arnOf, gstr2bPdf } from "./lite-files.ts";
import { liteRoute } from "./lite.ts";
import { SIM } from "./pages.ts";

type Up = Map<string, { name: string; bytes: Buffer }>;
const none = new URLSearchParams();
const noUp: Up = new Map();
const signedIn = () => {
  const s = {};
  liteRoute(s, "/lite/login", true, new URLSearchParams({ username: SIM.username, password: SIM.password, captcha: SIM.captcha }));
  return s;
};
const get = (s: object, path: string, q = "") => liteRoute(s, path, false, none, noUp, new URLSearchParams(q));
const upload = (s: object, bytes: Buffer, name: string, action = "upload") =>
  liteRoute(s, "/lite/upload", true, new URLSearchParams({ action }), new Map([["gstr2b", { name, bytes }]]));
const html = (o: object) => ("html" in o ? (o as { html: string }).html : assert.fail("not html: " + JSON.stringify(o).slice(0, 80)));
const dl = (o: object) => ("download" in o ? (o as { download: { name: string; type: string; bytes: Buffer } }).download : assert.fail("not a download"));

test("file pages need the lite login", () => {
  assert.deepEqual(get({}, "/lite/returns"), { go: "/lite/login" });
  assert.deepEqual(get({}, "/lite/upload"), { go: "/lite/login" });
  assert.deepEqual(get({}, "/lite/download/gstr2b", "period=042026"), { go: "/lite/login" });
});

test("GSTR-2B download: attachment name, PDF magic, deterministic per period, canary GSTIN only inside the bytes", () => {
  const s = signedIn();
  const a = dl(get(s, "/lite/download/gstr2b", "period=042026"));
  assert.equal(a.name, "GSTR2B_042026.pdf");
  assert.equal(a.type, "application/pdf");
  assert.equal(a.bytes.subarray(0, 5).toString(), "%PDF-");
  assert.ok(a.bytes.toString("latin1").includes("%%EOF"));
  assert.ok(a.bytes.toString("latin1").includes(CANARY.CANARY_GSTIN_1));
  assert.ok(a.bytes.toString("latin1").includes("042026"));
  assert.deepEqual(dl(get(s, "/lite/download/gstr2b", "period=042026")).bytes, a.bytes);
  assert.notDeepEqual(dl(get(s, "/lite/download/gstr2b", "period=052026")).bytes, a.bytes);
  assert.deepEqual(a.bytes, gstr2bPdf("042026"));
  assert.ok(!("download" in get(s, "/lite/download/gstr2b", "period=../x")));
  assert.equal((get(s, "/lite/download/gstr2b") as { status?: number }).status, 404);
});

test("xref offsets of the synthetic PDF point at the objects", () => {
  const t = gstr2bPdf("042026").toString("latin1");
  const xref = Number(/startxref\n(\d+)/.exec(t)![1]);
  assert.equal(t.slice(xref, xref + 4), "xref");
  for (const m of t.matchAll(/(\d{10}) 00000 n /g)) assert.match(t.slice(Number(m[1])), /^\d 0 obj/);
});

test("challan PDF and summary CSV downloads", () => {
  const s = signedIn();
  const c = dl(get(s, "/lite/download/challan", "period=062026"));
  assert.equal(c.name, "Challan_062026.pdf");
  assert.equal(c.bytes.subarray(0, 5).toString(), "%PDF-");
  const v = dl(get(s, "/lite/download/summary", "period=062026"));
  assert.equal(v.type, "text/csv");
  assert.equal(v.name, "Summary_062026.csv");
  assert.ok(v.bytes.toString().startsWith("gstin,period,"));
  assert.ok(v.bytes.toString().includes(CANARY.CANARY_GSTIN_1));
});

test("returns page: static text, GSTIN never in the visible text, blob download script with a CSV per period", () => {
  const h = html(get(signedIn(), "/lite/returns"));
  assert.match(h, /Download GSTR-2B/);
  assert.match(h, /Download challan/);
  assert.match(h, /new Blob\(/);
  assert.match(h, /a\.download=/);
  const visible = h.replace(/<script[\s\S]*?<\/script>/g, "");
  assert.ok(!visible.includes(CANARY.CANARY_GSTIN_1));
  for (const p of PERIODS) assert.ok(!visible.includes(`>${p.value}<`), "period values only as option values");
});

test("upload page: labelled file input, Upload and Submit buttons", () => {
  const h = html(get(signedIn(), "/lite/upload"));
  assert.match(h, /<label for="f_gstr2b">Upload GSTR-2B \(PDF\)<\/label><input type="file" id="f_gstr2b"/);
  assert.match(h, /enctype="multipart\/form-data"/);
  assert.match(h, />Upload<\/button>/);
  assert.match(h, />Submit<\/button>/);
});

test("upload accepts a PDF and shows the exact file by name, size and sha256 prefix", () => {
  const s = signedIn();
  const pdf = gstr2bPdf("052026");
  const h = html(upload(s, pdf, "my2b.pdf"));
  const sha = createHash("sha256").update(pdf).digest("hex");
  assert.ok(h.includes(`Uploaded: my2b.pdf (${pdf.length} bytes, sha256 ${sha.slice(0, 12)})`));
  assert.ok(!h.includes(`role="alert"`));
});

test("upload rejects a non-PDF and an over-size file", () => {
  const s = signedIn();
  const bad = html(upload(s, Buffer.from("hello, not a pdf"), "x.pdf"));
  assert.match(bad, /Upload a PDF file/);
  assert.ok(!bad.includes("Uploaded:"));
  const big = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(MAX_UPLOAD)]);
  const r = html(upload(s, big, "big.pdf"));
  assert.match(r, /larger than 10 MB/);
  assert.ok(!r.includes("Uploaded:"));
  const edge = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(MAX_UPLOAD - 9)]);
  assert.match(html(upload(s, edge, "edge.pdf")), /Uploaded: edge\.pdf/);
});

test("a rejected file does not replace the earlier accepted one", () => {
  const s = signedIn();
  const pdf = gstr2bPdf("042026");
  upload(s, pdf, "ok.pdf");
  const h = html(upload(s, Buffer.from("nope"), "bad.pdf"));
  assert.match(h, /Upload a PDF file/);
  assert.match(h, /Uploaded: ok\.pdf/);
});

test("Submit needs an uploaded file, then shows the ARN and the acknowledgement download", () => {
  const s = signedIn();
  assert.match(html(liteRoute(s, "/lite/upload", true, new URLSearchParams({ action: "submit" }))), /Upload the GSTR-2B file first/);
  assert.deepEqual(get(s, "/lite/upload/ack"), { go: "/lite/upload" });
  assert.equal((get(s, "/lite/download/ack") as { status?: number }).status, 404);
  const pdf = gstr2bPdf("042026");
  assert.deepEqual(upload(s, pdf, "a.pdf", "submit"), { go: "/lite/upload/ack" });
  const arn = arnOf(createHash("sha256").update(pdf).digest("hex"));
  const h = html(get(s, "/lite/upload/ack"));
  assert.ok(h.includes(arn));
  assert.match(h, /Download acknowledgement/);
  const a = dl(get(s, "/lite/download/ack"));
  assert.equal(a.name, `Acknowledgement_${arn}.pdf`);
  assert.equal(a.bytes.subarray(0, 5).toString(), "%PDF-");
  assert.ok(a.bytes.toString("latin1").includes(arn));
});

test("HTTP: real Content-Disposition attachment, content types, 10 MB upload reaches the page check", async () => {
  // main-green: a port the OS says is free (a random 4300-4799 port could be held by another test file of the same run: the
  // simulator then died at once, the checks ran against nothing and the cleanup's kill threw ESRCH, hiding why).
  const port = await new Promise<number>((ok, no) => {
    const srv = createServer().once("error", no).listen(0, "127.0.0.1", () => { const a = srv.address(); srv.close(() => ok(typeof a === "object" && a ? a.port : 0)); });
  });
  // The simulator uses its own tsconfig: `pnpm test` sets TSX_TSCONFIG_PATH (relative, for apps/web) for its unit stage, and in
  // this cwd that path does not exist (tsx exits 1 at once).
  const { TSX_TSCONFIG_PATH: _web, ...env } = process.env;
  const child = spawn("npx", ["tsx", "src/server.ts"], { cwd: import.meta.dirname + "/..", env: { ...env, SIM_PORT: String(port) }, stdio: "ignore", detached: true });
  let exited: number | null | undefined;
  child.once("exit", (code) => { exited = code; });
  try {
    const base = `http://localhost:${port}`;
    let up = false;
    for (let i = 0; i < 200 && !up && exited === undefined; i++) {
      try { await fetch(base + "/lite/login"); up = true; } catch { await new Promise((r) => setTimeout(r, 150)); }
    }
    assert.ok(up, `the simulator answered on port ${port} (exit code ${String(exited)})`);
    const login = await fetch(base + "/lite/login", {
      method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ username: SIM.username, password: SIM.password, captcha: SIM.captcha }),
    });
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0]!;
    const h = { cookie };
    const r = await fetch(base + "/lite/download/gstr2b?period=042026", { headers: h });
    assert.equal(r.headers.get("content-disposition"), 'attachment; filename="GSTR2B_042026.pdf"');
    assert.equal(r.headers.get("content-type"), "application/pdf");
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), gstr2bPdf("042026"));
    const c = await fetch(base + "/lite/download/summary?period=042026", { headers: h });
    assert.equal(c.headers.get("content-type"), "text/csv");
    const big = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(MAX_UPLOAD)]);
    const fd = new FormData();
    fd.set("action", "upload");
    fd.set("gstr2b", new Blob([big]), "big.pdf");
    const p = await fetch(base + "/lite/upload", { method: "POST", body: fd, headers: h });
    assert.equal(p.status, 200);
    assert.match(await p.text(), /larger than 10 MB/);
  } finally {
    // the whole group: npx and tsx start a node child. Already gone (it exited) is not an error of this test.
    if (child.pid) try { process.kill(-child.pid); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ESRCH") console.error("simulator cleanup:", (e as Error).message); }
  }
});
