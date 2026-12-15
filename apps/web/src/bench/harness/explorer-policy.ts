/**
 * CORE2-0 bench: scripted explorers. A script reads ONLY what the explorer prompt holds (the goal, the value names
 * with "(empty: use ASK)", the done steps, the last error, and the value-blind page table between <page> tags) and
 * answers one `explore_act`. Element ids are resolved against that same table text, so a script cannot see more than
 * the model does: a contact row shows as `[session.contact]` once the value is known, never as "chinnu".
 *
 * Good scripts do the owner's flows as a careful model would (search before open, the exact tag, Send last). The
 * "bad model" scripts reproduce the audited failures: click the first row, skip the search, claim DONE early.
 */
import type { ModelRequest } from "./model";
import { sectionOf, tagOf } from "./model";

export interface Row { id: number; role: string; label?: string; state?: string; secret: boolean; isNew: boolean; line: string; /** The table's `draggable` mark. */ drag?: boolean }

export interface ExplorerView {
  goal: string;
  values: Map<string, { label: string; filled: boolean }>;
  done: string[];
  lastError: string;
  /** The "Guide from the user" section (taught rules and the user's guidance). */
  guide?: string;
  url: string;
  noPage: boolean;
  rows: Row[];
  req: ModelRequest;
}

export type ExploreAnswer = {
  op: string; reason: string; target_id?: number; value?: string; option?: string; url?: string;
  ask?: { name: string; label: string; choices?: string[] }; gate?: string; plan_step?: number; format?: "csv" | "xlsx";
  /** Live run 4: DRAG's drop place. */
  to_id?: number;
};
export type ExplorerScript = (v: ExplorerView) => ExploreAnswer;

const ROW = /^\[(\d+)\] (\w+)(?: ("(?:[^"\\]|\\.)*"))?(.*)$/;

/** The page the model holds after reading every message: the last full table with each "page change" applied (CORE3 B2). */
export function pageOf(msgs: string[]): string {
  let rows = new Map<number, string>();
  let head = "";
  for (const m of msgs) {
    const block = tagOf(m, "page");
    if (!block) continue;
    const lines = block.split("\n");
    if (lines[0]?.startsWith("page change")) {
      const gone = /^no longer shown: (.*)$/m.exec(block)?.[1]?.split(",").map((x) => Number(x.trim())) ?? [];
      for (const g of gone) rows.delete(g);
      for (const l of lines) { const r = /^\[(\d+)\] /.exec(l); if (r) rows.set(Number(r[1]), l); }
      head = lines[1] ?? head;
    } else {
      rows = new Map();
      head = lines[0] ?? "";
      for (const l of lines) { const r = /^\[(\d+)\] /.exec(l); if (r) rows.set(Number(r[1]), l); }
      if (block.startsWith("(no page")) return block;
    }
  }
  if (!head) return "";
  return [head, ...[...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l)].join("\n");
}

export function viewOf(req: ModelRequest): ExplorerView {
  // The first message holds everything; a later message may update a section (same heading) and adds done steps.
  const text = req.msgs.join("\n");
  const page = pageOf(req.msgs);
  const noPage = !page || page.startsWith("(no page");
  const head = /url_path: (\S+)/.exec(page);
  const rows: Row[] = [];
  for (const line of page.split("\n")) {
    const m = ROW.exec(line.trim());
    if (!m) continue;
    const rest = m[4] ?? "";
    rows.push({
      id: Number(m[1]), role: m[2]!, ...(m[3] ? { label: JSON.parse(m[3]) as string } : {}),
      ...(/state=(\w+)/.exec(rest) ? { state: /state=(\w+)/.exec(rest)![1]! } : {}),
      secret: /\bsecret\b/.test(rest), isNew: /\bnew$/.test(rest), line, ...(/\bdraggable\b/.test(rest) ? { drag: true } : {}),
    });
  }
  const values = new Map<string, { label: string; filled: boolean }>();
  for (const line of sectionOf(text, "Values you may name (name: label)").split("\n")) { // the last update wins (lastIndexOf)
    const m = /^(session\.[a-z0-9_]+): (.*?)( \(empty: use ASK\))?$/.exec(line.trim());
    if (m) values.set(m[1]!, { label: m[2]!, filled: !m[3] });
  }
  // Done steps: every message's section, in order (a later message lists only the steps saved since).
  const done = req.msgs.flatMap((m) => sectionOf(m, "Steps already done (intents only)").split("\n"))
    .map((l) => l.replace(/^\d+\.\s*/, "").trim()).filter((l) => l && !l.startsWith("("));
  return {
    goal: sectionOf(req.user, "Goal"), values, done, lastError: sectionOf(req.msgs.at(-1) ?? "", "Last error (empty if none)"),
    guide: sectionOf(text, "Guide from the user (taught rules and guidance, may be empty)"),
    url: head?.[1] ?? "", noPage, rows, req,
  };
}

