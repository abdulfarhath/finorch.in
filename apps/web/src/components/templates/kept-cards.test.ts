/**
 * loop 9.6 (brief 2.5): cards down to 8. Old messages of a removed kind render as plain text, the AI's card schema
 * cannot pick a removed kind, and the result card of a learning run carries the name field and [Save].
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AI_CONTEXT, aiCardSchema, KEPT_CARDS, REMOVED_CARDS } from "./catalog";
import { REGISTRY } from "./registry";

const noop = () => {};
const ID = "00000000-0000-4000-8000-000000000001";

test("an old message with `table` renders as text, not a table", () => {
  const data = {
    title: "Sample runs (fake)",
    columns: [{ key: "run", label: "run", kind: "text" }],
    rows: [{ run: "run 0001" }],
  };
  const html = renderToStaticMarkup(REGISTRY.table.versions[1]!.render(data, noop)!);
  assert.doesNotMatch(html, /<table/);
  assert.doesNotMatch(html, /<button/);
  assert.match(html, /Sample runs \(fake\)/);
});

test("every removed kind renders as plain text with no button", () => {
  const samples: Record<string, unknown> = {
    chart: { title: "Tokens (fake)", kind: "bar", query: "tokens_by_day", range: "7d" },
    compare: { title: "Pick one (fake)", options: [{ name: "a", points: [] }, { name: "b", points: [] }] },
    file_card: { fileId: ID },
    teach: { taskText: "file sample return" },
    save_subagent: { draftSkillId: ID, name: "Sample", description: "3 steps", placement: [{ agentId: ID, score: 1 }] },
  };
  for (const [t, data] of Object.entries(samples)) {
    const node = REGISTRY[t as keyof typeof REGISTRY].versions[1]!.render(data, noop);
    assert.ok(node, `${t} renders`);
    const html = renderToStaticMarkup(node);
    assert.doesNotMatch(html, /<(button|table|svg|input)/, t);
  }
});

test("the AI card schema rejects `chart` and every removed kind in both contexts", () => {
  for (const ctx of ["orchestrator", "run"] as const) {
    const s = aiCardSchema(AI_CONTEXT[ctx]);
    const chart = { t: "chart", v: 1, data: { title: "x", kind: "bar", query: "tokens_by_day", range: "7d" } };
    assert.equal(s.safeParse(chart).success, false, `${ctx} accepts chart`);
    for (const t of REMOVED_CARDS) assert.ok(!AI_CONTEXT[ctx].includes(t), `${ctx} allows ${t}`);
  }
  // M12 J2: + `plan` (the live plan list); code only, so no AI context offers it.
  assert.deepEqual([...KEPT_CARDS].sort(), [
    "error", "field_review", "missing_data", "plan", "result", "rule_confirm", "run_progress", "text", "your_turn",
  ]);
  for (const ctx of ["orchestrator", "run"] as const) assert.ok(!AI_CONTEXT[ctx].includes("plan"));
});

test("the result card of a learning run has the name field and [Save]", () => {
  const data = { runId: ID, summary: "Learned 3 steps.", save: { draftSkillId: ID, name: "Sample return", agentId: ID } };
  const html = renderToStaticMarkup(REGISTRY.result.versions[1]!.render(data, noop)!);
  assert.match(html, /<input[^>]*value="Sample return"/);
  assert.match(html, />save<\/button>|>Save<\/button>/i);
  const plain = renderToStaticMarkup(REGISTRY.result.versions[1]!.render({ runId: ID, summary: "Done." }, noop)!);
  assert.doesNotMatch(plain, /<input/);
});
