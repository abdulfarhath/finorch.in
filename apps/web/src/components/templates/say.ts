/**
 * M10 I7 (owner, 6 Dec 2026: "It should be exactly like running an agent in Claude Code … it would be talking to me"):
 * the words the chat shows in place of cards. Pure (no React, no DB), so the renderers and root `tsx --test` share it.
 * Step intents, field names and hosts only: never a value (R2/R3). A value the user just typed is masked here
 * (`maskValue`) before it is shown back, and it never leaves the browser except through the save action.
 */
import { handoffWords, isSendSite, siteName, workingLine } from "./handoff";

/** A session value name, with or without the explorer's [ ] tag: dropped from every line. */
const SESSION_TAG = /\[?\b(session|file)\.[a-z0-9_]+\]?/gi;
const LINE_MAX = 80;

const clean = (s: string) => s.replace(SESSION_TAG, " ").replace(/\s+/g, " ").replace(/[\s.…,;:!-]+$/, "").trim();
const cut = (s: string) => (s.length > LINE_MAX ? `${s.slice(0, LINE_MAX - 1).trimEnd()}…` : s);

const IRREGULAR: Record<string, string> = {
  go: "went", find: "found", send: "sent", write: "wrote", choose: "chose", read: "read", set: "set", put: "put",
  get: "got", make: "made", see: "saw", take: "took", give: "gave", leave: "left", pay: "paid", hit: "hit",
  run: "ran", begin: "began", keep: "kept",
};
/** Verbs that end in a short stressed syllable (submit, admit, …) double their last letter. */
const DOUBLE = new Set(["submit", "admit", "commit", "refer", "permit", "omit"]);
/** First words that are not a verb: the line is kept as it is. */
const NOT_VERB = new Set(["the", "a", "an", "your", "my", "this", "that", "next", "new", "chat", "page", "step"]);

function ed(w: string): string {
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (w.endsWith("ed") && w.length > 4) return w;
  if (DOUBLE.has(w)) return `${w}${w.at(-1)}ed`;
  if (w.endsWith("e")) return `${w}d`;
  if (/[^aeiou]y$/.test(w)) return `${w.slice(0, -1)}ied`;
  // One short syllable ending consonant-vowel-consonant doubles the last letter (tap, stop, log, scan).
  if (/^[^aeiou]*[aeiou][^aeiouwxy]$/.test(w)) return `${w}${w.at(-1)}ed`;
  return `${w}ed`;
}

/** "open web.whatsapp.com" -> "opened web.whatsapp.com". A line that does not start with a verb stays as it is. */
export function pastLine(intent: string): string {
  const text = clean(intent);
  if (!text) return "a step";
  const [first = "", ...rest] = text.split(" ");
  const w = first.toLowerCase();
  if (NOT_VERB.has(w) || !/^[a-z]+$/.test(w)) return cut(text);
  return cut([ed(w), ...rest].join(" "));
}

/** ok = ✓, fail = ×, work = spinner, none = a plain dot. */
export type StepMark = "ok" | "fail" | "work" | "none";
export type StepLine = { key: string; text: string; mark: StepMark };

type StepFacts = {
  status: string;
  now?: string | null;
  steps: readonly { no: number; title: string; status: string }[];
};

const END_LINE: Record<string, StepLine> = {
  stopped: { key: "end", text: "stopped", mark: "fail" },
  failed: { key: "end", text: "could not finish", mark: "fail" },
  done: { key: "end", text: "finished", mark: "ok" },
  paused: { key: "end", text: "paused", mark: "none" },
};

/**
 * I7: a run's steps as small lines, like tool calls in Claude Code. Done steps in the past tense with ✓, a failed one
 * with ×, the one it works on now with a spinner ("typing in search…"). Steps still to do are not shown. An ended or
 * paused run says so on a last line; a run that waits for the user adds nothing (the card after it says what to do).
 */
