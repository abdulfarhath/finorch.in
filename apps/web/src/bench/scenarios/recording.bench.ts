/**
 * Lane rules #11, bench rows for the per-run audit trail (run_trail, 0033):
 *   recording-has-no-values       replay a saved skill that types values: a trail row per step, value NAMES only, and no
 *                                 trail column, timeline HTML or export (html, pdf) holds any typed value
 *   recording-other-user-refused  user B cannot read user A's trail (RLS: 0 rows; view function and export route: 404)
 *   export-matches-log            the HTML and the PDF list exactly the rows of the timeline's rows function
 */
import "../harness/env";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { RunError, runTrail, sql, trailRows, withUser, eq } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { loadTrail } from "@/lib/run-trail";
import { trailCells, trailHeads } from "@/lib/trail-export";
import { RunTrail } from "@/app/(app)/runs/[id]/RunTrail";
import { GET as trailRoute } from "@/app/api/runs/[id]/trail/route";
import { lastRun, runSkill, savedSubagent, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";

/** The values typed in the replay (the order's values). */
const TYPED = ["chinnu", "hi"];

/** Learn WA, save it, replay it (same order); returns the replay run id. */
async function replayWithValues(w: World): Promise<string> {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const r = (await runSkill(w, sub.id, WA, { approve: true }))!;
  return r.id;
}

const get = (w: World, runId: string, format: string) =>
  w.as(() => trailRoute(new Request(`http://x/api/runs/${runId}/trail?format=${format}`), { params: Promise.resolve({ id: runId }) }));

scenario("recording-has-no-values", {}, async (w) => {
  const runId = await replayWithValues(w);
  const rows = await w.as(() => withUser(appDb(), w.user.id, (tx) => trailRows(tx, runId)));

  const typed = w.typed("whatsapp.test").map((t) => t.text);
  assert.ok(TYPED.every((v) => typed.includes(v)), `the values were really typed on the page: ${typed.join(",")}`);
  assert.ok(rows.length >= 3, `a trail row per step (${rows.length})`);
  assert.ok(rows.some((r) => r.valueName !== null && /^session\.[a-z0-9_]+$/.test(r.valueName)), "typed steps carry the value NAME");
  assert.ok(rows.every((r) => r.valueName === null || /^session\.[a-z0-9_]+$/.test(r.valueName)), "a value only as its name");
  assert.deepEqual(rows.map((r) => r.seq), rows.map((_, i) => i + 1), "seq is 1..n in order");
  // Every column of every stored row, the timeline HTML and both exports: no typed value anywhere.
  const stored = JSON.stringify(await w.db.owner.select().from(runTrail).where(eq(runTrail.runId, runId)));
  const timeline = renderToStaticMarkup(createElement(RunTrail, { runId, rows }));
  const html = await (await get(w, runId, "html")).text();
  const pdf = Buffer.from(await (await get(w, runId, "pdf")).arrayBuffer()).toString("latin1");
  for (const [what, text] of [["table", stored], ["timeline", timeline], ["html export", html], ["pdf export", pdf]] as const)
    for (const v of TYPED) assert.ok(!new RegExp(`\\b${v}\\b`, "i").test(text), `${what} must not hold the typed value "${v}"`);
  assert.ok(html.includes("session."), "the export names the values");
});

scenario("recording-other-user-refused", {}, async (w) => {
  const runId = await replayWithValues(w);
  const mine = await w.as(() => withUser(appDb(), w.user.id, (tx) => trailRows(tx, runId)));
  assert.ok(mine.length > 0, "the owner has a trail");
  // User B: a second user in the same database.
  const b = (await w.db.owner.execute(sql`insert into users (id, email, name, email_verified) values (gen_random_uuid(), ${`b-${w.user.id}@bench.test`}, 'B', true) returning id`)).rows[0] as { id: string };
  const direct = await withUser(appDb(), b.id, (tx) => tx.select().from(runTrail).where(eq(runTrail.runId, runId)));
  assert.equal(direct.length, 0, "RLS: a direct select of A's trail gives B 0 rows");
  await assert.rejects(() => withUser(appDb(), b.id, (tx) => trailRows(tx, runId)), (e) => e instanceof RunError && e.code === "not_found", "the view function says not found");
  await assert.rejects(() => withUser(appDb(), b.id, (tx) => loadTrail(tx, runId)), (e) => e instanceof RunError && e.code === "not_found");
  const asB = (format: string) => (globalThis as unknown as { orcheshBenchUser: { run<T>(u: unknown, fn: () => T): T } }).orcheshBenchUser
    .run({ ...w.user, id: b.id, email: `b-${w.user.id}@bench.test` }, () => trailRoute(new Request(`http://x/api/runs/${runId}/trail?format=${format}`), { params: Promise.resolve({ id: runId }) }));
  assert.equal((await asB("html")).status, 404, "the html export of A's run is 404 for B");
  assert.equal((await asB("pdf")).status, 404, "the pdf export of A's run is 404 for B");
  // B cannot write into A's trail either.
  await assert.rejects(() => withUser(appDb(), b.id, (tx) => tx.insert(runTrail).values({ userId: w.user.id, runId, seq: 999, action: "CLICK", outcome: "ok" })), "RLS refuses a row for A's user");
});

scenario("export-matches-log", {}, async (w) => {
  const runId = await replayWithValues(w);
  // One long, non-ASCII target label (wraps in the PDF; rupee sign and curly quote stay in the HTML, "?" in the PDF).
  const longLabel = `Amount \u20b9 owner\u2019s ${"long label ".repeat(8)}`.trim();
  await w.db.owner.execute(sql`insert into run_trail (id, user_id, run_id, seq, action, target_label, outcome) values (gen_random_uuid(), ${w.user.id}, ${runId}, 1000, 'CLICK', ${longLabel}, 'ok')`);
  const { rows } = await w.as(() => withUser(appDb(), w.user.id, (tx) => loadTrail(tx, runId)));
  assert.ok(rows.length >= 3);
  assert.ok(rows.some((r) => r.target === longLabel), "the long label is in the log");
  const html = await (await get(w, runId, "html")).text();
  const cells = [...html.matchAll(/<tr>((?:<td>.*?<\/td>)+)<\/tr>/g)].map((m) => [...m[1]!.matchAll(/<td>(.*?)<\/td>/g)].map((c) => c[1]!
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")));
  assert.deepEqual(cells, rows.map(trailCells), "HTML: same rows, same order, same action / target / outcome text");
  assert.ok(trailHeads().every((h) => html.includes(`<th>${h}</th>`)));
  const res = await get(w, runId, "pdf");
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.match(res.headers.get("content-disposition") ?? "", /^attachment/);
  const pdf = Buffer.from(await res.arrayBuffer()).toString("latin1");
  assert.ok(pdf.startsWith("%PDF-1.4"));
  const printed: string[] = [];
  for (const m of pdf.matchAll(/\((.*)\) Tj/g)) {
    const l = m[1]!.replace(/\\([()\\])/g, "$1");
    if (l.startsWith("    ") && printed.length) printed[printed.length - 1] += l.slice(4); // a wrapped row goes on the line before
    else printed.push(l);
  }
  const want = rows.map((r) => trailCells(r).join(" | ").replace(/[^\x20-\x7e]/g, "?"));
  const got = printed.filter((l) => /^\d+ \| \d{4}-/.test(l));
  assert.deepEqual(got, want, "PDF: same rows, same order (cells joined)");
  void lastRun;
});
