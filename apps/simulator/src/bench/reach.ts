// Snapshot reach on one page (SPEC-3 M12 item 4): the controls a user can click or type in, and whether the value-blind
// snapshot (`fromDom` + `snapshot`, the real @orchesh/snapshot code) finds each one. Pure: HTML in, rows out; the
// script `snapshot-reach.ts` walks the simulator and writes the report. Rows name elements by tag, role and first class
// only (page markup, never text or values).
/// <reference lib="dom" />
import { JSDOM } from "jsdom";
import { fromDom, snapshot, type DomLike } from "@orchesh/snapshot";

/** Kinds of control, most specific first: an element counts once, as the first kind it matches. */
export const KINDS = ["label-wrapped", "native", "contenteditable", "role-button", "tabindex", "pointer"] as const;
export type ReachKind = (typeof KINDS)[number];

export const KIND_MEANING: Record<ReachKind, string> = {
  "label-wrapped": "input, select or textarea inside a `<label>`",
  native: "input (not hidden), select, textarea, button, `a[href]`",
  contenteditable: "element with `contenteditable` (not false)",
  "role-button": "non-button element with `role=button`",
  tabindex: "other element with `tabindex` >= 0",
  pointer: "other element with its own `cursor:pointer` and a click handler (on it or above it)",
};

export interface Reach {
  kind: ReachKind;
  found: boolean;
  /** `tag[role].class`: page markup only. */
  what: string;
}

const FIELD = "input:not([type=hidden i]), select, textarea";
const NATIVE = `${FIELD}, button, a[href]`;
/** Snapshot roles that are not controls. */
const NOT_CONTROL = new Set(["text", "heading", "error"]);

const describe = (el: Element) => {
  const role = el.getAttribute("role")?.trim().split(/\s+/)[0];
  const cls = el.classList[0];
  return `${el.tagName.toLowerCase()}${role ? `[role=${role}]` : ""}${cls ? `.${cls}` : ""}`.slice(0, 60);
};

/**
 * Every control of the page with its kind, and `found` = the snapshot has a control (field, button, link, tab) at it or
 * inside it (a click on an inner control bubbles up to it). A control the snapshot finds only around it does not count:
 * a click on the outer element never reaches an inner click handler (the WhatsApp chat cell, `fixtures.ts`).
 * Page scripts run (only to record click handlers), so pass trusted local simulator HTML only.
 */
export function reach(html: string, url: string): Reach[] {
  const clicks = new WeakSet<object>();
  const dom = new JSDOM(html, {
    url,
    runScripts: "dangerously",
    beforeParse(w) {
      const add = w.EventTarget.prototype.addEventListener;
      w.EventTarget.prototype.addEventListener = function (this: EventTarget, ...args: Parameters<typeof add>) {
        if (args[0] === "click") clicks.add(this);
        return add.apply(this, args);
      };
    },
  });
  const win = dom.window;
  const doc = win.document;
  try {
    const styles = new Map<Element, CSSStyleDeclaration>();
    const style = (el: Element) => {
      let s = styles.get(el);
      if (!s) styles.set(el, (s = win.getComputedStyle(el)));
      return s;
    };
    const hidden = (el: Element) => {
      for (let a: Element | null = el; a; a = a.parentElement) if (a.hasAttribute("hidden") || style(a).display === "none") return true;
      return false;
    };
    const clickable = (el: Element) => {
      // Not `window`: jsdom adds its own click listener there when the page has a url (user activation), so a window
      // listener would make every pointer element count as clickable (found by the M12.1 test, D-merge-m11).
      if (clicks.has(doc)) return true;
      for (let a: Element | null = el; a; a = a.parentElement) if (clicks.has(a) || a.hasAttribute("onclick")) return true;
      return false;
    };
    const kindOf = (el: Element): ReachKind | undefined => {
      if (el.matches(FIELD) && el.closest("label")) return "label-wrapped";
      if (el.matches(NATIVE)) return "native";
      const ce = el.getAttribute("contenteditable");
      if (ce !== null && ce.toLowerCase() !== "false") return "contenteditable";
      if (el.getAttribute("role")?.trim().split(/\s+/)[0] === "button") return "role-button";
      const ti = el.getAttribute("tabindex");
      if (ti !== null && ti.trim() !== "" && Number(ti) >= 0) return "tabindex";
      const parent = el.parentElement;
      // Own pointer: the cursor is inherited, so a child of a pointer element is not a control by itself.
      if (style(el).cursor === "pointer" && (!parent || style(parent).cursor !== "pointer") && clickable(el)) return "pointer";
      return undefined;
    };

    // Same pointer rule as the extension's snapshot (own cursor:pointer, not inherited).
    const ownPointer = (n: DomLike) => {
      const e = n as unknown as Element;
      const parent = e.parentElement;
      return style(e).cursor === "pointer" && (!parent || style(parent).cursor !== "pointer");
    };
    const r = snapshot(fromDom(doc.body as unknown as DomLike, undefined, ownPointer), { url });
    const at = new Set<Element>();
    const around = new Set<Element>();
    r.snapshot.els.forEach((e, i) => {
      const ref = r.refs[i] as unknown as Element | undefined;
      if (!ref || NOT_CONTROL.has(e.role)) return;
      at.add(ref);
      for (let a = ref.parentElement; a && !around.has(a); a = a.parentElement) around.add(a);
    });

    const out: Reach[] = [];
    for (const el of Array.from(doc.body.querySelectorAll("*"))) {
      const kind = kindOf(el);
      if (!kind || hidden(el)) continue;
      out.push({ kind, found: at.has(el) || around.has(el), what: describe(el) });
    }
    return out;
  } finally {
    win.close();
  }
}

