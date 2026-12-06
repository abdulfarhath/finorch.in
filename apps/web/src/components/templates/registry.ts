import { createElement, type ComponentType, type ReactElement } from "react";
import type { OnTemplateAction } from "./actions";
import { CATALOG, type CatalogEntry } from "./catalog";
import { OldCard } from "./renderers/orchestrator";
import { ErrorTemplate, FieldReview, MissingData, Result, RuleConfirm, RunProgress, YourTurn } from "./renderers/run";
import { TextWithMemory } from "./renderers/memory";
import { Plan } from "./renderers/plan";
import type { Template } from "./shared-shim";
import type { RendererProps } from "./ui";

/** Validates `data` with the stored schema and renders the card; null when invalid. */
type Render = (data: unknown, onAction: OnTemplateAction) => ReactElement | null;

export type TemplateEntry = CatalogEntry & { v: number; Renderer: ComponentType<never>; render: Render };

function bind<D>(v: number, entry: CatalogEntry<D>, Renderer: ComponentType<RendererProps<D>>): TemplateEntry {
  return {
    ...entry,
    v,
    Renderer: Renderer as ComponentType<never>,
    render: (data, onAction) => {
      const r = entry.data.safeParse(data);
      return r.success ? createElement(Renderer, { data: r.data, onAction }) : null;
    },
  };
}

const C = CATALOG;

/** Template id → { latest, versions: v → { v, ai, data, producers, Renderer, render } }. */
export const REGISTRY: Record<Template, { latest: number; versions: Record<number, TemplateEntry> }> = {
  // loop 9.4 / 9.6: only 8 cards are shown; old messages of the other kinds render as one line of text (OldCard).
  agent_suggest: { latest: 1, versions: { 1: bind(1, C.agent_suggest.versions[1], OldCard) } },
  agent_create: { latest: 1, versions: { 1: bind(1, C.agent_create.versions[1], OldCard) } },
  subagent_pick: { latest: 1, versions: { 1: bind(1, C.subagent_pick.versions[1], OldCard) } },
  teach: { latest: 1, versions: { 1: bind(1, C.teach.versions[1], OldCard) } },
  run_progress: { latest: 1, versions: { 1: bind(1, C.run_progress.versions[1], RunProgress) } },
  your_turn: { latest: 1, versions: { 1: bind(1, C.your_turn.versions[1], YourTurn) } },
  field_review: { latest: 1, versions: { 1: bind(1, C.field_review.versions[1], FieldReview) } },
  rule_confirm: { latest: 1, versions: { 1: bind(1, C.rule_confirm.versions[1], RuleConfirm) } },
  save_subagent: { latest: 1, versions: { 1: bind(1, C.save_subagent.versions[1], OldCard) } },
  result: { latest: 1, versions: { 1: bind(1, C.result.versions[1], Result) } },
  error: { latest: 1, versions: { 1: bind(1, C.error.versions[1], ErrorTemplate) } },
  missing_data: { latest: 1, versions: { 1: bind(1, C.missing_data.versions[1], MissingData) } },
  table: { latest: 1, versions: { 1: bind(1, C.table.versions[1], OldCard) } },
  chart: { latest: 1, versions: { 1: bind(1, C.chart.versions[1], OldCard) } },
  compare: { latest: 1, versions: { 1: bind(1, C.compare.versions[1], OldCard) } },
  file_card: { latest: 1, versions: { 1: bind(1, C.file_card.versions[1], OldCard) } },
  text: { latest: 1, versions: { 1: bind(1, C.text.versions[1], TextWithMemory) } },
  plan: { latest: 1, versions: { 1: bind(1, C.plan.versions[1], Plan) } },
};