export function stepLines(f: StepFacts): StepLine[] {
  const live = f.status === "running";
  const lastOpen = live ? [...f.steps].reverse().find((s) => s.status === "running") : undefined;
  const out: StepLine[] = [];
  for (const s of f.steps) {
    const key = `s${s.no}`;
    if (s.status === "done") out.push({ key, text: pastLine(s.title), mark: "ok" });
    else if (s.status === "failed") out.push({ key, text: cut(clean(s.title) || "a step"), mark: "fail" });
    else if (s === lastOpen) out.push({ key, text: workingLine(f.now || s.title), mark: "work" });
    else if (s.status === "running" || s.status === "waiting") out.push({ key, text: cut(clean(s.title) || "a step"), mark: "none" });
  }
  if (live && !lastOpen) out.push({ key: "now", text: f.now ? workingLine(f.now) : "starting…", mark: "work" });
  if (f.status === "queued") out.push({ key: "now", text: "waiting to start…", mark: "work" });
  const end = END_LINE[f.status];
  if (end) out.push(end);
  return out;
}

/** I7: only the last `keep` lines unless open; "+1 more" is never shown (that one line is shown instead). */
export function collapseLines<L>(lines: readonly L[], open: boolean, keep = 3): { shown: readonly L[]; hidden: number } {
  if (open || lines.length <= keep + 1) return { shown: lines, hidden: 0 };
  return { shown: lines.slice(-keep), hidden: lines.length - keep };
}

/** I4: a value shown back to the user: its start and end only ("ABCDE1234F" -> "ABC••••4F"). Short values: dots. */
export function maskValue(v: string): string {
  const s = v.trim();
  if (s.length <= 4) return "••••";
  if (s.length <= 7) return `${s[0]}••••${s.at(-1)}`;
  return `${s.slice(0, 3)}••••${s.slice(-2)}`;
}

type ReviewValue = { valueMasked: string | null; check: { ok: boolean } };

/** A field label without its note in brackets ("Message to send (from your order)" -> "Message to send"). */
const shortLabel = (l: string) => cut(l.replace(/\s*\([^)]*\)\s*$/, "").trim() || l);

/**
 * I7: the field review as one sentence and ONE button with the existing hand-off word ("I pressed Send" on a
 * message site, else "I submitted"; handoff.ts). `ok` = every field has a value that passed its check.
 */
export function reviewWords(
  fields: readonly { key: string; label: string }[],
  values: Readonly<Record<string, ReviewValue>> | undefined,
  site: string | null | undefined,
): { line: string; button: string; ok: boolean } {
  const button = handoffWords("SUBMIT", site).button;
  const press = button === "I pressed Send" ? "Send" : "Submit";
  const where = site ? (/^the /.test(siteName(site)) ? `on ${siteName(site)}` : `in ${siteName(site)}`) : "in the tab";
  if (!values) return { line: `I filled the fields. Check them ${where}, then press ${press}.`, button, ok: false };
  const good = (k: string) => !!values[k]?.valueMasked && !!values[k]?.check.ok;
  const ok = fields.every((f) => good(f.key));
  const named = fields.slice(0, 3).map((f) => `${shortLabel(f.label)} ${good(f.key) ? "✓" : "×"}`).join(", ");
  const more = fields.length > 3 ? ` and ${fields.length - 3} more` : "";
  const next = ok ? `Check it ${where}, then press ${press}.` : "Fix it under “show what I typed” first.";
  return { line: `I typed: ${named}${more}. ${next}`, button, ok };
}

/**
 * I4: the name part of an asked value's label: its first sentence, no note in brackets
 * ("Message to send. The AI needs this to go on. Saved in this session only." -> "Message to send").
 */
export function fieldName(label: string): string {
  const first = label.split(/\.\s+/)[0] ?? label;
  return shortLabel(first.replace(/\.$/, "").trim() || label);
}

