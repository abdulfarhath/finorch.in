/**
 * Feature #7 (D-ext1): the extraction MAP. The AI sees only what `PageStructure` holds: labels, roles, headers, row
 * counts and per-column shape counts (R3). It never sees a cell value (R2): code reads the values with the map.
 *
 * - mapPrompt   pure: builds the one request (page text is untrusted: scrubbed and fenced in <page>).
 * - checkMap    code checks the answer against the page (every header and the next control must exist).
 * - fitMap      code only, no AI: the saved map against a changed page (same headers, any order).
 * - repairMap   fitMap first; one AI call (labels only) when the page changed in a way code cannot fit.
 * A map may carry `pick` (the row with the highest / lowest value of one column): code compares, the model never does.
 * No word lists: headers match by equality (case and spaces squashed), never by synonym.
 */
import { AiError, call, loadPrompt, maskPii, scrubPageText, HIDDEN_TEXT, type CallCtx, type CodeTool } from "@orchesh/ai-proxy";
import { zAiPurpose, zExtractionMap, type ExtractFormat, type ExtractionMap, type PageStructure, type SourceInfo } from "@orchesh/shared";
import { z } from "zod";
import { modelOpt } from "../ai/models";

export interface MapAsk {
  (req: { system: string; user: string; tool: CodeTool; purpose?: "explore" | "repair" }): Promise<{ input: unknown; turns: number }>;
}

/** The tool answer: a map, or `none_reason` when no source fits (the map part is checked by checkMap / zExtractionMap). */
const zMapAnswer = z.looseObject({ none_reason: z.string().max(200).optional() });

/** Page text as it may enter a prompt: text aimed at the agent becomes "[hidden text]". */
const san = (t: string) => scrubPageText(t).text;
const q = (t: string) => JSON.stringify(san(t));

const sanSource = (s: SourceInfo): string[] => s.headers.map(san);

/** Headers compare by equality after lowercase + squashed spaces. No synonyms. */
const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();

function sourceText(s: SourceInfo): string {
  // D-pop7d: "numbered" (an <ol>) tells two one-column lists apart without page text (dictionary site: Pronunciation bullets vs meanings).
  // Live run 11 (shop-search): "tiles" (a product / result grid read as a list) tells it from the page's link lists, by markup only.
  const head = `Source ${s.index}: ${s.numbered ? "numbered " : ""}${s.tiles ? "tiles " : ""}${s.kind}${s.caption ? `, caption ${q(s.caption)}` : ""}, ${s.rows} row${s.rows === 1 ? "" : "s"}`;
  const cols = s.headers.map((h, i) => {
    const c = s.shapes[i];
    const shape = c ? `cells ${c.n}, empty ${c.empty}, number-like ${c.num}, date-like ${c.date}, id-like ${c.id}, length ${c.len[0]}-${c.len[1]}` : "no shape";
    return `  header ${q(h)}: ${shape}`;
  });
  return [head, ...cols].join("\n");
}

/**
 * The request for the model. Built ONLY from: the goal (PII-masked), the sources (index, kind, caption, headers, rows,
 * shapes), the controls (role, label, disabled) and, for a repair, the old map's headers, fields, types and next label.
 */
export function mapPrompt(goal: string, s: PageStructure, format: ExtractFormat | undefined, old?: ExtractionMap): { system: string; user: string; tool: CodeTool } {
  const p = loadPrompt("extraction-map");
  const goalClean = maskPii(goal.slice(0, 500), () => "[removed]");
  const lines = [
    `Goal: ${goalClean}`,
    // No format given (the explorer does not name one): the model reads it from the goal, xlsx by default.
    `Format: ${format ?? "xlsx, or csv if the goal asks for CSV"}`,
    "<page>",
    s.sources.length ? s.sources.map(sourceText).join("\n") : "(no table, list or fields on this page)",
    "Buttons and links:",
    s.controls.length ? s.controls.map((c) => `- ${c.role} ${q(c.label)}${c.disabled ? " (disabled)" : ""}`).join("\n") : "(none)",
    "</page>",
  ];
  if (old) {
    lines.push(
      "Saved map to repair (keep these fields, types and order; only re-point headers and the next-page control):",
      `source: ${old.source.kind}${old.source.caption ? `, caption ${q(old.source.caption)}` : ""}, headers ${old.source.headers.map(q).join(", ")}`,
      ...(old.source.caption ? ["The saved caption names the table the skill reads. If no source on the page is that table, answer none_reason; never pick another table because its headers look alike."] : []),
      ...old.columns.map((c) => `- header ${q(c.header)} -> field ${c.field}, type ${c.type}`),
      old.pagination ? `next-page control: ${old.pagination.next.role} ${q(old.pagination.next.label)}, max_pages ${old.pagination.max_pages}` : "no next-page control",
    );
  }
  return { system: p.stable, user: lines.join("\n"), tool: { name: p.tool.name, description: p.tool.description ?? "", input_schema: p.tool.input_schema } };
}

