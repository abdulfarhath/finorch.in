// Value-blind snapshotter core (docs/03). Pure TS: no DOM, no network, no Node crypto.
// The input tree carries flags (filled, disabled...), never field values (R2/R3).
import type { FieldState } from "@orchesh/shared";

/** Structural view of one page element. The adapter fills it; it never holds a field value. */
export interface SnapNode<R = unknown> {
  tag: string;
  attrs: Readonly<Record<string, string | undefined>>;
  /** This node's own text nodes, joined. Never set for value-bearing nodes (textarea, contenteditable). */
  text: string;
  /** Accessible name resolved by the adapter: aria-labelledby, aria-label, <label>, placeholder, title. */
  label?: string;
  filled?: boolean;
  disabled?: boolean;
  hidden?: boolean;
  /** Combobox option texts (static, V4). */
  options?: readonly string[];
  /** Options come from an ARIA popup (page script, may echo typed text): shown only when static (V4). */
  ariaOptions?: boolean;
  /** Text of the shown option. Kept only if it is in the static set (V4). */
  selected?: string;
  children: readonly SnapNode<R>[];
  /** Back-reference for the executor (e.g. the DOM element). Never serialised. */
  ref?: R;
}

export type Role =
  | "textbox" | "combobox" | "checkbox" | "radio" | "file" | "button" | "tab"
  | "link" | "heading" | "error" | "text";

export interface SnapEl {
  id: number;
  role: Role;
  /** Kept text: a label, an error, a heading or static text. */
  label?: string;
  /** Shape of text that is not kept (V2). */
  shape?: { len: number; digits: boolean };
  state?: FieldState;
  /** Password / OTP / captcha input: role + label only (V6). */
  secret?: true;
  opts?: number;
  options?: string[];
  selected?: string;
}

export interface Snapshot {
  page_sig: string;
  url_path: string;
  els: SnapEl[];
  /** Hashes of non-static free text. Server-only input for page_signatures.static_text_set; never sent to the AI. */
  text_hashes: string[];
}

export interface SnapshotOptions {
  url: string;
  /** Static text set (text hashes) for a page signature, as the server last sent it. */
  staticSet?: (pageSig: string) => ReadonlySet<string> | undefined;
}

/** `refs[id]` is the source node's ref for element `id`. */
export interface SnapshotResult<R> {
  snapshot: Snapshot;
  refs: (R | undefined)[];
}

// FNV-1a 64-bit over UTF-16 code units (low byte, then high byte). Same result in browser and Node.
const FNV_PRIME = 0x100000001b3n;
const MASK = 0xffffffffffffffffn;
export function fnv64(s: string): string {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h = ((h ^ BigInt(c & 0xff)) * FNV_PRIME) & MASK;
    h = ((h ^ BigInt(c >> 8)) * FNV_PRIME) & MASK;
  }
  return h.toString(16).padStart(16, "0");
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/** Hash used for the static text set. The server uses it to drop profile values from the set (docs/03 §4). */
export const textHash = (s: string) => fnv64(norm(s));

// Value guard: text matching these never enters the snapshot or the static set, even as a label.
// The AI proxy runs its own scan + canaries (V8); this is the first, fail-closed filter.
const VALUE_RE = [
  /[A-Z]{5}\d{4}[A-Z]/, // PAN (also inside GSTIN)
  /[A-Z]{4}0[A-Z0-9]{6}/, // IFSC
  /\d{6,}/, // Aadhaar, mobile, account no, TRN/ARN, PIN code
  /\d{4}[ -]\d{4}[ -]\d{4}/, // spaced Aadhaar
  /[^\s@]+@[^\s@]+\.[^\s@]+/, // email
];
export const looksLikeValue = (t: string) => VALUE_RE.some((re) => re.test(t));
const clip = (t: string) => {
  const s = t.replace(/[<>]/g, "");
  return s.length > 200 ? `${s.slice(0, 199)}…` : s;
};

const SKIP = new Set(["script", "style", "noscript", "template", "svg", "head", "datalist", "iframe", "option", "optgroup"]);
const FIELD_ROLES = new Set<Role>(["textbox", "combobox", "checkbox", "radio", "file"]);
const CONTROL_ROLES = new Set<Role>([...FIELD_ROLES, "button", "tab"]);
const ARIA_ROLES: Record<string, Role> = {
  textbox: "textbox", searchbox: "textbox", combobox: "combobox", listbox: "combobox",
  checkbox: "checkbox", switch: "checkbox", radio: "radio", button: "button", menuitem: "button",
  tab: "tab", link: "link", heading: "heading", alert: "error",
};
const ERROR_CLASS = /(^|\s)(error|errors|error-msg|errormsg|err-msg|invalid-feedback|text-danger|field-validation-error|is-invalid|has-error)(\s|$)/i;
const SECRET = /password|passcode|otp|one-time|captcha/i;

