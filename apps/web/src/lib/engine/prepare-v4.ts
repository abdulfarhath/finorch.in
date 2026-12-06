/**
 * CORE2-3 follow-up: Prepare (and a WAIT step) on a format 4 recipe. The human does the steps; code ticks a step when
 * it sees it done. A format 4 target is a template ("{contact}"): the label rules look for the literal "{contact}" and
 * never find it. Here the template is filled from the run's values by code, by text hash (the filled text is never
 * built, so nothing holds the value), with the same strict match and page check as the replay (RC-2, RC-5, RC-6).
 * Pure: the caller reads the hashes (`paramHashes`) once per look.
 */
import { fingerprint, nameMatches, strictMatch, type ParamHashes } from "@orchesh/resolver";
import { paramsIn, type RecipeStep } from "@orchesh/shared";
import type { Snapshot } from "@orchesh/snapshot";
import { v4Check, type V4 } from "./replay-v4";

/** True when a label on the page reads as `template`, its `{param}`s being this run's values (by hash). */
const onPage = (snap: Snapshot, template: string, hashes: ParamHashes, role?: string) =>
  snap.els.some((e) => !e.secret && (role === undefined || e.role === role) && nameMatches(template, e.label, hashes));

/**
 * Did the human do this format 4 step? The step's target is found by the strict match (its `{param}` name filled by
 * hash), then the replay's check holds on the page now (a field filled; a click whose step names the page after it:
 * that page is up). A `{param}` header the step opens (`post.header`) and a `{param}` visible label must be on the page.
 */
export function v4HumanDone(v4: V4, host: string | undefined, hashes: ParamHashes): (step: RecipeStep, snap: Snapshot) => boolean {
  const check = v4Check(v4, () => host);
  return (step, snap) => {
    if (!step.expect && !step.post) return false;
    const el = step.target ? strictMatch(step, snap, hashes).el : undefined;
    // A click that leads to a named page may take its target off the page (a list that closes): the page decides then.
    const leads = typeof step.post?.page === "string" && !!v4.pages[step.post.page];
    if (step.target && !el && !leads) return false;
    const label = step.expect?.visible_label;
    const templated = label !== undefined && paramsIn(label).length > 0;
    const s = templated ? { ...step, expect: { ...step.expect, visible_label: undefined } } : step;
    const fp = el && fingerprint(snap, el);
    if (!check(s, snap, fp).ok) return false;
    if (templated && !onPage(snap, label, hashes)) return false;
    const header = step.post?.header;
    if (typeof header === "string" && paramsIn(header).length && !onPage(snap, header, hashes, "heading")) return false;
    return true;
  };
}
