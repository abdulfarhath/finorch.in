/**
 * Feature #7 bench: the scripted model for the tool `extraction_map` (prompt extraction-map, lib/extract/map-ai.ts).
 * Like the other policies it answers from the request text ONLY (the <page> block and, for a repair, the "Saved map to
 * repair" lines): never from the bench's knowledge of the fixture. It plays a careful model: the source with the most
 * rows, one field per header (snake_case), the type from the shape counts, the next-page control from the controls.
 * A repair keeps the old fields, types and order and re-points each old header at the page's header: exact match first,
 * then the best token overlap among the headers that are left. (Bench script code: heuristics are fine here; the
 * product has no word lists.)
 */
import type { ModelRequest, Policy } from "./model";
import { tagOf } from "./model";

/** The format line as a careful model reads it: a format named, else (D-ext8, none named) csv only when the goal asks for CSV, else xlsx. */
function formatOf(user: string): string {
  const named = /^Format: (csv|xlsx)$/m.exec(user)?.[1];
  if (named) return named;
  const goal = /^Goal: (.*)$/m.exec(user)?.[1] ?? "";
  return /\bcsv\b/i.test(goal) ? "csv" : "xlsx";
}

export interface ParsedSource {
  index: number; kind: string; caption?: string; rows: number; tiles?: true;
  headers: { h: string; n: number; num: number; date: number; id: number; len: number }[];
}
export interface ParsedRequest {
  goal: string; format: string; sources: ParsedSource[]; controls: { role: string; label: string; disabled: boolean }[];
  old?: { kind: string; caption?: string; headers: string[]; columns: { header: string; field: string; type: string }[]; next?: { role: string; label: string } };
}

const unq = (s: string) => JSON.parse(s) as string;

/** Reads the request text the model holds (map-ai.ts mapPrompt). */
export function parseMapRequest(req: ModelRequest): ParsedRequest {
  const user = req.user;
  const page = tagOf(user, "page");
  const sources: ParsedSource[] = [];
  const controls: ParsedRequest["controls"] = [];
  let cur: ParsedSource | undefined;
  let inControls = false;
  for (const raw of page.split("\n")) {
    const line = raw.replace(/\s+$/, "");
    const sm = /^Source (\d+): (tiles )?(\w+)(?:, caption ("(?:[^"\\]|\\.)*"))?, (\d+) rows?$/.exec(line);
    if (sm) {
      cur = { index: Number(sm[1]), kind: sm[3]!, ...(sm[2] ? { tiles: true as const } : {}), ...(sm[4] ? { caption: unq(sm[4]) } : {}), rows: Number(sm[5]), headers: [] };
      sources.push(cur);
      continue;
    }
    if (line.startsWith("Buttons and links")) { inControls = true; continue; }
    if (inControls) {
      const cm = /^- (button|link) ("(?:[^"\\]|\\.)*")( \(disabled\))?$/.exec(line);
      if (cm) controls.push({ role: cm[1]!, label: unq(cm[2]!), disabled: !!cm[3] });
      continue;
    }
    const hm = /^\s+header ("(?:[^"\\]|\\.)*"): (?:cells (\d+), empty (\d+), number-like (\d+), date-like (\d+), id-like (\d+)(?:, length \d+-(\d+))?.*|no shape)$/.exec(line);
    if (hm && cur) cur.headers.push({ h: unq(hm[1]!), n: Number(hm[2] ?? 0), num: Number(hm[4] ?? 0), date: Number(hm[5] ?? 0), id: Number(hm[6] ?? 0), len: Number(hm[7] ?? 0) });
  }
  const out: ParsedRequest = { goal: /^Goal: (.*)$/m.exec(user)?.[1] ?? "", format: formatOf(user), sources, controls };
  const oldAt = user.indexOf("Saved map to repair");
  if (oldAt >= 0) {
    const tail = user.slice(oldAt);
    const head = /^source: (\w+)(?:, caption ("(?:[^"\\]|\\.)*"))?, headers (.*)$/m.exec(tail);
    const next = /^next-page control: (button|link) ("(?:[^"\\]|\\.)*"), max_pages \d+$/m.exec(tail);
    out.old = {
      kind: head?.[1] ?? "table",
      ...(head?.[2] ? { caption: unq(head[2]) } : {}),
      headers: head ? [...head[3]!.matchAll(/"(?:[^"\\]|\\.)*"/g)].map((m) => unq(m[0])) : [],
      columns: [...tail.matchAll(/^- header ("(?:[^"\\]|\\.)*") -> field ([a-z0-9_]+), type (\w+)$/gm)].map((m) => ({ header: unq(m[1]!), field: m[2]!, type: m[3]! })),
      ...(next ? { next: { role: next[1]!, label: unq(next[2]!) } } : {}),
    };
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const tokens = (s: string) => new Set(norm(s).split(/[^a-z0-9]+/).filter(Boolean));
const overlap = (a: string, b: string) => { const tb = tokens(b); return [...tokens(a)].filter((t) => tb.has(t)).length; };
const snake = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^[^a-z]+/, "").slice(0, 40) || "col";

