/**
 * U11 (D-170): the mic button's states (render test; no screenshots possible before the speech package is
 * installed), the feature check, and that voice text uses the order box's own send (same PII check as typing).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VOICE_TERMS as V } from "@orchesh/shared";
import type { MicState } from "../../lib/voice/mic-state";
import { MicButton } from "./MicButton";

const html = (state: MicState, enabled = true) => renderToStaticMarkup(createElement(MicButton, { enabled, state, onPress: () => {} }));

test("feature off: nothing renders", () => {
  assert.equal(html({ kind: "idle" }, false), "");
  assert.equal(html({ kind: "listening" }, false), "");
});

test("D-rev17: one constant name in every state; the state shows through aria-pressed and aria-busy only", () => {
  const states: MicState[] = [{ kind: "idle" }, { kind: "loading", pct: 3, first: true }, { kind: "listening" }, { kind: "finishing" }, { kind: "error", error: "model" }];
  for (const s of states) {
    const h = html(s);
    assert.equal(h.match(/aria-label="([^"]*)"/)?.[1], V.label, s.kind);
  }
  assert.equal(V.label, "voice input");
});

test("idle: a mic button, not pressed", () => {
  const h = html({ kind: "idle" });
  assert.match(h, /^<button type="button" class="order-round order-mic"/);
  assert.match(h, /aria-pressed="false"/);
  assert.match(h, /aria-busy="false"/);
  assert.match(h, /lucide-mic/);
  assert.doesNotMatch(h, /order-mic__dot/);
});

test("loading: busy spinner; the button stops (cancels) it", () => {
  const h = html({ kind: "loading", pct: 42, first: true });
  assert.match(h, /aria-busy="true"/);
  assert.match(h, /aria-pressed="false"/);
  assert.match(h, /order-mic__spin/);
  assert.doesNotMatch(h, /disabled/);
});

test("listening: pressed, pulsing dot", () => {
  const h = html({ kind: "listening" });
  assert.match(h, /aria-pressed="true"/);
  assert.match(h, /class="order-mic__dot" aria-hidden="true"/);
});

test("finishing: busy and disabled for the last words", () => {
  const h = html({ kind: "finishing" });
  assert.match(h, /aria-busy="true"/);
  assert.match(h, /disabled=""/);
});

test("error: not pressed, so a press tries again", () => {
  const h = html({ kind: "error", error: "blocked" });
  assert.match(h, /aria-pressed="false"/);
  assert.match(h, /data-state="error"/);
  assert.doesNotMatch(h, /disabled/);
});

const src = (f: string) => readFileSync(resolve(import.meta.dirname, f), "utf8");

test("OrderBox: the mic sits left of send; voice text is the box's own text (same send, same PII check)", () => {
  const box = src("OrderBox.tsx");
  const mic = box.indexOf("<MicButton");
  const send = box.indexOf('className="order-round order-send"');
  assert.ok(mic > 0 && send > mic, "mic before send");
  assert.ok(box.indexOf("<textarea") < mic, "mic after the text box");
  assert.match(box, /enabled=\{voice\.enabled\}/);
  assert.match(box, /voice\.edited\(/, "user edits while listening are tracked");
  assert.match(box, /voice\.cancel\(\)/, "sending stops listening");
  // D-rev17: Enter while listening first writes the last words, then sends (the last ~2 s are not lost).
  const sub = box.slice(box.indexOf("function submit"), box.indexOf("const agentName"));
  assert.ok(sub.indexOf("voice.finishThenSend()") > 0 && sub.indexOf("voice.finishThenSend()") < sub.indexOf("voice.cancel()"));
  assert.match(box, /voice\.line/, "the voice status uses the box's aria-live line");
  // One send path: giveOrder with the box text. The voice hook never sends or calls a server action itself.
  const hook = src("use-voice.ts");
  assert.doesNotMatch(hook, /from "@\/app\/|giveOrder\(|fetch\(/);
});

test("the voice engine loads only on press (dynamic import), never at page load", () => {
  const hook = src("use-voice.ts");
  assert.doesNotMatch(hook, /^import .*whisper-engine/m);
  assert.doesNotMatch(hook, /^import .*lib\/voice\/mic"/m);
  assert.match(hook, /await import\("@\/lib\/voice\/whisper-engine"\)/);
});
