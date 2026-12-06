import { SKILL_MSG_TERMS } from "@orchesh/shared";
import { Minus, PenLine, Plus } from "lucide-react";
import type { Fieldmap, Gates, Recipe, RecipeStep } from "@orchesh/shared";
import { Status } from "@/app/(app)/settings/Status";

/** The three files of a skill version (A-37). Structure only: no values. */
interface SkillFilesView {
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
  if (s.gate != null) return `your turn: ${s.gate} · page ${s.page}`;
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
  if (!rows.length) return <p className="note">{empty}</p>;
  return (
    <ul className="well rows diff-rows">
      {rows.map((r, i) => (
        <li key={i}>
          <span className="diff-mark"><Status {...MARK[r.kind]} /></span>
          <div className="row-text">
            <p className="row-title">{r.title}</p>
            {r.lines.map((l, j) => <p key={j} className="diff-line">{l}</p>)}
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
  const gates = keyedRows(gateMap(before?.gates ?? []), gateMap(after.gates), (k) => `Your turn: ${k.replace("@", " at step ")}`, (g) => `page ${g.where.page}`);
  const domains = keyedRows(asSet(before?.recipe.domains ?? []), asSet(after.recipe.domains), (d) => `Domain ${d}`, () => SKILL_MSG_TERMS.siteVisited);
  const branchMap = (r?: Recipe) => new Map((r?.branches ?? []).map((b) => [b.when, b.steps.join(", ")]));
  const branches = keyedRows(branchMap(before?.recipe), branchMap(after.recipe), (w) => `Branch when ${w}`, (s) => `steps ${s}`);

  return (
    <div className="form-col">
      <p className="note">
        {before ? `Compared with the saved copy (${before.recipe.name}).` : "First saved copy: everything is new."}
      </p>
      <section aria-label="Step changes" className="form-col form-col--tight">
        <h4 className="row-title">Steps</h4>
        <RowList rows={steps} empty="No step changes." />
        {same.length > 0 && (
          <details className="diff-same">
            <summary>{same.length} unchanged {same.length === 1 ? "step" : "steps"}</summary>
            <ul>
              {same.map((s) => <li key={s.id} className="diff-line">{s.id} · {s.intent}</li>)}
            </ul>
          </details>
        )}
      </section>
      <section aria-label="Field changes" className="form-col form-col--tight">
        <h4 className="row-title">Fields (fieldmap)</h4>
        <RowList rows={fields} empty="No field changes." />
      </section>
      <section aria-label="Your turn step changes" className="form-col form-col--tight">
        <h4 className="row-title">Your turn steps</h4>
        <RowList rows={gates} empty="No change to your turn steps." />
      </section>
      <section aria-label="Domain and branch changes" className="form-col form-col--tight">
        <h4 className="row-title">Domains and branches</h4>
        <RowList rows={[...domains, ...branches]} empty="No domain or branch changes." />
      </section>
    </div>
  );
}
