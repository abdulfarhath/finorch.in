/**
 * D-167 (owner, 6 Dec 2026): the word on screen is "skill", never "subagent". terms.test.ts checks terms.ts; this test
 * checks the rest of the web app and the extension: no string with a space in it (a sentence or label a person reads)
 * says "subagent" or "sub-agent". Code names (`subagent`, "subagent.import", "save_subagent") have no space and pass,
 * except in a screen attribute (aria-*, title, alt, placeholder, label), where one word is on screen too (D-rev16).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

const WEB = join(import.meta.dirname, "..");
const EXT = join(import.meta.dirname, "..", "..", "..", "extension", "src");

/** Files whose sentences are not on screen, or that another lane owns (move the words when that lane merges). */
const NOT_ON_SCREEN = new Set([
  // the router prompt to the AI (not shown to the user)
  "web:lib/orchestrator-keywords.ts",
  // the bench's scripted brain finds the "Agents and sub-agents" heading of the orchestrator prompt (test code, CORE2-0)
  "web:bench/harness/brain-policy.ts",
]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (n === "node_modules") return [];
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx?$/.test(n) && !n.endsWith(".test.ts") ? [p] : [];
  });
}

const LITERAL = /"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`|>([^<>{}\n]+)</g;
const WORD = /\bsub-?agents?\b/i;
/** D-rev16: a screen attribute is on screen even when it holds one word (`aria-label="subagent"`). Id attributes
 * (aria-labelledby, aria-controls…) hold ids, not words, and are left out. */
const SCREEN_ATTR = /(?<![\w-])(?:aria-(?:label|description|roledescription|valuetext|placeholder)|title|alt|placeholder|label)=\{?(?:"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`)/g;

/** Sentences in a source file that say "subagent" (comments left out). */
export function screenHits(source: string): string[] {
  const code = source.split("\n")
    // comments, and audit-log details (ids for the record, not words on screen)
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && !/\bauditAs\(/.test(l))
    .map((l) => l.replace(/\s\/\/.*$/, "")).join("\n");
  const out: string[] = [];
  for (const m of code.matchAll(LITERAL)) {
    // `${code}` parts are code names, not words; SQL text is not on screen
    const raw = m[1] ?? m[2] ?? m[3] ?? m[4] ?? "";
    const s = raw.replace(/\$\{[^}]*\}/g, " ").trim();
    if (/\bselect\b[\s\S]*\bfrom\b/i.test(s)) continue;
    if (/\s/.test(raw.trim()) && WORD.test(s)) out.push(s);
  }
  for (const m of code.matchAll(SCREEN_ATTR)) {
    const s = (m[1] ?? m[2] ?? m[3] ?? "").replace(/\$\{[^}]*\}/g, " ").trim();
    if (!/\s/.test(s) && WORD.test(s)) out.push(s);
  }
  return out;
}

test("the scan finds a sentence and lets code names pass", () => {
  assert.deepEqual(screenHits(`const a = "This subagent failed.";`), ["This subagent failed."]);
  assert.deepEqual(screenHits("const b = `${n} sub-agents`;"), ["sub-agents"]);
  assert.deepEqual(screenHits("const c = `${a.agent} / ${a.subagent}`; sql`select s.name as subagent from subagents s`;"), []);
  assert.deepEqual(screenHits(`<span>saved subagent</span>`), ["saved subagent"]);
  assert.deepEqual(screenHits(`audit("subagent.import"); x.kind === "subagent"; // a subagent here`), []);
  // D-rev16: one word in a screen attribute is still on screen (aria-*, title, alt, placeholder, label)
  assert.deepEqual(screenHits(`<span aria-label="subagent" />`), ["subagent"]);
  assert.deepEqual(screenHits(`<img alt='Subagents' title={"sub-agent"} />`), ["Subagents", "sub-agent"]);
  assert.deepEqual(screenHits("<input placeholder={`subagent`} /><Field label=\"subagent\" />"), ["subagent", "subagent"]);
  assert.deepEqual(screenHits(`<Avatar role="subagent" data-kind="subagent" aria-labelledby="subagent-title" />`), []);
});

test("no sentence on screen says subagent (web app and extension)", () => {
  const hits = [
    ...files(WEB).map((f) => [`web:${relative(WEB, f)}`, f] as const),
    ...files(EXT).map((f) => [`ext:${relative(EXT, f)}`, f] as const),
  ]
    .filter(([key]) => !NOT_ON_SCREEN.has(key))
    .flatMap(([key, f]) => screenHits(readFileSync(f, "utf8")).map((s) => `${key}: ${s}`));
  assert.deepEqual(hits, []);
});