/** J10: a control's role as a plain word after its label ("Search box", "Send button"); a list row has none. */
const ROLE_WORD: Record<string, string> = {
  textbox: "box", combobox: "list", checkbox: "tick box", radio: "option", file: "file box", button: "button", tab: "tab",
  link: "link",
};

/**
 * M12 J10 (owner: "you see what it sees"): one grey line under a live run's steps: "on <page> · <control>". The page
 * is its first heading, else the site's name; the control is its label and role. Value-blind facts only (seen.ts);
 * a session tag is dropped. null when there is nothing to say.
 */
export function seenLine(
  seen: { page?: string | null; target?: { role: string; label: string } | null } | null | undefined,
  site: string | null | undefined,
): string | null {
  if (!seen) return null;
  const page = clean(seen.page ?? "") || siteName(site);
  const label = clean(seen.target?.label ?? "");
  const word = ROLE_WORD[seen.target?.role ?? ""];
  const control = !label ? "" : word && !label.toLowerCase().endsWith(word) ? `${label} ${word}` : label;
  return cut(control ? `on ${page} · ${control}` : `on ${page}`);
}

/** J11: a gate step in the user's past tense ("you signed in"; Send on a message site: "you sent it"). */
function gateDone(kind: string | undefined, site: string | null | undefined): string {
  switch (kind) {
    case "LOGIN": return "you signed in";
    case "CAPTCHA": return "you typed the captcha";
    case "OTP": case "AADHAAR": case "AADHAAR_OTP": return "you typed the OTP";
    case "PAYMENT": return "you paid";
    case "SUBMIT": return isSendSite(site) ? "you sent it" : "you submitted it";
    case "DSC": return "you signed with your DSC";
    case "EVC": return "you verified with EVC";
    default: return "you did a step";
  }
}

/** A host in a step's words ("open web.whatsapp.com") said by the site's name ("WhatsApp"). */
const HOST = /\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi;
const named = (s: string) => s.replace(HOST, (h) => siteName(h));

/** "41,200" (Indian grouping for big numbers). */
const count = (n: number) => Math.round(n).toLocaleString("en-IN");

export type DoneStep = { text: string; by: "ai" | "you" | "gate"; gate?: string };

/**
 * M12 J11 (owner: "our ONLY innovation: at the end we have a saved script that does the same run next time with far
 * fewer tokens"): the end of a run in words. A learning run that finished: "Done: <what it did>." from its saved
 * steps (code-built, value names dropped), then "Saved as <name>. Next time it runs from the script: about N tokens
 * instead of M." (before [Save]: "Save it, and next time …"). A replay: "Done with the saved script in N tokens."
 * Anything else (stopped, failed, an old card with no steps): the card's own summary.
 */
export function resultWords(p: {
  summary: string; status: string; mode?: string; did?: readonly DoneStep[]; site?: string | null;
  tokens: number; replayTokens?: number | null; savedAs?: string | null;
}): { line: string; next: string | null } {
  if (p.status === "done" && p.mode === "replay") return { line: `Done with the saved script in ${count(p.tokens)} tokens.`, next: null };
  if (p.status !== "done" || p.mode !== "training" || !p.did?.length) return { line: p.summary, next: null };
  const parts = p.did.map((s) => (s.by === "gate" ? gateDone(s.gate, p.site) : `${s.by === "you" ? "you " : ""}${pastLine(named(s.text))}`));
  const shown = parts.length > 5 ? [...parts.slice(0, 3), `${parts.length - 4} more steps`, parts.at(-1)!] : parts;
  const line = `Done: ${shown.join(", ")}.`;
  if (p.replayTokens === null || p.replayTokens === undefined) return { line, next: null };
  const cost = p.replayTokens < 10 ? `almost no tokens instead of ${count(p.tokens)}` : `about ${count(p.replayTokens)} tokens instead of ${count(p.tokens)}`;
  const next = p.savedAs ? `Saved as ${p.savedAs}. Next time it runs from the script: ${cost}.` : `Save it, and next time it runs from the script: ${cost}.`;
  return { line, next };
}