/** The column type from the header and the shape counts (a careful model's reading of the prompt's rule 4). */
function typeOf(c: ParsedSource["headers"][number]): string {
  const half = c.n / 2;
  if (c.n && c.date >= half) return "date";
  if (c.n && c.num >= half) return /amount|total|price|value|fee|tax/i.test(c.h) ? "money" : "number";
  if (c.n && c.id >= half) return "id";
  return "text";
}

const nextControl = (controls: ParsedRequest["controls"], want?: { role: string; label: string }) =>
  (want ? controls.find((c) => c.role === want.role && norm(c.label) === norm(want.label) && !c.disabled) : undefined)
  ?? controls.find((c) => /next/i.test(c.label));

export const extractMapPolicy: Policy = (req) => {
  const p = parseMapRequest(req);
  // A careful model (prompt rule 2): the `Page title` fields source is the page's own title, a source only when the goal
  // asks for a title; for any other goal it is not there.
  const asksTitle = /\btitle\b/i.test(req.user.split(/\nFormat: /)[0]!);
  p.sources = p.sources.filter((s) => asksTitle || !(s.kind === "fields" && s.headers.length === 1 && s.headers[0]!.h === "Page title"));
  if (!p.sources.length) return { none_reason: "no table, list or fields on this page" };
  if (!p.old) {
    const sorted = [...p.sources].sort((a, b) => b.rows - a.rows || a.index - b.index);
    // A careful model: when the order names a table by its caption (outside the page block), that is the table.
    const ask = req.user.split(/\nFormat: /)[0]!.split("\n").at(-1)!.toLowerCase(); // the explorer's reason: the last line of the goal block
    const named = p.sources.find((s) => s.caption && ask.includes(s.caption.toLowerCase()));
    // Run 3 (prompt rule 2): a one-row fields source holds single facts; when the goal names one of them ("how many stars"),
    // the map reads that fact alone.
    const want = tokens(`${p.goal} ${ask}`);
    const fact = !named ? p.sources.filter((s) => s.kind === "fields" && s.rows === 1).flatMap((s) => s.headers.filter((h) => [...tokens(h.h)].some((t) => want.has(t))).map((h) => ({ s, h }))).at(0) : undefined;
    if (fact) {
      return {
        v: 1, source: { kind: fact.s.kind, headers: fact.s.headers.map((h) => h.h), ...(fact.s.caption ? { caption: fact.s.caption } : {}), index: fact.s.index },
        columns: [{ header: fact.h.h, field: snake(fact.h.h), type: typeOf(fact.h) }], format: p.format,
      };
    }
    // Live run 11 (prompt rule 2, tiles): the products / results found are the tile grid, and only its name column (the
    // longest letter text, few number-like cells) answers "the names of the first 3 products".
    const tiles = !named && /\b(products?|results?|items?|found)\b/i.test(`${p.goal} ${ask}`) ? p.sources.find((s) => s.tiles) : undefined;
    if (tiles) {
      const nameCol = [...tiles.headers].filter((h) => !(h.n && h.num >= h.n / 2)).sort((a, b) => b.len - a.len)[0] ?? tiles.headers[0]!;
      return {
        v: 1, source: { kind: tiles.kind, headers: tiles.headers.map((h) => h.h), ...(tiles.caption ? { caption: tiles.caption } : {}), index: tiles.index },
        columns: [{ header: nameCol.h, field: "name", type: "text" }], format: p.format,
        ...(() => { const n = Number(/\bfirst (\d)\b/i.exec(`${p.goal} ${ask}`)?.[1] ?? 0); return n >= 2 && n <= 8 ? { pick: { header: nameCol.h, want: "first", count: n } } : {}; })(),
      };
    }
    const src = named ?? sorted[0]!;
    // The pager belongs to the biggest table; a small table beside it does not page.
    const next = src === sorted[0] ? nextControl(p.controls) : undefined;
    // Run 4 (prompt rule 6a): "who owes the most" asks for the row with the highest value: the number-like column whose
    // header the goal names ("due"), else the only number-like one. "owes" reads as "due" to a careful model.
    const most = /\b(most|highest|largest|biggest|max)\b/.test(`${p.goal} ${ask}`.toLowerCase()) ? "max" : /\b(least|lowest|smallest|cheapest|min)\b/.test(`${p.goal} ${ask}`.toLowerCase()) ? "min" : undefined;
    const nums = src.headers.filter((h) => h.n && h.num >= h.n / 2);
    const asked = new Set([...want, ...(want.has("owes") ? ["due", "dues"] : [])]);
    const col = most ? nums.find((h) => [...tokens(h.h)].some((t) => asked.has(t))) ?? (nums.length === 1 ? nums[0] : undefined) : undefined;
    return {
      v: 1,
      source: { kind: src.kind, headers: src.headers.map((h) => h.h), ...(src.caption ? { caption: src.caption } : {}), index: src.index },
      columns: src.headers.map((h) => ({ header: h.h, field: snake(h.h), type: typeOf(h) === "number" && h === col ? "money" : typeOf(h) })),
      ...(next ? { pagination: { next: { role: next.role, label: next.label }, max_pages: 50 } } : {}),
      ...(col && most ? { pick: { header: col.h, want: most } } : {}),
      format: p.format,
    };
  }
  // Repair: the page source that shares the most tokens with the old headers; each old header -> exact, then overlap.
  const old = p.old;
  const score = (s: ParsedSource) => s.headers.reduce((n, h) => n + Math.max(0, ...old.headers.map((o) => overlap(o, h.h))), 0);
  // A careful model (prompt rule 9): the saved caption names the table. Another table with the same headers is not it.
  const same = (s: ParsedSource) => !old.caption || (s.caption !== undefined && norm(s.caption) === norm(old.caption));
  const src = p.sources.filter((s) => s.kind === old.kind && same(s)).sort((a, b) => score(b) - score(a))[0];
  if (!src) return { none_reason: "no source on the page looks like the saved one" };
  const free = new Set(src.headers.map((h) => h.h));
  const pick = new Map<string, string>();
  for (const c of old.columns) {
    const hit = [...free].find((h) => norm(h) === norm(c.header));
    if (hit) { pick.set(c.header, hit); free.delete(hit); }
  }
  for (const c of old.columns) {
    if (pick.has(c.header)) continue;
    const best = [...free].map((h) => ({ h, n: overlap(c.header, h) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n)[0];
    if (best) { pick.set(c.header, best.h); free.delete(best.h); }
  }
  if (old.columns.some((c) => !pick.has(c.header))) return { none_reason: "a saved column has no header on the page" };
  const next = old.next ? nextControl(p.controls, old.next) : undefined;
  return {
    v: 1,
    source: { kind: src.kind, headers: src.headers.map((h) => h.h), ...(src.caption ? { caption: src.caption } : {}), index: src.index },
    columns: old.columns.map((c) => ({ header: pick.get(c.header)!, field: c.field, type: c.type })),
    ...(next ? { pagination: { next: { role: next.role, label: next.label }, max_pages: 50 } } : {}),
    format: p.format,
  };
};
