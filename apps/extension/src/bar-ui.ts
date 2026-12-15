/**
 * Panel features 5 and 6, the side panel's DOM part (sidepanel.ts calls it; the views are pure: progress.ts and
 * turnView below). The checklist: a thin bar, "X of Y steps", "Updated <time>", "Waiting for you" and one row per
 * item (tick, spinner, grey circle, the user's dot, red cross with its reason). The "Your turn: <step>" card with its
 * Take control button. Text only (textContent): never markup from a frame, never a value.
 */
import { TAKE_CONTROL_TERMS, turnStep } from "@orchesh/shared";
import type { GateView } from "./gate-ui.ts";
import { STEP_MARK } from "./panel-view.ts";
import type { BarView } from "./progress.ts";

/** The "Your turn" card of a gate (null: none). An approve gate is a question, not the user's step: no card. */
export function turnView(g: GateView | undefined): { title: string } | null {
  if (!g || (g.approveId && !g.guard)) return null;
  const step = g.guard === "declaration" ? "Tick the declaration" : g.guard === "nav" ? "Open the next page" : turnStep({ kind: g.kind });
  return { title: TAKE_CONTROL_TERMS.yourTurn(step) };
}

export type BarEls = {
  bar: HTMLElement; count: HTMLElement; updated: HTMLElement; meter: HTMLElement; fill: HTMLElement;
  waiting: HTMLElement; list: HTMLUListElement;
};

/** Draw the checklist (hidden when `v` is null). */
export function renderBar(els: BarEls, v: BarView | null): void {
  els.bar.hidden = !v;
  if (!v) return els.list.replaceChildren();
  els.count.textContent = v.count;
  els.updated.textContent = v.updated ?? "";
  els.updated.hidden = !v.updated;
  els.waiting.textContent = v.waiting ?? "";
  els.waiting.hidden = !v.waiting;
  els.meter.setAttribute("aria-valuemax", String(v.total));
  els.meter.setAttribute("aria-valuenow", String(v.done));
  els.meter.setAttribute("aria-valuetext", v.count);
  els.fill.style.width = `${v.total ? Math.round((v.done / v.total) * 100) : 0}%`;
  els.list.replaceChildren(...v.rows.map((r) => {
    const li = document.createElement("li");
    li.className = `xp-step is-${r.state}`;
    const mark = document.createElement("span");
    mark.className = "xp-step__mark";
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = STEP_MARK[r.state].mark;
    const text = document.createElement("span");
    text.className = "xp-step__text";
    text.textContent = r.text;
    text.title = r.text;
    const sr = document.createElement("span");
    sr.className = "sr-only";
    sr.textContent = `, ${r.word}`;
    li.append(mark, text, sr);
    if (r.why) {
      const why = document.createElement("span");
      why.className = "xp-step__why";
      why.textContent = r.why;
      li.append(why);
    }
    return li;
  }));
}