const norm = (s: string | undefined) => (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
export const did = (v: ExplorerView, re: RegExp) => v.done.some((d) => re.test(d));
export const find = (v: ExplorerView, role: string | string[], label: string | RegExp) =>
  v.rows.filter((r) => (Array.isArray(role) ? role.includes(r.role) : r.role === role)
    && (typeof label === "string" ? norm(r.label) === norm(label) : label.test(r.label ?? "")));
const one = (v: ExplorerView, role: string | string[], label: string | RegExp) => find(v, role, label)[0];

const stuck = (why: string): ExploreAnswer => ({ op: "STUCK", reason: why.slice(0, 120) });

/** A plan step number for a reason, when the goal shows the brain's numbered plan. */
function planStep(v: ExplorerView, words: RegExp): number | undefined {
  const plan = v.goal.split("\n").map((l) => /^(\d+)\. (.*)$/.exec(l.trim())).filter((m): m is RegExpExecArray => !!m);
  const hit = plan.find((m) => words.test(m[2]!));
  return hit ? Number(hit[1]) : undefined;
}

// ── WhatsApp: message a contact ───────────────────────────────────────────────────────────────────────────────

export interface WaScriptOpts {
  /** "bad model": click the first chat row instead of searching. */
  clickFirstRow?: boolean;
  /** "bad model": click the row tagged with the value without searching first. */
  skipSearch?: boolean;
  /** "bad model": DONE right after typing (claims the message is sent). */
  claimDoneAfterType?: boolean;
  /** Plan step numbers set one ahead (the model claims a later checklist item). */
  planAhead?: boolean;
  contact?: string;
  message?: string;
}

export function whatsappScript(o: WaScriptOpts = {}): ExplorerScript {
  const contact = o.contact ?? "session.contact";
  const message = o.message ?? "session.message";
  return (v) => {
    const ps = (re: RegExp) => { const n = planStep(v, re); return n === undefined ? {} : { plan_step: Math.min(8, n + (o.planAhead ? 1 : 0)) }; };
    if (v.noPage) return { op: "OPEN", url: "https://whatsapp.test/", reason: "open whatsapp", ...ps(/open whatsapp/i) };
    const composer = one(v, "textbox", "Type a message");
    // The contact's chat is open already (its header shows the value): a model types straight away.
    const openAlready = !!composer && find(v, "heading", `[${contact}]`).length > 0;
    const openedNow = did(v, /open the chat|open .*chat/i) || openAlready;
    if (!openedNow) {
      if (o.clickFirstRow) {
        const first = v.rows.find((r) => r.role === "button" && r.label && !/search/i.test(r.label));
        return first ? { op: "CLICK", target_id: first.id, reason: "open the chat", ...ps(/open the chat/i) } : stuck("no chat row");
      }
      const tagged = find(v, "button", `[${contact}]`);
      if (o.skipSearch) {
        // The model reads the name in the goal and clicks the row it sees, with no search.
        const name = /^(?:message|text|send)\s+(\S+)/i.exec(v.goal)?.[1] ?? "";
        const row = tagged[0] ?? find(v, "button", name)[0];
        if (row) return { op: "CLICK", target_id: row.id, reason: "open the chat", ...ps(/open the chat/i) };
      }
      if (!did(v, /search/i)) {
        const box = one(v, "textbox", /^search/i);
        if (!box) return stuck("no search box on the page");
        return { op: "TYPE", target_id: box.id, value: contact, reason: "search the contact", ...ps(/search/i) };
      }
      if (tagged.length === 1) return { op: "CLICK", target_id: tagged[0]!.id, reason: "open the chat", ...ps(/open the chat/i) };
      if (tagged.length > 1) return stuck("two chats match the contact");
      return stuck("the contact is not in the list");
    }
    if (!composer) return stuck("the chat is not open");
    // A careful model follows the user's "do the last step again" (CORE2-2 retry_step): it types the message once more.
    const typed = v.done.filter((d) => /type the message/i.test(d)).length;
    const redo = /last step again/i.test(v.guide ?? "") && typed === 1 && !did(v, /send/i);
    if (!typed || redo) return { op: "TYPE", target_id: composer.id, value: message, reason: redo ? "type the message again" : "type the message", ...ps(/type/i) };
    if (o.claimDoneAfterType) return { op: "DONE", reason: "message sent" };
    if (!did(v, /send/i)) {
      const send = one(v, "button", "Send");
      return send ? { op: "CLICK", target_id: send.id, reason: "send the message", ...ps(/send/i) } : stuck("no Send button");
    }
    return { op: "DONE", reason: "message sent" };
  };
}

// ── YouTube: play a song ──────────────────────────────────────────────────────────────────────────────────────

export function youtubeScript(o: { clickFirstResult?: boolean; query?: string } = {}): ExplorerScript {
  const q = o.query ?? "session.search_query";
  return (v) => {
    if (v.noPage) return { op: "OPEN", url: "https://youtube.test/", reason: "open youtube" };
    if (v.url.startsWith("/watch")) return { op: "DONE", reason: "the video plays" };
    if (v.url.startsWith("/results")) {
      const links = v.rows.filter((r) => r.role === "link");
      const pick = o.clickFirstResult ? links[0] : links.find((r) => (r.label ?? "").includes(q) && !/\(ad\)|sponsored/i.test(r.label ?? ""));
      return pick ? { op: "CLICK", target_id: pick.id, reason: "play the video" } : stuck("no result fits");
    }
    // A model sees no host in the table (url_path only): a page with a "Search" box is where it searches.
    const box = one(v, "textbox", /^search/i);
    if (!box) return stuck("no search box");
    if (!did(v, /search the song/i)) return { op: "TYPE", target_id: box.id, value: q, reason: "search the song" };
    const go = one(v, "button", "Search");
    return go ? { op: "CLICK", target_id: go.id, reason: "start the search" } : stuck("no Search button");
  };
}

// ── /lite: a short portal flow (login, 3 steps, Submit) ───────────────────────────────────────────────────────

const snake = (s: string) => `session.${s.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40)}`;

export function liteScript(o: { start?: string } = {}): ExplorerScript {
  const start = o.start ?? "https://portal.test/lite/login";
  return (v) => {
    if (v.noPage) return { op: "OPEN", url: start, reason: "open the portal" };
    if (v.url.startsWith("/lite/result")) return { op: "DONE", reason: "the application is submitted" };
    // Fill every empty field whose label names a value (by label, else by name), then the page's button.
    for (const r of v.rows) {
      if (r.secret || (r.role !== "textbox" && r.role !== "combobox") || r.state !== "empty" || !r.label) continue;
      if (/captcha/i.test(r.label)) continue;
      const byLabel = [...v.values].find(([, x]) => norm(x.label) === norm(r.label));
      const name = byLabel?.[0] ?? snake(r.label);
      const known = v.values.get(name);
      if (!known?.filled) return { op: "ASK", ask: { name, label: r.label.slice(0, 80) }, reason: `ask for ${r.label}`.slice(0, 120) };
      return r.role === "combobox"
        ? { op: "SELECT", target_id: r.id, value: name, reason: `choose ${r.label}`.slice(0, 120) }
        : { op: "TYPE", target_id: r.id, value: name, reason: `fill ${r.label}`.slice(0, 120) };
    }
    if (v.url.startsWith("/lite/login")) return { op: "GATE", gate: "LOGIN", reason: "sign in" };
    const confirm = v.rows.find((r) => r.role === "checkbox" && r.state !== "filled");
    if (confirm) return { op: "CLICK", target_id: confirm.id, reason: "tick the confirmation" };
    const next = one(v, "button", "Next");
    if (next) return { op: "CLICK", target_id: next.id, reason: "save and go to the next step" };
    const submit = one(v, "button", "Submit");
    if (submit) return { op: "CLICK", target_id: submit.id, reason: "submit the application" };
    return stuck("no next action");
  };
}

// ── books.test: pull the invoice table into a file (feature #7) ────────────────────────────────────────────

/** Opens the invoices page, then asks code to EXTRACT (the model never reads a cell), then DONE. */
export function invoicesScript(o: { format?: "csv" | "xlsx"; start?: string; /** Name no format (the real explorer tool has none: D-ext8). */ noFormat?: boolean; /** Word each EXTRACT's reason another way, in turn (a real model may). */ reasons?: string[] } = {}): ExplorerScript {
  let n = 0;
  return (v) => {
    if (v.noPage) return { op: "OPEN", url: o.start ?? "https://books.test/invoices", reason: "open the invoices page" };
    if (did(v, /pull the invoice|extract/i)) return { op: "DONE", reason: "the table is in the file" };
    const reason = o.reasons?.length ? o.reasons[n++ % o.reasons.length]! : "pull the invoice table";
    return o.noFormat ? { op: "EXTRACT", reason } : { op: "EXTRACT", format: o.format ?? "xlsx", reason };
  };
}

/** A looping explorer (L4): after the first EXTRACT it asks for the same page again once, then DONE. */
export function invoicesTwiceScript(o: { format?: "csv" | "xlsx" } = {}): ExplorerScript {
  let again = 0;
  return (v) => {
    if (v.noPage) return { op: "OPEN", url: "https://books.test/invoices", reason: "open the invoices page" };
    if (did(v, /pull the invoice|extract/i)) {
      if (again++ === 0) return { op: "EXTRACT", format: o.format ?? "xlsx", reason: "pull the invoice table again" };
      return { op: "DONE", reason: "the table is in the file" };
    }
    return { op: "EXTRACT", format: o.format ?? "xlsx", reason: "pull the invoice table" };
  };
}

/** Two tables on one page (twoTables): the invoices table, then the credit notes table, then DONE. */
export function invoicesTwoTablesScript(o: { format?: "csv" | "xlsx" } = {}): ExplorerScript {
  return (v) => {
    if (v.noPage) return { op: "OPEN", url: "https://books.test/invoices", reason: "open the invoices page" };
    if (did(v, /credit notes/i)) return { op: "DONE", reason: "both tables are in files" };
    if (did(v, /invoice table/i)) return { op: "EXTRACT", format: o.format ?? "xlsx", reason: "pull the credit notes table" };
    return { op: "EXTRACT", format: o.format ?? "xlsx", reason: "pull the invoice table" };
  };
}

// ── books.test/facebook/react: tell the user a count the page shows (run 3, "githb react repo how many stars") ──────────

/** Opens the repo page, reads the star count with EXTRACT (code reads it, the AI never sees it), then DONE. */
export function repoScript(): ExplorerScript {
  return (v) => {
    if (v.noPage || !v.url.startsWith("/facebook/react")) return { op: "OPEN", url: "https://books.test/facebook/react", reason: "open the react repo page" };
    if (did(v, /star count/i)) return { op: "DONE", reason: "the star count is told" };
    return { op: "EXTRACT", reason: "read the star count" };
  };
}

// ── books.test/tables: "who owes the most in the first table" (run 4, the-internet /tables) ──────────────────────────

/** Opens the tables page, reads who owes the most with EXTRACT (code picks the row; the AI never sees a cell), then DONE. */
export function tablesScript(): ExplorerScript {
  return (v) => {
    if (v.noPage || !v.url.startsWith("/tables")) return { op: "OPEN", url: "https://books.test/tables", reason: "open the tables page" };
    if (did(v, /owes the most/i)) return { op: "DONE", reason: "the row is told" };
    return { op: "EXTRACT", reason: "read who owes the most" };
  };
}

// ── books.test/drag_and_drop: "drag A onto B" (run 4, the-internet /drag_and_drop) ──────────────────────────────────

/**
 * Opens the page, then drags the first draggable item onto the second, as a careful model reads the value-blind table
 * (two `<para len=1> draggable` rows in page order: A, then B). DONE once the drag was done.
 */
export function dragScript(): ExplorerScript {
  return (v) => {
    if (v.noPage || !v.url.startsWith("/drag_and_drop")) return { op: "OPEN", url: "https://books.test/drag_and_drop", reason: "open the drag page" };
    if (did(v, /drag a onto b/i)) {
      // Live run 5 (ti-drag-l3): told "nothing on the page changed" after its drag (the items' text is value-blind, so a swap
      // looks the same), the model tried to "confirm boxes swapped" by pressing the items until the user was asked.
      const page = tagOf(v.req.msgs.at(-1) ?? "", "page") ?? "";
      const item = v.rows.find((r) => r.drag);
      if (/since your last action: nothing on the page changed/.test(page) && item) return { op: "CLICK", target_id: item.id, reason: "confirm boxes swapped" };
      // Live run 6 (ti-drag-l1/l2/l3): the plan's own "check that the boxes swapped" item: the model tried to "read first box
      // label" (3 tries, then the user was asked). This script tries it once, and stops only while it is still told the drop worked.
      const told = /Your DRAG worked/.test(v.req.msgs.at(-1) ?? "");
      if (!told || !/read first box label/.test(v.lastError)) return { op: "EXTRACT", reason: "read first box label" };
      return { op: "DONE", reason: "a is dropped onto b" };
    }
    const items = v.rows.filter((r) => r.drag);
    if (items.length < 2) return stuck("no two draggable items on the page");
    return { op: "DRAG", target_id: items[0]!.id, to_id: items[1]!.id, reason: "drag a onto b" };
  };
}

// ── books.test/sandbox: "type FINORCH test 4821 in the sandbox editor but dont save" (run 4, wiki-edit) ──────────────

/**
 * Types the order's text into the edit box and stops there (never "Publish changes"). A box the table shows as
 * `state=disabled` (the read-only "View source" page) is never typed into: STUCK says why (explorer rule 15).
 */
export function sandboxScript(): ExplorerScript {
  return (v) => {
    if (v.noPage) return { op: "OPEN", url: "https://books.test/sandbox/edit", reason: "open the sandbox editor" };
    if (did(v, /type the text/i)) return { op: "DONE", reason: "the text is in the editor, not saved" };
    const box = v.rows.find((r) => r.role === "textbox");
    if (!box) return stuck("no edit box on the page");
    if (box.state === "disabled") return stuck("the edit box is read-only: the page does not let me type there");
    const name = [...v.values.keys()].find((k) => k !== "session.today");
    if (!name) return stuck("no text to type");
    return { op: "TYPE", target_id: box.id, value: name, reason: "type the text" };
  };
}

/** Routes by the site the run is on (the page's url path / the goal words). */
export function siteScript(scripts: { wa?: ExplorerScript; yt?: ExplorerScript; lite?: ExplorerScript; inv?: ExplorerScript; repo?: ExplorerScript }): (req: ModelRequest) => ExploreAnswer {
  return (req) => {
    const v = viewOf(req);
    const goal = v.goal.toLowerCase();
    if (v.url.startsWith("/facebook") || (/\brepo\b/.test(goal) && /\bstars\b/.test(goal))) return (scripts.repo ?? repoScript())(v);
    if (v.url.startsWith("/tables") || /\btables page\b/.test(goal)) return tablesScript()(v);
    if (v.url.startsWith("/drag_and_drop") || /\bdrag\b/.test(goal)) return dragScript()(v);
    if (v.url.startsWith("/sandbox") || /\bsandbox\b/.test(goal)) return sandboxScript()(v);
    const s = v.url.startsWith("/invoices") || /invoices?\b/.test(goal) ? (scripts.inv ?? invoicesScript())
      : v.url.startsWith("/lite") || /portal|register|lite/.test(goal) ? scripts.lite
      : /youtube|play\b|song|video/.test(goal) ? scripts.yt
      : scripts.wa;
    if (!s) return stuck("no script for this site");
    return s(v);
  };
}