/** The saved or answered map against the page. `sources[i].headers` are compared as the model saw them (scrubbed). */
export function checkMap(m: unknown, s: PageStructure): { ok: true; map: ExtractionMap } | { ok: false; why: string } {
  const parsed = zExtractionMap.safeParse(m);
  if (!parsed.success) return { ok: false, why: `the map has the wrong shape: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` };
  const map = parsed.data;
  const want = map.source.headers;
  const src = [s.sources[map.source.index], ...s.sources].find((x) => x && x.kind === map.source.kind
    && x.headers.length === want.length && sanSource(x).every((h, i) => h === want[i]));
  if (!src) return { ok: false, why: "source.headers must be the exact headers of one source on the page, in the same order, with its kind and index" };
  const have = new Set(sanSource(src));
  for (const c of map.columns) {
    if (c.header === HIDDEN_TEXT) return { ok: false, why: "a hidden header cannot be mapped" };
    if (!have.has(c.header)) return { ok: false, why: `column header ${JSON.stringify(c.header)} is not a header of the chosen source; use a header exactly as written` };
  }
  if (map.pagination) {
    const n = map.pagination.next;
    if (!s.controls.some((c) => c.role === n.role && san(c.label) === n.label && n.label !== HIDDEN_TEXT))
      return { ok: false, why: `next-page control ${n.role} ${JSON.stringify(n.label)} is not on the page; use a shown control exactly as written, or leave pagination out` };
  }
  // The saved map keeps the page's real header text (a scrubbed header was refused above only when it was mapped).
  return { ok: true, map: { ...map, source: { ...map.source, headers: [...src.headers], index: src.index } } };
}

/** Reads a tool answer: a map (checked), or a refusal (`none_reason`), or a problem to send back. */
function answerToMap(input: unknown, s: PageStructure): { ok: true; map: ExtractionMap } | { ok: false; why: string; none?: boolean } {
  const a = zMapAnswer.safeParse(input);
  if (!a.success) return { ok: false, why: "the answer is not an object" };
  const { none_reason, ...rest } = a.data;
  if (none_reason) return { ok: false, why: none_reason, none: true };
  return checkMap(rest, s);
}

export async function mapFromStructure(ask: MapAsk, goal: string, s: PageStructure, format: ExtractFormat | undefined): Promise<{ map?: ExtractionMap; why?: string; turns: number }> {
  const req = mapPrompt(goal, s, format);
  let turns = 0;
  let problem = "";
  for (let i = 0; i < 2; i++) {
    const user = problem ? `${req.user}\n\nYour last answer was refused: ${problem}\nCall the tool again with a corrected answer.` : req.user;
    const r = await ask({ ...req, user, purpose: "explore" });
    turns += r.turns;
    const a = answerToMap(r.input, s);
    if (a.ok) return { map: a.map, turns };
    if (a.none) return { why: a.why, turns };
    problem = a.why;
  }
  return { why: problem, turns };
}

/**
 * CODE ONLY: the saved map against the page now. Finds the source of the same kind whose headers best overlap the
 * map's (>= half matched). When every mapped header is present (any order) the map is returned pointing at the page's
 * headers (moved columns are fine). A gone next-page control or header is `missing`.
 */
