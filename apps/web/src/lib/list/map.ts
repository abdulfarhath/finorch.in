/**
 * LIST (a): "which sheet column is which skill value?" is the model's choice, never a word list. The model sees ONLY the
 * sheet's column headers (masked by `safeHeaders`) and the skill's value names + labels, never a cell (R2). ONE small
 * call (`prompts/system/list-map.md`, purpose `route`, code-built forced tool `map_columns`, one ai_usage row). Code
 * checks the answer (`checkMap`); the owner sees the map (`mapRows`) before any row runs.
 */
import { AiError, call, scanPii, type CodeTool } from "@orchesh/ai-proxy";
import type { Tx } from "@orchesh/db";
import { LIST_TERMS, zAiPurpose } from "@orchesh/shared";
import { z } from "zod";
import { modelOpt } from "../ai/models";

export type ValueItem = { name: string; label: string };
export type ColumnMap = { column: number; name: string }[];
type Result = { ok: true; map: ColumnMap } | { ok: false; why: string };

const HEADER_MAX = 60;
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const key = (s: string) => norm(s).toLowerCase();

/**
 * R2 guard: the header texts the model may see. A header becomes `Column N` (1-based) when it is empty, when scanPii
 * flags it, when `isValue` says it is one of the user's stored values, when it has 6 or more digits, or when it equals
 * any cell of any row (a sheet with no header row: its first row is data). Clipped to 60 chars, whitespace collapsed.
 */
export function safeHeaders(headers: readonly string[], rows: readonly (readonly string[])[], isValue: (s: string) => boolean): string[] {
  const cells = new Set<string>();
  for (const r of rows) for (const c of r) { const k = key(c ?? ""); if (k) cells.add(k); }
  return headers.map((h, i) => {
    const t = norm(String(h ?? ""));
    const digits = (t.match(/\d/g) ?? []).length;
    const idLike = /\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{8,}\b/.test(t); // PAN, GSTIN, account-like codes
    const bad = !t || idLike || scanPii([t]).length > 0 || isValue(t) || digits >= 6 || cells.has(t.toLowerCase());
    return bad ? LIST_TERMS.column(i + 1) : t.slice(0, HEADER_MAX);
  });
}

const zPairs = z.object({ pairs: z.array(z.object({ column: z.string(), value: z.string() }).strict()) }).strict();

/** Validates the model's answer; the whole answer is refused on any fault. */
export function checkMap(raw: unknown, columnCount: number, items: readonly ValueItem[]): Result {
  const no = (): Result => ({ ok: false, why: LIST_TERMS.noMatch });
  const p = zPairs.safeParse(raw);
  if (!p.success || !p.data.pairs.length) return no();
  const names = new Set(items.map((i) => i.name));
  const cols = new Set<number>();
  const vals = new Set<string>();
  const map: ColumnMap = [];
  for (const { column, value } of p.data.pairs) {
    const m = /^c([1-9]\d*)$/.exec(column);
    const idx = m ? Number(m[1]) - 1 : -1;
    if (idx < 0 || idx >= columnCount || !names.has(value) || cols.has(idx) || vals.has(value)) return no();
    cols.add(idx); vals.add(value);
    map.push({ column: idx, name: value });
  }
  return { ok: true, map: map.sort((a, b) => a.column - b.column) };
}

const q = (s: string) => JSON.stringify(s);

/** The prompt variables: headers (safe ones) and value names + labels. Never a cell. */
export function mapVars(headers: readonly string[], items: readonly ValueItem[]): { columns: string; values: string } {
  return {
    columns: headers.map((h, i) => `c${i + 1} = ${q(h)}`).join("\n"),
    values: items.map((i) => `${i.name} = ${q(i.label)}`).join("\n"),
  };
}

const tool = (columnCount: number, items: readonly ValueItem[]): CodeTool => ({
  name: "map_columns",
  description: "Which sheet column holds which value the skill needs. Only clear matches.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["pairs"],
    properties: {
      pairs: {
        type: "array",
        maxItems: Math.max(1, Math.min(columnCount, items.length)),
        items: {
          type: "object",
          additionalProperties: false,
          required: ["column", "value"],
          properties: {
            column: { type: "string", enum: Array.from({ length: columnCount }, (_, i) => `c${i + 1}`) },
            value: { type: "string", enum: items.map((i) => i.name) },
          },
        },
      },
    },
  },
});

/** ONE model call, then checkMap. `headers` must ALREADY be safeHeaders output. AiError -> {ok:false}. */
export async function mapColumns(tx: Tx, ctx: { userId: string; sessionId?: string }, headers: readonly string[], items: readonly ValueItem[]): Promise<Result> {
  if (!headers.length || !items.length) return { ok: false, why: LIST_TERMS.noMatch };
  try {
    const { output } = await call(
      { purpose: zAiPurpose.enum.route, prompt: "list-map", schema: zPairs, tool: tool(headers.length, items), ...modelOpt("route"), vars: mapVars(headers, items) },
      { tx, userId: ctx.userId, ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}) },
    );
    return checkMap(output, headers.length, items);
  } catch (e) {
    if (e instanceof AiError) return { ok: false, why: LIST_TERMS.aiFailed };
    throw e;
  }
}

/** The words the owner sees for a map, in column order. */
export function mapRows(map: ColumnMap, headers: readonly string[], items: readonly ValueItem[]): { header: string; label: string }[] {
  const label = new Map(items.map((i) => [i.name, i.label]));
  return [...map].sort((a, b) => a.column - b.column)
    .map((m) => ({ header: headers[m.column] ?? LIST_TERMS.column(m.column + 1), label: label.get(m.name) ?? m.name }));
}
