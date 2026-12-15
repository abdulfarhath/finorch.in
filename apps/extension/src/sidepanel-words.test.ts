/**
 * loop 10.2 (SPEC-2 §2, §4.2): no banned word in any string the side panel shows.
 * Scans every string and template literal of the panel scripts (comments are not strings) and every text node and
 * user-facing attribute of sidepanel.html. Protocol message types are code, not words: the panel keeps them.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const BANNED = ["commander", "officer", "officers", "soldier", "soldiers", "skill", "skills", "session", "sessions",
  "gate", "gates", "sign", "signed", "draft", "drafts", "version", "versions", "mission", "missions",
  // the old product name (F-23: the product is FINORCH); checked in lower case, so every letter case fails
  "orchesh"];

/**
 * Plain meanings of "sign" kept by R4 (the user's own portal steps), as in terms.test.ts. "signed in" (F7): the
 * app's hand-off button "I signed in" (handoff-words.ts), the plain account meaning, not "save and sign".
 */
const ALLOWED = [/\bsign (in|out|up)\b/g, /\bsigned in\b/g, /\bsign with your dsc\b/g, /\be-sign\b/g];

function bannedIn(s: string): string[] {
  let t = s.toLowerCase();
  for (const re of ALLOWED) t = t.replace(re, " ");
  return BANNED.filter((w) => new RegExp(`\\b${w}\\b`).test(t));
}

const at = (f: string) => new URL(f, import.meta.url);

function scriptStrings(file: string): string[] {
  const src = ts.createSourceFile(file, readFileSync(at(file), "utf8"), ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const walk = (n: ts.Node): void => {
    // import paths are module names, not words
    if (ts.isImportDeclaration(n)) return;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
      out.push(n.text);
    }
    n.forEachChild(walk);
  };
  walk(src);
  return out;
}

function htmlStrings(file: string): string[] {
  const html = readFileSync(at(file), "utf8").replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style)[\s\S]*?<\/\1>/g, " ");
  const text = html.replace(/<[^>]*>/g, "\n").split("\n").map((s) => s.trim()).filter(Boolean);
  const attrs = [...html.matchAll(/\s(?:alt|title|aria-label|placeholder)="([^"]*)"/g)].map((m) => m[1]!);
  return [...text, ...attrs];
}

test("no banned word in the side panel's strings", () => {
  const found = [
    ...["./sidepanel.ts", "./handoff-words.ts", "./panel-view.ts", "./bar-ui.ts", "./progress.ts", "./control.ts", "../../../packages/shared/src/run-progress.ts"].flatMap((f) => scriptStrings(f).map((s) => [f, s] as const)),
    ...htmlStrings("../static/sidepanel.html").map((s) => ["sidepanel.html", s] as const),
  ];
  assert.ok(found.length > 150, "the scan reaches the strings");
  const hits = found.flatMap(([f, s]) => bannedIn(s).map((w) => `${f}: "${w}" in "${s}"`));
  assert.deepEqual(hits, []);
});

test("the scan catches a banned word and lets the portal's own steps pass", () => {
  assert.deepEqual(bannedIn("add it to the session"), ["session"]);
  assert.deepEqual(bannedIn("avatars/soldier-gst-idle.svg"), ["soldier"]);
  assert.deepEqual(bannedIn("Do the Aadhaar OTP or e-Sign on the page."), []);
  assert.deepEqual(bannedIn("Sign with your DSC on this page"), []);
  assert.deepEqual(bannedIn("I signed in"), []);
  assert.deepEqual(bannedIn("v2, signed"), ["signed"]);
});