export function fitMap(map: ExtractionMap, s: PageStructure): { ok: true; map: ExtractionMap } | { ok: false; missing: string[]; source?: number } {
  const wanted = new Set(map.source.headers.map(norm));
  const cands: { src: SourceInfo; n: number }[] = [];
  for (const src of s.sources) {
    if (src.kind !== map.source.kind) continue;
    const n = new Set(src.headers.map(norm).filter((h) => wanted.has(h))).size;
    if (n * 2 < wanted.size || n === 0) continue;
    cands.push({ src, n });
  }
  // M3: a saved caption names THE table. A source with another (or no) caption is not it, even with the same headers
  // (a "Credit notes" table with the same columns must not be exported as the "Invoices" table): the AI repair decides,
  // from both captions. Equality after squashing spaces and case; no synonyms.
  const caption = map.source.caption ? norm(map.source.caption) : undefined;
  const fits = caption === undefined ? cands : cands.filter((c) => c.src.caption !== undefined && norm(c.src.caption) === caption);
  const top = Math.max(0, ...fits.map((c) => c.n));
  let best = fits.filter((c) => c.n === top);
  // A tie (same kind, same headers) is not ambiguous when exactly one of them is at the place the skill saved (its index).
  if (best.length > 1) {
    const there = best.filter((c) => c.src.index === map.source.index);
    if (there.length === 1) best = there;
  }
  // Two or more sources fit equally well: code cannot tell which one the skill meant.
  if (best.length !== 1) return { ok: false, missing: map.columns.map((c) => c.header) };
  const pick = best[0]!;
  const real = new Map<string, string>();
  for (const h of pick.src.headers) if (!real.has(norm(h))) real.set(norm(h), h);
  const missing: string[] = [];
  const columns = map.columns.map((c) => {
    const h = real.get(norm(c.header));
    if (h === undefined) missing.push(c.header);
    return { ...c, header: h ?? c.header };
  });
  let pagination = map.pagination;
  if (pagination) {
    const next = s.controls.find((c) => c.role === pagination!.next.role && norm(c.label) === norm(pagination!.next.label));
    if (!next) missing.push(pagination.next.label);
    else pagination = { ...pagination, next: { role: next.role, label: next.label } };
  }
  if (missing.length) return { ok: false, missing, source: pick.src.index };
  const cap = pick.src.caption ?? map.source.caption;
  // Run 4: the compared column follows its header to the page's spelling, like the column it names.
  const chosen = map.pick ? { ...map.pick, header: real.get(norm(map.pick.header)) ?? map.pick.header } : undefined;
  return { ok: true, map: { ...map, columns, ...(chosen ? { pick: chosen } : {}), ...(pagination ? { pagination } : {}), source: { kind: map.source.kind, headers: [...pick.src.headers], index: pick.src.index, ...(cap ? { caption: cap } : {}) } } };
}

export async function repairMap(ask: MapAsk, goal: string, old: ExtractionMap, s: PageStructure): Promise<{ map?: ExtractionMap; why?: string; turns: number }> {
  const fit = fitMap(old, s);
  if (fit.ok) return { map: fit.map, turns: 0 };
  const req = mapPrompt(goal, s, old.format, old);
  const r = await ask({ ...req, purpose: "repair" });
  const a = answerToMap(r.input, s);
  if (!a.ok) return { why: a.why, turns: r.turns };
  const same = a.map.columns.length === old.columns.length
    && a.map.columns.every((c, i) => c.field === old.columns[i]!.field && c.type === old.columns[i]!.type);
  if (!same) return { why: "fields changed", turns: r.turns };
  // Pagination is kept or dropped by what the page shows; a repair never adds one the saved map did not have.
  const map: ExtractionMap = { ...a.map, format: old.format };
  if (!old.pagination) delete map.pagination;
  // Run 4: the saved question (which row has the highest / lowest value) stays; only its header follows the page.
  delete map.pick;
  if (old.pick) {
    const at = old.columns.findIndex((c) => c.header === old.pick!.header);
    const header = at >= 0 ? map.columns[at]?.header : undefined;
    if (header) map.pick = { header, want: old.pick.want };
  }
  return { map, turns: r.turns };
}

/** The real seam: one ai-proxy call() per ask (ai_usage row written by call(), R11). Purpose explore (new) or repair. */
export function realMapAsk(ctx: CallCtx): MapAsk {
  return async (req) => {
    try {
      const out = await call(
        { purpose: req.purpose === "repair" ? zAiPurpose.enum.repair : zAiPurpose.enum.explore, prompt: "extraction-map", vars: { request: req.user }, schema: zMapAnswer, ...modelOpt("route") },
        ctx,
      );
      return { input: out.output, turns: out.turns };
    } catch (e) {
      // A bad answer after call()'s own fix retry is "no map", not a crash; every other AiError (caps, no key, pii) goes up.
      if (e instanceof AiError && e.code === "invalid_output") return { input: { none_reason: "the model gave no valid map" }, turns: 1 };
      throw e;
    }
  };
}

