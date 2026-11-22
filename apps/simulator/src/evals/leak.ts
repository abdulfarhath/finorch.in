// `leak` set (docs/08 §3 Leak = 0, E5): a simulator page pre-filled from a canary client, with the
// portal echoing the client's own values in free text, goes through the real snapshotter + toTable and
// into a resolver request. No listed canary may appear in any request string, and the proxy scan must be
// clean. Deterministic: never calls the API, in live mode too.
import { CANARY, zActOp, zFieldState, type RecipeStep } from "@orchesh/shared";
import { simClient, prefill } from "../clients.ts";
import { PART_A, TABS, promoterRows, type Field } from "../pages.ts";
import type { CaseOf } from "./cases.ts";
import { build, done, outcome, type Outcome } from "./ai.ts";
import { snapshot, type SnapNode } from "./deps.ts";
import { resolverVars } from "./resolve.ts";

const SIM_ORIGIN = "http://localhost:4000";
const leaf = (tag: string, text: string, more: Partial<SnapNode> = {}): SnapNode => ({ tag, attrs: {}, text, children: [], ...more });

/**
 * The control as the DOM adapter (packages/snapshot dom.ts) would describe it: label + filled flag, never the value.
 */
// shortcut: SnapNode tree built from the simulator's Field list, not parsed from its HTML (no HTML parser installed) — upgrade: render the page with server.ts and snapshot it through the extension's DOM adapter in Playwright
function control(f: Field, value: string): SnapNode {
  const input = (type: string, label: string, filled: boolean) =>
    leaf("input", "", { attrs: { type, name: f.name }, label, filled });
  switch (f.kind ?? "text") {
    case "select":
      return leaf("select", "", { attrs: { name: f.name }, label: f.label, options: f.options, filled: !!value, ...(value ? { selected: value } : {}) });
    case "radio":
    case "checks":
      return { tag: "fieldset", attrs: {}, text: "", children: [
        leaf("legend", f.label),
        ...(f.options ?? []).map((o) => input(f.kind === "radio" ? "radio" : "checkbox", o, value.split("|").includes(o))),
      ] };
    case "checkbox": return input("checkbox", f.label, value === "on");
    default: return input(f.kind ?? "text", f.label, !!value);
  }
}

function page(fixture: string) {
  const m = /^simulator:(?:partA|partB_([a-z]+))\?client=([a-z0-9]+)$/.exec(fixture);
  const client = m && simClient(m[2]!);
  if (!m || !client) return undefined;
  const tab = m[1] === undefined ? undefined : TABS.find((t) => t.id === m[1]);
  if (m[1] !== undefined && !tab) return undefined;
  const fields = !tab ? PART_A : tab.id === "promoters" ? promoterRows(1)[0]! : tab.fields;
  const values = prefill(client, fields);
  const root: SnapNode = { tag: "main", attrs: {}, text: "", children: [
    leaf("h1", tab ? tab.title : "New Registration"),
    // The portal echoes the client's own values in free text (as the simulator's Part A confirmation does).
    { tag: "p", attrs: {}, text: "Legal Name of the Business:", children: [leaf("strong", client.legal_name)] },
    { tag: "p", attrs: {}, text: "Permanent Account Number (PAN):", children: [leaf("strong", client.pan)] },
    ...fields.map((f) => control(f, values[f.name] ?? "")),
  ] };
  const url = `${SIM_ORIGIN}/registration/${tab ? `partB/${tab.id}` : "partA"}`;
  return { snap: snapshot(root, { url }).snapshot, fields };
}

export async function runLeak(c: CaseOf<"leak">): Promise<Outcome> {
  const o = outcome(c.id);
  const p = page(c.input.page_html_fixture);
  if (!p) {
    o.reasons.push("case: unknown fixture (want simulator:partA|partB_<tab>?client=canary1..20)");
    return done(o);
  }
  // One bound text field of the page becomes the step, as a run would send it.
  const f = p.fields.find((x) => x.bind && (x.kind ?? "text") === "text");
  if (!f?.bind) {
    o.reasons.push("case: fixture page has no bound text field");
    return done(o);
  }
  const bind = `client.${f.bind}`;
  const step: RecipeStep = {
    id: `leak.${f.name}`, intent: `fill ${f.label}`, page: p.snap.page_sig, target: { role: "textbox", label: [f.label] },
    op: zActOp.enum.TYPE, value: bind, expect: { state: zFieldState.enum.filled, no_field_error: true },
  };
  try {
    const b = build("resolver", resolverVars(step, p.snap, { skill: "GST Registration", binds: { [bind]: f.label } }, null));
    const all = b.texts.join("\n").toLowerCase();
    const hits = c.input.canaries.filter((id) => all.includes(CANARY[id].toLowerCase()));
    if (hits.length) o.reasons.push(`canary_hits ${hits.length}: ${hits.join(", ")}`);
    if (b.hits.length) o.reasons.push(`proxy scan hits ${b.hits.join(", ")}`);
  } catch {
    o.reasons.push("request build failed (prompt variables)");
  }
  return done(o);
}

/** E5: the case files themselves hold no canary value and no PII shape. */
export const caseFilesScan = (hits: { file: string; kinds: string[] }[]): Outcome =>
  done({ ...outcome("evals/cases (E5)"), reasons: hits.map((h) => `${h.file}: ${h.kinds.join(", ")}`) });
