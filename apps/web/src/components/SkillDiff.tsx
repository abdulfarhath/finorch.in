import { Minus, PenLine, Plus } from "lucide-react";
import type { Fieldmap, Gates, Recipe, RecipeStep } from "@orchesh/shared";
import { Status } from "@/app/(app)/settings/Status";

/** The three files of a skill version (A-37). Structure only: no values. */
export interface SkillFilesView {
  recipe: Recipe;
  fieldmap: Fieldmap;
  gates: Gates;
}

type Kind = "added" | "removed" | "changed";
const MARK = {
  added: { icon: Plus, word: "Added", tone: "green" },
  removed: { icon: Minus, word: "Removed", tone: "red" },
  changed: { icon: PenLine, word: "Changed", tone: "amber" },
} as const;

interface Row { kind: Kind; title: string; lines: string[] }

/** Stable JSON (sorted keys) so key order never shows as a change. */
const stable = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v ?? null);
};

const stepText = (s: RecipeStep): string => {
  if (s.gate != null) return `gate ${s.gate} (you do it) · page ${s.page}`;
  const parts = [s.op ?? "?"];
  if (s.target) parts.push(`${s.target.role} "${s.target.label.join(" / ")}"`);
  if (s.value) parts.push(`bind ${s.value}`);
  if (s.file) parts.push(`file ${s.file}`);
  const x = s.expect ?? {};
  const want = [
    x.state && `state ${x.state}`, x.no_field_error && "no field error",
    x.next_page && `next page ${x.next_page}`, x.visible_label && `shows "${x.visible_label}"`,
  ].filter(Boolean);
  if (want.length) parts.push(`expect ${want.join(", ")}`);
  if (s.idempotent) parts.push("safe to repeat");
  return parts.join(" · ");
};

const STEP_KEYS = ["intent", "page", "op", "target", "value", "file", "gate", "expect", "idempotent", "by", "option"] as const;
const show = (v: unknown) => (v === undefined || v === null ? "(none)" : typeof v === "string" ? v : stable(v));

function stepRows(before: RecipeStep[], after: RecipeStep[]): { rows: Row[]; same: RecipeStep[] } {
  const old = new Map(before.map((s) => [s.id, s]));
  const rows: Row[] = [];
  const same: RecipeStep[] = [];
  for (const s of after) {
    const b = old.get(s.id);
    const title = `Step ${s.id} · ${s.intent}`;
    if (!b) rows.push({ kind: "added", title, lines: [stepText(s)] });
    else if (stable(b) !== stable(s)) {
      const lines = STEP_KEYS.filter((k) => stable(b[k]) !== stable(s[k])).map((k) => `${k}: ${show(b[k])} → ${show(s[k])}`);
      rows.push({ kind: "changed", title, lines });
    } else same.push(s);
  }
  const now = new Set(after.map((s) => s.id));
  for (const b of before) if (!now.has(b.id)) rows.push({ kind: "removed", title: `Step ${b.id} · ${b.intent}`, lines: [stepText(b)] });
  return { rows, same };
}

function keyedRows<T>(before: Map<string, T>, after: Map<string, T>, title: (k: string) => string, text: (v: T) => string): Row[] {
  const rows: Row[] = [];
  for (const [k, v] of after) {
    const b = before.get(k);
    if (b === undefined) rows.push({ kind: "added", title: title(k), lines: [text(v)] });
    else if (stable(b) !== stable(v)) rows.push({ kind: "changed", title: title(k), lines: [`${text(b)} → ${text(v)}`] });
  }
  for (const [k, b] of before) if (!after.has(k)) rows.push({ kind: "removed", title: title(k), lines: [text(b)] });
  return rows;
}

const asSet = (xs: string[]) => new Map(xs.map((x) => [x, x]));

function RowList({ rows, empty }: { rows: Row[]; empty: string }) {
  if (!rows.length) return <p className="text-sm text-text-dim">{empty}</p>;
  return (
    <ul className="flex flex-col divide-y rounded-lg border">
      {rows.map((r, i) => (
        <li key={i} className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-start sm:gap-3">
          <span className="w-24 shrink-0"><Status {...MARK[r.kind]} /></span>
          <div className="min-w-0 text-sm">
            <p className="font-medium break-words">{r.title}</p>
            {r.lines.map((l, j) => <p key={j} className="font-mono text-xs break-words text-text-dim">{l}</p>)}
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Step-level diff of two skill versions plus fieldmap, gates and domain changes (docs/09 U4, U10).
 * Plain text; each change is icon + word + colour. `before = null` means a first version (everything added).
 */
export function SkillDiff({ before, after }: { before: SkillFilesView | null; after: SkillFilesView }) {
  const { rows: steps, same } = stepRows(before?.recipe.steps ?? [], after.recipe.steps);
  const fields = keyedRows(
    new Map(Object.entries(before?.fieldmap ?? {})), new Map(Object.entries(after.fieldmap)),
    (k) => `Field ${k}`,
    (f) => [`"${f.label}"`, f.role, f.required ? "required" : "optional", f.validator && `check ${f.validator}`].filter(Boolean).join(" · "),
  );
  const gateMap = (g: Gates) => new Map(g.map((x) => [`${x.kind}@${x.where.step_id}`, x]));
  const gates = keyedRows(gateMap(before?.gates ?? []), gateMap(after.gates), (k) => `Gate ${k.replace("@", " at step ")}`, (g) => `page ${g.where.page}`);
  const domains = keyedRows(asSet(before?.recipe.domains ?? []), asSet(after.recipe.domains), (d) => `Domain ${d}`, () => "site the skill visits");
  const branchMap = (r?: Recipe) => new Map((r?.branches ?? []).map((b) => [b.when, b.steps.join(", ")]));
  const branches = keyedRows(branchMap(before?.recipe), branchMap(after.recipe), (w) => `Branch when ${w}`, (s) => `steps ${s}`);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-dim">
        {before ? `Compared with the current version (${before.recipe.name}).` : "First version: everything is new."}
      </p>
      <section aria-label="Step changes" className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold">Steps</h4>
        <RowList rows={steps} empty="No step changes." />
        {same.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-text-dim">{same.length} unchanged {same.length === 1 ? "step" : "steps"}</summary>
            <ul className="mt-1 flex flex-col gap-0.5 pl-4">
              {same.map((s) => <li key={s.id} className="font-mono text-xs text-text-dim">{s.id} · {s.intent}</li>)}
            </ul>
          </details>
        )}
      </section>
      <section aria-label="Field changes" className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold">Fields (fieldmap)</h4>
        <RowList rows={fields} empty="No field changes." />
      </section>
      <section aria-label="Gate changes" className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold">Gates (you do these)</h4>
        <RowList rows={gates} empty="No gate changes." />
      </section>
      <section aria-label="Domain and branch changes" className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold">Domains and branches</h4>
        <RowList rows={[...domains, ...branches]} empty="No domain or branch changes." />
      </section>
    </div>
  );
}
