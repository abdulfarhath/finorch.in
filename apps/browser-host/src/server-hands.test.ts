// D-srv gate tests: the REAL extension worker drives a real Chrome. A new mode must never bypass a gate (R1, R2, D-cc2).
import assert from "node:assert/strict";
import { test } from "node:test";
import { RUN, makeRig, skipChrome } from "./test-support/rig.ts";

const HTML = `<!doctype html><title>t</title><h1 id=h>Form</h1>
<label>Reference number <input id=r></label>
<button id=s onclick="document.getElementById('h').textContent='Submitted'">Submit</button>`;

// server-hands-passes-approve-gate-like-extension
test("server hands: a Submit click is refused until the user approves (the gate still asks)", { skip: skipChrome, timeout: 90_000 }, async () => {
  const rig = await makeRig({ enginePort: 4520, pagePort: 4521, html: HTML });
  try {
    const look = await rig.look();
    const submit = look.els.find((e) => e.role === "button" && e.label === "Submit");
    assert.ok(submit);
    // The agent asks for the click: the executor refuses a SUBMIT control (R4 / D-cc2); nothing is clicked.
    const asked = rig.engine.next((f) => f.t === "result");
    rig.engine.send({ t: "do", act: { op: "CLICK", target_id: submit.id, reason: "submit" }, epoch: look.epoch, wait_ms: 200 });
    const res = await asked;
    assert.equal(res.ok, false, JSON.stringify(res));
    assert.equal(res.failure, "gate");
    assert.equal(await rig.evalMain("document.getElementById('h').textContent"), "Form", "the page was NOT clicked");
    assert.equal(rig.sent.filter((c) => c.method === "Input.dispatchMouseEvent" && c.params.type === "mousePressed").length, 0, "no trusted click was sent");
    // The user says Yes (the app sends approve_click): exactly that element is clicked, like in the extension.
    rig.engine.send({ t: "approve_click", page_sig: look.page_sig, target: { role: "button", label: "Submit" } });
    const ok = await rig.engine.waitFor((f) => f.t === "approved");
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(await rig.evalMain("document.getElementById('h').textContent"), "Submitted");
  } finally {
    await rig.close();
  }
});

// vault-value-typed-by-code-not-ai
test("server hands: a vault value is typed by code; the AI only names it and never sees it", { skip: skipChrome, timeout: 90_000 }, async () => {
  const rig = await makeRig({ enginePort: 4522, pagePort: 4523, html: HTML });
  const SECRET = "ZX-4242-VAULT";
  try {
    const look = await rig.look();
    const box = look.els.find((e) => e.role === "textbox");
    assert.ok(box);
    // The AI's act names `session.reference`; the value rides in the `do` extra (the engine's code), once.
    const typed = rig.engine.next((f) => f.t === "result");
    rig.engine.send({ t: "do", act: { op: "TYPE", target_id: box.id, bind: "session.reference", reason: "reference" }, epoch: look.epoch, value: SECRET, wait_ms: 200 });
    const res = await typed;
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(await rig.evalMain("document.getElementById('r').value"), SECRET, "the page field holds the value");
    // It got there by code through Input.insertText ...
    assert.ok(rig.sent.some((c) => c.method === "Input.insertText" && c.params.text === SECRET), "typed through Input.insertText");
    // ... and nothing the AI can read (every frame sent to the engine: snapshots, results) carries it (R2 / R3).
    assert.ok(!JSON.stringify(rig.engine.got).includes(SECRET), "no frame to the engine holds the value");
    assert.equal(RUN.length, 36);
  } finally {
    await rig.close();
  }
});