function roleOf(n: SnapNode<unknown>): Role | undefined {
  const aria = ARIA_ROLES[(n.attrs.role ?? "").trim().split(/\s+/)[0] ?? ""];
  if (aria) return aria;
  switch (n.tag) {
    case "input": {
      const t = (n.attrs.type ?? "text").toLowerCase();
      if (t === "hidden") return undefined;
      if (t === "checkbox" || t === "radio" || t === "file") return t;
      if (t === "submit" || t === "button" || t === "reset" || t === "image") return "button";
      return "textbox";
    }
    case "textarea": return "textbox";
    case "select": return "combobox";
    case "button": return "button";
    case "a": return n.attrs.href !== undefined ? "link" : undefined;
    case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": return "heading";
  }
  if (n.attrs.contenteditable === "" || n.attrs.contenteditable === "true") return "textbox";
  if (ERROR_CLASS.test(n.attrs.class ?? "") && norm(n.text)) return "error";
  return undefined;
}

const isHidden = (n: SnapNode<unknown>) =>
  n.hidden === true || SKIP.has(n.tag) || n.attrs.hidden !== undefined || n.attrs["aria-hidden"] === "true";

function deepText(n: SnapNode<unknown>): string {
  if (isHidden(n)) return "";
  return [n.text, ...n.children.map(deepText)].join(" ");
}

const hasControl = (n: SnapNode<unknown>): boolean =>
  n.children.some((c) => !isHidden(c) && (CONTROL_ROLES.has(roleOf(c) as Role) || hasControl(c)));

function stateOf(n: SnapNode<unknown>): FieldState {
  const cls = n.attrs.class ?? "";
  if (n.disabled || n.attrs["aria-disabled"] === "true") return "disabled";
  if (n.attrs["aria-invalid"] === "true" || ERROR_CLASS.test(cls) || (/ng-invalid/.test(cls) && /ng-dirty|ng-touched/.test(cls))) return "error";
  return n.filled ? "filled" : "empty";
}

interface Raw<R> {
  role: Role;
  name: string;
  /** Labels, headings and errors are always kept (V3, V7); other text follows the static rule (V2). */
  isLabel: boolean;
  state?: FieldState;
  secret: boolean;
  options?: readonly string[];
  /** Options come from an ARIA popup (page script, may echo typed text): shown only when static (V4). */
  ariaOptions?: boolean;
  selected?: string;
  ref?: R;
}

function walk<R>(n: SnapNode<R>, out: Raw<R>[], quiet: boolean): void {
  if (isHidden(n)) return;
  const role = roleOf(n);
  if (role) {
    const field = FIELD_ROLES.has(role);
    const name = field ? n.label ?? ""
      : role === "error" && n.attrs.role !== "alert" ? n.text
      : n.label || deepText(n);
    const secret = role === "textbox" &&
      SECRET.test([n.attrs.type, n.attrs.autocomplete, n.attrs.name, n.attrs.id, n.label].join(" "));
    const state = secret ? undefined : field ? stateOf(n) : stateOf(n) === "disabled" ? "disabled" : undefined;
    const isLabel = role !== "link" || n.label !== undefined;
    out.push({ role, name, isLabel, state, secret, options: n.options, ariaOptions: n.ariaOptions, selected: n.selected, ref: n.ref });
    // Error containers with own text may wrap other content; every other role owns its subtree.
    if (role === "error" && n.attrs.role !== "alert") for (const c of n.children) walk(c, out, quiet);
    return;
  }
  if (n.tag === "label") {
    // Attached labels become the control's name (adapter). A loose label is kept text (V7).
    if (n.attrs.for === undefined && !hasControl(n)) {
      out.push({ role: "text", name: deepText(n), isLabel: true, secret: false, ref: n.ref });
      return;
    }
    for (const c of n.children) walk(c, out, true);
    return;
  }
  if (!quiet && norm(n.text)) out.push({ role: "text", name: n.text, isLabel: false, secret: false, ref: n.ref });
  for (const c of n.children) walk(c, out, quiet);
}