/** Markdown report: per page, per kind, and the missed elements grouped with counts. */
export function reachReport(pages: readonly { page: string; rows: readonly Reach[] }[], date: string): string {
  const n = (rows: readonly Reach[], kind?: ReachKind) => {
    const of = kind ? rows.filter((r) => r.kind === kind) : rows;
    const found = of.filter((r) => r.found).length;
    return { all: of.length, found, missed: of.length - found };
  };
  const all = pages.flatMap((p) => p.rows);
  const t = n(all);
  const lines = [
    "# Snapshot reach (simulator)",
    "",
    `Written by \`apps/simulator/src/bench/snapshot-reach.ts\` on ${date} (SPEC-3 M12). A control is something a user`,
    "can click or type in, of one kind below (an element counts once, as its first kind). It is **found** when the",
    "value-blind snapshot (`fromDom` + `snapshot`) has a control (field, button, link, tab) at it or inside it. Text,",
    "heading and error rows do not count. Hidden elements (`hidden`, `display:none`) are left out.",
    "",
    `Total: ${t.all} controls, ${t.found} found, ${t.missed} missed.`,
    "",
    "| Kind | Meaning |",
    "|---|---|",
    ...KINDS.map((k) => `| ${k} | ${KIND_MEANING[k]} |`),
    "",
    "## Per page",
    "",
    "| Page | Controls | Found | Missed | Missed by kind |",
    "|---|---:|---:|---:|---|",
    ...pages.map((p) => {
      const c = n(p.rows);
      const by = KINDS.map((k) => [k, n(p.rows, k).missed] as const).filter(([, m]) => m > 0).map(([k, m]) => `${k} ${m}`).join(", ");
      return `| \`${p.page}\` | ${c.all} | ${c.found} | ${c.missed} | ${by || "-"} |`;
    }),
    "",
    "## Per kind",
    "",
    "| Kind | Controls | Found | Missed |",
    "|---|---:|---:|---:|",
    ...KINDS.map((k) => { const c = n(all, k); return `| ${k} | ${c.all} | ${c.found} | ${c.missed} |`; }),
    "",
    "## Missed controls",
    "",
  ];
  const missed = new Map<string, number>();
  for (const p of pages) for (const r of p.rows) if (!r.found) {
    const k = `| \`${p.page}\` | ${r.kind} | \`${r.what}\` |`;
    missed.set(k, (missed.get(k) ?? 0) + 1);
  }
  if (missed.size === 0) lines.push("None.");
  else lines.push("| Page | Kind | Element | Count |", "|---|---|---|---:|", ...Array.from(missed, ([k, c]) => `${k} ${c} |`));
  return `${lines.join("\n")}\n`;
}
