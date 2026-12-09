// Feature #8 on a REAL Chrome with the REAL built extension worker: a download the page triggers is caught by the shim, uploaded by
// the worker's own code (D-158 route), and left nowhere on the server disk; an UPLOAD act sets a file on <input type=file> by code
// (the content script's DataTransfer works in the server Chrome: no CDP fallback needed). Skipped like the other smoke tests when
// Chrome is missing (SMOKE=0).
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { test } from "node:test";
import { downloadDirFor } from "./downloads.ts";
import { RUN, makeRig, skipChrome } from "./test-support/rig.ts";

const PDF = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.from("GSTR-2B demo ".repeat(200)), Buffer.from("\n%%EOF\n")]);
const HTML = `<!doctype html><title>t</title><h1>Returns</h1>
<a id=dl href="/gstr2b.pdf">Get GSTR-2B</a>
<form method=post action="/post.pdf"><button id=pb type=submit>Download return copy</button></form>
<label>Attach file <input id=f type=file></label>`;
function handler(q: IncomingMessage, r: ServerResponse) {
  if (q.url === "/gstr2b.pdf" || q.url === "/post.pdf") {
    r.writeHead(200, { "content-type": "application/pdf", "content-disposition": `attachment; filename="${q.url === "/post.pdf" ? "challan_copy.pdf" : "GSTR2B_Dec.pdf"}"`, "content-length": PDF.length });
    return void r.end(PDF);
  }
  r.writeHead(200, { "content-type": "text/html" });
  r.end(HTML);
}

// download-captured-and-linked-to-run (server browser)
test("server browser: a download is caught, uploaded to the run's evidence route by the worker, and no file stays on disk", { skip: skipChrome, timeout: 90_000 }, async () => {
  const rig = await makeRig({ enginePort: 4540, pagePort: 4541, html: HTML, handler });
  try {
    const look = await rig.look();
    const link = look.els.find((e) => e.role === "link");
    assert.ok(link, JSON.stringify(look.els));
    rig.engine.send({ t: "do", act: { op: "CLICK", target_id: link.id, reason: "download" }, epoch: look.epoch, wait_ms: 300 });
    await rig.engine.waitFor((f) => f.t === "result");
    for (let i = 0; i < 100 && rig.engine.uploads.length === 0; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(rig.engine.uploads.length, 1, `uploaded once; missing=${JSON.stringify(rig.engine.missing)}`);
    const up = rig.engine.uploads[0]!;
    assert.equal(up.body.equals(PDF), true, "the exact bytes");
    assert.equal(up.headers["x-download-type"], "pdf");
    assert.equal(decodeURIComponent(String(up.headers["x-file-name"])), "GSTR2B_Dec.pdf");
    assert.equal(up.headers["content-type"], "application/pdf");
    const dir = downloadDirFor(rig.host.cfg.profileRoot, "user-1");
    assert.ok(existsSync(dir));
    assert.deepEqual(readdirSync(dir), [], "no file stays on the server disk");
    // The setting call to Chrome: our own per-user directory, allowAndName.
    const set = rig.sent.find((c) => c.method === "Browser.setDownloadBehavior");
    assert.equal(set?.params.behavior, "allowAndName");
    assert.equal(set?.params.downloadPath, dir);
  } finally {
    await rig.close();
  }
});

test("server browser: a POST download (a form reply) is kept too: the worker gets the bytes, not a second GET", { skip: skipChrome, timeout: 90_000 }, async () => {
  const rig = await makeRig({ enginePort: 4542, pagePort: 4543, html: HTML, handler });
  try {
    const look = await rig.look();
    const btn = look.els.find((e) => e.role === "button" && /return copy/.test(e.label ?? ""));
    assert.ok(btn, JSON.stringify(look.els));
    rig.engine.send({ t: "do", act: { op: "CLICK", target_id: btn.id, reason: "download" }, epoch: look.epoch, wait_ms: 300 });
    for (let i = 0; i < 100 && rig.engine.uploads.length === 0 && rig.engine.missing.length === 0; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(rig.engine.uploads.length, 1, `missing=${JSON.stringify(rig.engine.missing)}`);
    assert.equal(rig.engine.uploads[0]!.body.equals(PDF), true);
    assert.deepEqual(readdirSync(downloadDirFor(rig.host.cfg.profileRoot, "user-1")), []);
  } finally {
    await rig.close();
  }
});

// upload-sets-file-by-code (server browser)
test("server browser: an UPLOAD act sets the file on <input type=file> by code (DataTransfer in the content script); the AI only names the slot", { skip: skipChrome, timeout: 90_000 }, async () => {
  const rig = await makeRig({ enginePort: 4544, pagePort: 4545, html: HTML, handler, files: { "file.gstr2b": { mime: "application/pdf", body: PDF } } });
  try {
    const look = await rig.look();
    const input = look.els.find((e) => /Attach file/.test(e.label ?? ""));
    assert.ok(input, JSON.stringify(look.els));
    const res = rig.engine.next((f) => f.t === "result");
    rig.engine.send({ t: "do", act: { op: "UPLOAD", target_id: input.id, file: "file.gstr2b", reason: "attach the return" }, epoch: look.epoch, wait_ms: 200 });
    const r = await res;
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(await rig.evalMain("document.getElementById('f').files.length"), 1);
    assert.equal(await rig.evalMain("document.getElementById('f').files[0].size"), PDF.length);
    assert.equal(await rig.evalMain("document.getElementById('f').files[0].type"), "application/pdf");
    // ai-never-sees-file-bytes: nothing the worker sent back to the engine carries the file's bytes or a base64 of them.
    const b64 = PDF.toString("base64").slice(0, 40);
    assert.equal(JSON.stringify(rig.engine.got).includes(b64), false, "no frame to the engine holds the file");
    assert.equal(JSON.stringify(rig.engine.got).includes("GSTR-2B demo"), false);
  } finally {
    await rig.close();
  }
});

test("server browser: an UPLOAD of a slot the engine does not have fails as file_unavailable and sets nothing", { skip: skipChrome, timeout: 90_000 }, async () => {
  const rig = await makeRig({ enginePort: 4546, pagePort: 4547, html: HTML, handler });
  try {
    const look = await rig.look();
    const input = look.els.find((e) => /Attach file/.test(e.label ?? ""));
    assert.ok(input);
    const res = rig.engine.next((f) => f.t === "result");
    rig.engine.send({ t: "do", act: { op: "UPLOAD", target_id: input.id, file: "file.someone_elses", reason: "attach" }, epoch: look.epoch, wait_ms: 200 });
    const r = await res;
    assert.equal(r.ok, false);
    assert.equal(r.failure, "file_unavailable");
    assert.equal(await rig.evalMain("document.getElementById('f').files.length"), 0);
  } finally {
    await rig.close();
  }
});
void RUN;