/** URL path pattern: no query, SPA hash route kept, id-like segments replaced by `:id`. */
export function urlPattern(url: string): string {
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/[^/?#]*)?([^?#]*)(?:\?[^#]*)?(?:#!?(\/[^?]*))?/i.exec(url);
  const path = (m?.[1] || "/") + (m?.[2] ? `#${m[2]}` : "");
  return path.split("/").map((s) => (/\d|@|=|^[\w-]{20,}$/.test(s) ? ":id" : s)).join("/");
}

/** Builds the value-blind snapshot. Page signature = hash of URL pattern + unique (control role, label) pairs (docs/04 §3). */
export function snapshot<R>(root: SnapNode<R>, opts: SnapshotOptions): SnapshotResult<R> {
  const raws: Raw<R>[] = [];
  walk(root, raws, false);

  const url_path = urlPattern(opts.url);
  const shape = new Set<string>();
  for (const r of raws) {
    if (!CONTROL_ROLES.has(r.role)) continue;
    const t = norm(r.name);
    shape.add(`${r.role}:${t && !looksLikeValue(t) ? t : "#"}`);
  }
  const page_sig = fnv64([url_path, ...[...shape].sort()].join("\n"));

  const statics = opts.staticSet?.(page_sig);
  const hashes = new Set<string>();
  const keep = (raw: string, always: boolean): Pick<SnapEl, "label" | "shape"> => {
    const t = norm(raw);
    if (!t) return {};
    const shapeOf = { shape: { len: t.length, digits: /\d/.test(t) } };
    if (looksLikeValue(t)) return shapeOf;
    if (always) return { label: clip(t) };
    const h = fnv64(t);
    if (statics?.has(h)) return { label: clip(t) };
    hashes.add(h);
    return shapeOf;
  };

  const els = raws.map((r, id): SnapEl => {
    const el: SnapEl = { id, role: r.role, ...keep(r.name, r.isLabel) };
    if (r.secret) return { ...el, secret: true };
    if (r.state) el.state = r.state;
    if (r.options) {
      el.opts = r.options.length;
      const safe = r.options.map(norm).filter((o) => o && !looksLikeValue(o));
      // A native <select> lists page markup. An ARIA popup is filled by script and can echo what the user typed or
      // saved (typeahead): keep an option only when it is static text, else only its hash leaves (R3, docs/03 V4).
      el.options = (r.ariaOptions ? safe.filter((o) => { const h = fnv64(o); if (statics?.has(h)) return true; hashes.add(h); return false; }) : safe).map(clip);
    }
    const sel = r.selected === undefined ? "" : norm(r.selected);
    if (sel && !looksLikeValue(sel)) {
      const h = fnv64(sel);
      if (statics?.has(h)) el.selected = clip(sel);
      else hashes.add(h);
    }
    return el;
  });

  return {
    snapshot: { page_sig, url_path, els, text_hashes: [...hashes].sort() },
    refs: raws.map((r) => r.ref),
  };
}

/** The `{{snapshot}}` table for prompts (docs/03 §1). Never includes text_hashes. */
export function toTable(s: Snapshot): string {
  const lines = [`page_sig: ${s.page_sig}  url_path: ${s.url_path}`];
  for (const el of s.els) {
    let line = `[${el.id}] ${el.role}`;
    if (el.label !== undefined) line += ` ${JSON.stringify(el.label)}`;
    else if (el.shape) line += ` <${el.role === "text" ? "para" : "text"} len=${el.shape.len} digits=${el.shape.digits ? "yes" : "no"}>`;
    if (el.secret) line += " secret";
    if (el.opts !== undefined) line += ` opts:${el.opts}`;
    if (el.selected !== undefined) line += ` selected=${JSON.stringify(el.selected)}`;
    if (el.state) line += ` state=${el.state}`;
    lines.push(line);
  }
  return lines.join("\n");
}

/** Hard budget of the explorer's page table (~1.8–2k tokens at ~3.5–4 chars per token). */
export const EXPLORER_TABLE_CHARS = 7_000;
/** Elements kept from a run of links / texts in a row (a product grid, a menu): then "+K more like these". */
const RUN_KEEP = 12;
const LABEL_MAX: Partial<Record<Role, number>> = { link: 60, text: 80, heading: 100, button: 60, tab: 60 };

/**
 * The `{{snapshot}}` table for the explorer (training), cut to what it can act on and to a hard size budget. Same
 * line format and the SAME element ids as toTable() (validation and the step saver use the full snapshot on the
 * server). Deterministic trim order:
 *   1. drop shape-only text (`<para len=…>`: nothing the AI can read or act on);
 *   2. labels capped per role (links 60, text 80 chars);
 *   3. the same (role, label) again as link / text / button / tab: dropped after the first;
 *   4. a run of more than RUN_KEEP links / texts in a row (no field, button or heading between): the first RUN_KEEP
 *      + one "+K more like these" line;
 *   5. still over `maxChars`: texts from the end, then links from the end, then everything else from the end.
 * Fields, buttons, tabs, errors and headings are kept before anything else. Never text_hashes, never values.
 */
export function toBudgetTable(s: Snapshot, maxChars = EXPLORER_TABLE_CHARS): { text: string; sent: number; total: number } {
  const total = s.els.length;
  const cap = (el: SnapEl): SnapEl => {
    const n = LABEL_MAX[el.role];
    return n && el.label && el.label.length > n ? { ...el, label: `${el.label.slice(0, n - 1)}…` } : el;
  };
  const lineOf = (el: SnapEl) => toTable({ ...s, els: [el] }).split("\n")[1]!;
  const seen = new Set<string>();
  type Row = { id: number; role: Role; line: string; note?: boolean };
  const rows: Row[] = [];
  let runLen = 0;
  let runHidden: number[] = [];
  const flush = () => {
    if (runHidden.length) rows.push({ id: runHidden[0]!, role: "link", note: true,
      line: `(+${runHidden.length} more links / texts like these, ids ${runHidden[0]}–${runHidden[runHidden.length - 1]}; search or filter to narrow)` });
    runHidden = [];
    runLen = 0;
  };
  for (const raw of s.els) {
    if (raw.role === "text" && raw.label === undefined) continue; // (1)
    const el = cap(raw); // (2)
    if (el.role === "link" || el.role === "text" || el.role === "button" || el.role === "tab") {
      const k = `${el.role}\u0000${el.label ?? ""}`;
      if (el.label !== undefined && seen.has(k)) continue; // (3)
      seen.add(k);
    }
    const repeatable = el.role === "link" || el.role === "text";
    if (!repeatable) flush();
    else if (++runLen > RUN_KEEP) { runHidden.push(el.id); continue; } // (4)
    rows.push({ id: el.id, role: el.role, line: lineOf(el) });
  }
  flush();
  const head = `page_sig: ${s.page_sig}  url_path: ${s.url_path}`;
  let size = rows.reduce((n, r) => n + r.line.length + 1, head.length + 80);
  const drop = new Set<number>();
  let cut = 0;
  for (const tier of ["text", "link", null] as const) { // (5)
    for (let i = rows.length - 1; i >= 0 && size > maxChars; i--) {
      const r = rows[i]!;
      if (drop.has(i) || (tier !== null && r.role !== tier)) continue;
      drop.add(i);
      size -= r.line.length + 1;
      if (!r.note) cut++;
    }
  }
  const keep = rows.filter((_, i) => !drop.has(i));
  const lines = [head, ...keep.map((r) => r.line)];
  if (cut) lines.push(`(+${cut} more elements not shown: page too long; search or filter to narrow)`);
  return { text: lines.join("\n"), sent: keep.filter((r) => !r.note).length, total };
}

/**
 * One snapshot of a page and its child frames (same-origin ones; the extension decides which). Ids are
 * frame-scoped: element `i` of part `k` gets id `starts[k] + i`, so the server and the AI see one table. A child
 * frame with no elements is left out. With the top frame only, the top snapshot comes back as it is (same page_sig).
 * page_sig = hash of the top signature + the sorted child signatures: a page whose frame changes its controls is
 * another page.
 */
export function mergeFrames(parts: readonly Snapshot[]): { snapshot: Snapshot; starts: (number | undefined)[] } {
  const [top] = parts;
  if (!top) throw new Error("no frame");
  const used = parts.map((p, k) => k === 0 || p.els.length > 0);
  if (used.filter(Boolean).length === 1) return { snapshot: top, starts: parts.map((_, k) => (k === 0 ? 0 : undefined)) };
  const els: SnapEl[] = [];
  const starts = parts.map((p, k) => {
    if (!used[k]) return undefined;
    const start = els.length;
    for (const e of p.els) els.push({ ...e, id: start + e.id });
    return start;
  });
  const sigs = parts.filter((_, k) => k > 0 && used[k]).map((p) => p.page_sig).sort();
  return {
    snapshot: {
      page_sig: fnv64([top.page_sig, ...sigs].join("\n")),
      url_path: top.url_path,
      els,
      text_hashes: [...new Set(parts.flatMap((p) => p.text_hashes))].sort(),
    },
    starts,
  };
}
