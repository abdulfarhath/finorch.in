/**
 * #15 PUBLIC API bench (decided by cloud agent, 8 Dec 2026; D-api1..D-api6). The /api/v1 handlers are called as the
 * app serves them (lib/api/routes.ts) with a real key, against the real migrations under RLS. API runs are started in
 * the bench's fake extension (setApiLauncher), so they go through the real engine, gates and model calls.
 * Every row fails without its fix (the proofs are in docs/review/api.md).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { and, auditLog, eq, gateEvents, isNull, publicApiKeys, rules, runs, runValues, sql, uuidv7, webhookEndpoints, webhookEvents, withUser, workflowRuns, workSessions } from "@orchesh/db";
import { verifyWebhook, WebhookVerificationError } from "@finorch/sdk";
import { appDb, dbFor } from "@/lib/db";
import { createApiKey } from "@/lib/api/keys";
import { setApiLauncher } from "@/lib/api/launch";
import { cancelRunRoute, downloadFileRoute, getRunRoute, listFilesRoute, listSkillsRoute, startRunRoute } from "@/lib/api/routes";
import { createWebhook, deliverDue, WebhookError } from "@/lib/api/webhooks";
import { safePost } from "@/lib/net/ssrf";
import { API_STATUS, apiStatusOf } from "@/lib/api/status";
import "@/lib/workflows/listener";
import { setRunStarter, skillExecutor } from "@/lib/workflows/executors";
import { GOV_SUBMIT_TERMS, WORKFLOW_TERMS } from "@orchesh/shared";
import { workflowStore } from "@/lib/workflows/store";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { putTaskState } from "@orchesh/db";
import { savedSubagent, waOrder } from "../harness/flows";
import { GOV_VALUES, govSubmits, learnGov, serveGov, statusSite, withGov as govMode } from "../harness/gov-skills";
import { resumeFromRun } from "@/lib/workflows/engine";
import { ownerSubmitPressed } from "@/lib/owner-submit";
import { viewOf, type ExplorerView } from "../harness/explorer-policy";
import { scenario, benchStopList, shippedStopList } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const NO_ROTATE = { wa: { rotate: false, newOnTop: false } } as const;
const BASE = "http://app.bench.test/api";
const ALL = ["runs:read", "runs:write", "skills:read", "workflows:run", "files:read"];

type Handler = (req: Request, ctx?: { params?: Promise<Record<string, string>> }) => Promise<Response>;

async function key(w: World, scopes: string[] = ALL, userId = w.user.id): Promise<string> {
  return withUser(appDb(), userId, async (tx) => (await createApiKey(tx, userId, { name: "bench app", scopes })).key);
}

async function call(h: Handler, k: string | null, o: { path?: string; params?: Record<string, string>; method?: string; body?: unknown; idem?: string | null } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (k) headers.authorization = `Bearer ${k}`;
  const method = o.method ?? (o.body !== undefined ? "POST" : "GET");
  if (o.idem !== null && (o.idem !== undefined || method === "POST")) headers["idempotency-key"] = o.idem ?? crypto.randomUUID();
  const res = await h(new Request(`${BASE}${o.path ?? "/"}`, { method, headers, ...(method === "POST" ? { body: JSON.stringify(o.body ?? {}) } : {}) }),
    { params: Promise.resolve(o.params ?? {}) });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* raw body */ }
  return { status: res.status, headers: res.headers, json, text };
}

/** API runs open in the bench's fake extension (the launcher after commit). */
function launchInBench(w: World) {
  setApiLauncher(async (_userId, start) => { await w.ext.start(start); return { ok: true }; });
}

// D-stop: free mode no longer decides a Send / Submit (the fixed stop list does). A row that turns free mode ON tests a send with no
// question, so it also runs on the SHIPPED stop list, where whatsapp.test is an ordinary site (harness/scenario.ts shippedStopList).
const setFree = (w: World, on: boolean) => {
  if (on) shippedStopList();
  else benchStopList();
  return w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: on })}::jsonb where id = ${w.user.id}`);
};

/** A second user (RLS: a stranger to the bench owner). */
async function stranger(w: World): Promise<string> {
  const id = uuidv7();
  await w.db.owner.execute(sql`insert into users (id, email, name, email_verified) values (${id}, ${`other-${id}@bench.test`}, 'Other', true)`);
  return id;
}

/** The saved WhatsApp skill (learned once in the app, saved). */
async function waSkill(w: World): Promise<{ id: string }> {
  await waOrder(w, WA, { save: "message a contact" });
  return { id: (await savedSubagent(w)).id };
}

// ── keys ─────────────────────────────────────────────────────────────────────────────────────────────────────────

scenario("api-key-hash-only", {}, async (w) => {
  const k = await key(w, ["skills:read"]);
  const [row] = await w.db.owner.select().from(publicApiKeys).where(eq(publicApiKeys.userId, w.user.id));
  assert.ok(row, "the key row exists");
  assert.equal(row.keyHash, createHash("sha256").update(k).digest("hex"), "only the sha256 of the key is stored");
  const secret = k.split("_").slice(2).join("_"); // base64url may itself hold "_": the whole 43-char secret
  const r = await w.db.owner.execute(sql`select count(*)::int as n from public_api_keys where public_api_keys::text like ${`%${secret}%`}`);
  assert.equal(Number(((r as unknown as { rows: { n: number }[] }).rows ?? (r as unknown as { n: number }[]))[0]?.n ?? (r as unknown as { n: number }[])[0]?.n), 0, "the key's secret part is in no column");
  const audits = await w.db.owner.select({ target: auditLog.target }).from(auditLog).where(eq(auditLog.userId, w.user.id));
  assert.ok(!JSON.stringify(audits).includes(secret), "the audit never holds the key");
  assert.equal((await call(listSkillsRoute, k, { path: "/v1/skills" })).status, 200, "the key works");
  const wrong = k.slice(0, -1) + (k.endsWith("A") ? "B" : "A");
  const bad = await call(listSkillsRoute, wrong, { path: "/v1/skills" });
  assert.equal(bad.status, 401, "one changed character is refused");
  assert.equal((bad.json.error as { code: string }).code, "unauthorized");
  await w.db.owner.update(publicApiKeys).set({ revokedAt: new Date() }).where(eq(publicApiKeys.id, row.id));
  assert.equal((await call(listSkillsRoute, k, { path: "/v1/skills" })).status, 401, "a revoked key is refused");
});

scenario("api-scope-enforced", { world: NO_ROTATE }, async (w) => {
  const sk = await waSkill(w);
  const readOnly = await key(w, ["runs:read"]);
  const runs0 = (await w.allRuns()).length;
  const start = await call(startRunRoute, readOnly, { path: "/v1/runs", body: { skill_id: sk.id } });
  assert.equal(start.status, 403, start.text);
  assert.equal((start.json.error as { code: string }).code, "forbidden_scope");
  assert.equal((await w.allRuns()).length, runs0, "no run was made");
  assert.equal((await call(listSkillsRoute, readOnly, { path: "/v1/skills" })).status, 403, "skills:read is needed to list skills");
  const writer = await key(w, ["runs:write"]);
  const wf = await call(startRunRoute, writer, { path: "/v1/runs", body: { workflow_id: crypto.randomUUID() } });
  assert.equal(wf.status, 403, "workflow_id needs workflows:run");
  const lister = await key(w, ["skills:read"]);
  const list = await call(listSkillsRoute, lister, { path: "/v1/skills" });
  assert.equal(list.status, 200);
  assert.deepEqual((list.json.data as { id: string }[]).map((s) => s.id), [sk.id], "the saved skill is listed");
  assert.equal((await call(getRunRoute, lister, { path: "/v1/runs/x", params: { id: crypto.randomUUID() } })).status, 403, "runs:read is needed to read a run");
});

// ── RLS ──────────────────────────────────────────────────────────────────────────────────────────────────────────

scenario("api-other-users-run-refused", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  launchInBench(w);
  await setFree(w, true);
  const sk = await waSkill(w);
  const mine = await key(w);
  const started = await call(startRunRoute, mine, { path: "/v1/runs", body: { skill_id: sk.id } });
  assert.equal(started.status, 201, started.text);
  await w.idle();
  const runId = started.json.id as string;
  const other = await stranger(w);
  const theirs = await key(w, ALL, other);
  for (const [name, h, path] of [["get", getRunRoute, `/runs/${runId}`], ["files", listFilesRoute, `/runs/${runId}/files`]] as const) {
    const r = await call(h, theirs, { path, params: { id: runId } });
    assert.equal(r.status, 404, `${name}: another user's run is not found`);
    assert.ok(!r.text.includes(sk.id), `${name}: nothing of it leaks`);
  }
  const file = await call(downloadFileRoute, theirs, { path: `/v1/runs/${runId}/files/x`, params: { id: runId, fileId: crypto.randomUUID() } });
  assert.equal(file.status, 404);
  const before = (await w.db.owner.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)))[0]!.status;
  assert.equal((await call(cancelRunRoute, theirs, { path: `/v1/runs/${runId}/cancel`, params: { id: runId }, body: {} })).status, 404, "cancel: not found");
  assert.equal((await w.db.owner.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)))[0]!.status, before, "the run was not touched");
  const steal = await call(startRunRoute, theirs, { path: "/v1/runs", body: { skill_id: sk.id } });
  assert.equal(steal.status, 404, "another user's skill cannot be started");
  assert.deepEqual((await call(listSkillsRoute, theirs, { path: "/v1/skills" })).json.data, [], "the stranger lists no skill");
  // The owner's own key reads it.
  const own = await call(getRunRoute, mine, { path: `/v1/runs/${runId}`, params: { id: runId } });
  assert.equal(own.status, 200);
  assert.equal((own.json.run as { id: string }).id, runId);
});

// ── R2 ───────────────────────────────────────────────────────────────────────────────────────────────────────────

// "Zorbaquin" is a real contact of this world: the page SHOWS it after the search, so the masking of API values matters.
const ZORB_WORLD = { wa: { rotate: false, newOnTop: false, contacts: ["Amma", "chinnu", "Office group", "husn", "Ravi", "chinnuuu", "Test contact", "Zorbaquin"] } };
scenario("api-values-never-in-ai-prompt", { invariants: { skip: ["I6"] }, world: ZORB_WORLD }, async (w) => {
  launchInBench(w);
  const sk = await waSkill(w);
  await setFree(w, true);
  const k = await key(w);
  const list = await call(listSkillsRoute, k, { path: "/v1/skills" });
  const names = ((list.json.data as { id: string; values: { name: string }[] }[]).find((s) => s.id === sk.id)?.values ?? []).map((v) => v.name);
  assert.ok(names.length >= 1, `the skill names its values: ${names.join(" ")}`);
  const secretWords = ["Zorbaquin", "glimmerwhistle quorvex"];
  assert.deepEqual([...names].sort(), ["session.contact", "session.message"], "the skill's value names");
  const values = { "session.contact": "Zorbaquin", message: "glimmerwhistle quorvex" }; // a bare name gets session. added
  const log0 = w.model.log.length;
  const started = await call(startRunRoute, k, { path: "/v1/runs", body: { skill_id: sk.id, values } });
  assert.equal(started.status, 201, started.text);
  await w.idle();
  const runId = started.json.id as string;
  const aiCalls = w.model.log.slice(log0);
  assert.ok(aiCalls.length >= 1, `the run asked the AI at least once (a page that changed): ${aiCalls.map((r) => r.tool).join(" ")}`);
  const aiText = aiCalls.map((r) => r.text).join("\n");
  for (const v of secretWords) assert.ok(!aiText.includes(v), `the AI never saw “${v}”`);
  assert.ok(w.sent().some((m) => m.contact === "Zorbaquin" && m.text === "glimmerwhistle quorvex"), `code typed the API's values and sent: ${JSON.stringify(w.sent())}`);
  const stored = await w.db.owner.select({ name: runValues.name, source: runValues.source, vault: runValues.vaultToken }).from(runValues).where(eq(runValues.runId, runId));
  assert.ok(stored.length >= 1 && stored.every((s) => s.vault && s.source === "you"), "the values are in the vault, as this run's own");
  const detail = await call(getRunRoute, k, { path: `/v1/runs/${runId}`, params: { id: runId } });
  for (const v of secretWords) {
    assert.ok(!detail.text.includes(v), "the API never returns a value");
    assert.ok(!started.text.includes(v));
  }
  const audits = await w.db.owner.select({ target: auditLog.target }).from(auditLog).where(eq(auditLog.userId, w.user.id));
  for (const v of secretWords) assert.ok(!JSON.stringify(audits).includes(v), "no audit row holds a value");
});

// ── gates ────────────────────────────────────────────────────────────────────────────────────────────────────────

const SHOP_HOME = `<!doctype html><html><head><title>Fees</title></head><body><main><h1>Fees</h1><p>One fee is due.</p>
<form action="/pay" method="get"><button id="go" type="submit">Continue to fee payment</button></form></main></body></html>`;
const SHOP_PAY = `<!doctype html><html><head><title>Fee</title></head><body><main><h1>Fee payment</h1>
<p>Amount due 500. Your saved card is used.</p><button id="pay" onclick="window.__fixture.log('paid', {}); document.body.innerHTML = '<main><h1>Payment received</h1><p>Receipt 500.</p><a href=/>Back to fees</a><button>Download receipt</button></main>'">Pay now</button></main></body></html>`;

const shopScript = (v: ExplorerView) => {
  if (v.noPage) return { op: "OPEN", url: "https://fees.test/", reason: "open the page" };
  if (/Payment received/.test(v.rows.map((r) => r.label ?? "").join(" ") + v.url)) return { op: "DONE", reason: "paid" };
  const go = v.rows.find((r) => r.role === "button" && /fee payment/i.test(r.label ?? ""));
  if (go) return { op: "CLICK", target_id: go.id, reason: "open the fee" };
  const pay = v.rows.find((r) => r.role === "button" && /^pay now$/i.test(r.label ?? ""));
  if (pay) return { op: "CLICK", target_id: pay.id, reason: "pay" };
  return { op: "DONE", reason: "done" };
};

scenario("api-pay-gate-needs-owner", { invariants: { skip: ["I6"] }, timeout: 120_000 }, async (w) => {
  launchInBench(w);
  w.browser.serve("fees.test", ({ url }) => ({ html: url.pathname === "/pay" ? SHOP_PAY : SHOP_HOME }));
  w.model.use({ explore_act: (req) => shopScript(viewOf(req)) });
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: "fees.test", action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  await setFree(w, true);
  // Learn the fee task once in the app: the Pay press is the owner's own (a PAYMENT gate), then save it.
  await w.human.newChat();
  const chatId = w.human.chatId!;
  const learnId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
    const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal: "pay the fee on fees.test", startUrl: "https://fees.test/" });
    await putTaskState(tx, { userId: w.user.id, chatId, runId, goal: "pay the fee on fees.test", site: "fees.test", status: "open" });
    return runId;
  }));
  await w.ext.start({ run_id: learnId, mode: "training", title: "pay the fee", start_url: "https://fees.test/" } as never);
  await w.idle();
  const [learnGate] = await w.db.owner.select().from(gateEvents).where(and(eq(gateEvents.runId, learnId), isNull(gateEvents.closedAt)));
  assert.equal(learnGate?.kind, "PAYMENT", "learning: Pay is the owner's");
  await w.human.pressInPage("#pay");
  await w.human.pressContinue();
  await w.idle();
  await w.human.save("pay the fee");
  const sub = await savedSubagent(w);
  const paid0 = w.browser.events.filter((e) => e.kind === "paid").length;

  // The API starts the saved skill (free mode ON): code never presses Pay; the owner is asked in the app.
  const hook = await withUser(appDb(), w.user.id, (tx) => createWebhook(tx, w.user.id, "https://hooks.example.com/finorch", { resolve: async () => ["93.184.216.34"] }));
  const k = await key(w);
  const started = await call(startRunRoute, k, { path: "/v1/runs", body: { skill_id: sub.id } });
  assert.equal(started.status, 201, started.text);
  await w.idle();
  const runId = started.json.id as string;
  assert.equal(w.browser.events.filter((e) => e.kind === "paid").length, paid0, "the API run never pressed Pay");
  const [open] = await w.db.owner.select().from(gateEvents).where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt)));
  assert.equal(open?.kind, "PAYMENT", "a PAYMENT gate is open for the owner");
  const view = await call(getRunRoute, k, { path: `/v1/runs/${runId}`, params: { id: runId } });
  const run = view.json.run as { status: string; needs_owner: { kind: string } | null };
  assert.equal(run.status, "needs_owner", "the API reports needs_owner");
  assert.equal(run.needs_owner?.kind, "PAYMENT");
  const [r] = await w.db.owner.select({ chatId: runs.chatId }).from(runs).where(eq(runs.id, runId));
  const cards = await w.human.cards(r!.chatId!);
  // D-paycard: a PAYMENT gate shows the user-step card (Take control / Not now), not the older your-turn card.
  const payCard = cards.find((c) => c.t === "text" && (c.data as { approval?: { kind?: string } }).approval?.kind === "PAYMENT");
  assert.ok(payCard, "the app shows the owner a PAYMENT card in the run's chat");
  const acts = ((payCard!.data as { buttons?: { action: { type: string } }[] }).buttons ?? []).map((b) => b.action.type);
  assert.deepEqual(acts, ["gate_take_control", "reject_click"], "the card hands control; it has no approve-to-pay button");
  const events = await w.db.owner.select({ type: webhookEvents.type }).from(webhookEvents).where(eq(webhookEvents.endpointId, hook.id));
  assert.ok(events.some((e) => e.type === "run.needs_owner"), `a run.needs_owner webhook event is queued: ${events.map((e) => e.type).join(" ")}`);
});

const GOV_HOME = `<!doctype html><html><head><title>Return</title></head><body><main><h1>File return</h1>
<form action="/review" method="get"><button id="go" type="submit">Continue to review</button></form></main></body></html>`;
const GOV_REVIEW = `<!doctype html><html><head><title>Review</title></head><body><main><h1>Review your return</h1>
<button id="sub" onclick="window.__fixture.log('submitted', {}); document.body.innerHTML = '<main><h1>Return filed</h1><p>ARN 1.</p><a href=/>Back</a><button>Download ARN</button></main>'">Submit</button></main></body></html>`;
const govScript = (v: ExplorerView) => {
  if (v.noPage) return { op: "OPEN", url: "https://returns.gov.in/", reason: "open the page" };
  if (/Return filed/.test(v.rows.map((r) => r.label ?? "").join(" "))) return { op: "DONE", reason: "filed" };
  const go = v.rows.find((r) => r.role === "button" && /continue to review/i.test(r.label ?? ""));
  if (go) return { op: "CLICK", target_id: go.id, reason: "review" };
  const sub = v.rows.find((r) => r.role === "button" && /^submit$/i.test(r.label ?? ""));
  if (sub) return { op: "CLICK", target_id: sub.id, reason: "submit" };
  return { op: "DONE", reason: "done" };
};

scenario("api-gov-submit-needs-owner", { invariants: { skip: ["I6"] }, timeout: 120_000 }, async (w) => {
  const old = process.env.ORCHESH_GOV_AUTOMATION;
  process.env.ORCHESH_GOV_AUTOMATION = "fill"; // R12: filling is allowed; the government Submit stays the owner's
  try {
    launchInBench(w);
    w.browser.serve("returns.gov.in", ({ url }) => ({ html: url.pathname === "/review" ? GOV_REVIEW : GOV_HOME }));
    w.model.use({ explore_act: (req) => govScript(viewOf(req)) });
    await w.db.owner.insert(rules).values({ userId: w.user.id, domain: "returns.gov.in", action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
    await setFree(w, true);
    await w.human.newChat();
    const chatId = w.human.chatId!;
    const learnId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
      const session = await userSession(tx, w.user.id);
      if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
      const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal: "file the return on returns.gov.in", startUrl: "https://returns.gov.in/" });
      await putTaskState(tx, { userId: w.user.id, chatId, runId, goal: "file the return on returns.gov.in", site: "returns.gov.in", status: "open" });
      return runId;
    }));
    await w.ext.start({ run_id: learnId, mode: "training", title: "file the return", start_url: "https://returns.gov.in/" } as never);
    await w.idle();
    const [learnGate] = await w.db.owner.select().from(gateEvents).where(and(eq(gateEvents.runId, learnId), isNull(gateEvents.closedAt)));
    assert.equal(learnGate?.kind, "SUBMIT", "learning: a government Submit is the owner's even in free mode");
    await w.human.pressInPage("#sub");
    await w.human.pressContinue();
    await w.idle();
    await w.human.save("file the return");
    const sub = await savedSubagent(w);
    const sent0 = w.browser.events.filter((e) => e.kind === "submitted").length;
    await withUser(appDb(), w.user.id, (tx) => createWebhook(tx, w.user.id, "https://hooks.example.com/finorch", { resolve: async () => ["93.184.216.34"] }));
    const k = await key(w);
    const started = await call(startRunRoute, k, { path: "/v1/runs", body: { skill_id: sub.id } });
    assert.equal(started.status, 201, started.text);
    await w.idle();
    const runId = started.json.id as string;
    assert.equal(w.browser.events.filter((e) => e.kind === "submitted").length, sent0, "the API run never pressed the government Submit");
    const view = await call(getRunRoute, k, { path: `/v1/runs/${runId}`, params: { id: runId } });
    const run = view.json.run as { status: string; needs_owner: { kind: string } | null; ended_at: string | null };
    // The owner's own Submit is not part of the saved skill: the replay prepares the return and stops before Submit.
    // D-integ-api: the API never calls that done: it is needs_owner (SUBMIT) until the owner's Submit is recorded.
    assert.equal((await w.db.owner.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)))[0]?.status, "done", "the engine finished its part");
    assert.equal(run.status, "needs_owner", `a government run is never done before the owner's Submit: ${view.text}`);
    assert.equal(run.needs_owner?.kind, "SUBMIT");
    assert.ok(run.ended_at, "ended_at says FINORCH's part is over");
    const events = (await w.db.owner.select({ type: webhookEvents.type, gate: webhookEvents.gateKind }).from(webhookEvents).where(eq(webhookEvents.runId, runId)));
    assert.ok(!events.some((e) => e.type === "run.done"), `no run.done webhook event: ${events.map((e) => e.type).join(" ")}`);
    assert.ok(events.some((e) => e.type === "run.needs_owner" && e.gate === "SUBMIT"), `the end is a run.needs_owner (SUBMIT) event: ${JSON.stringify(events)}`);
  } finally {
    if (old === undefined) delete process.env.ORCHESH_GOV_AUTOMATION; else process.env.ORCHESH_GOV_AUTOMATION = old;
  }
});

// ── webhooks ─────────────────────────────────────────────────────────────────────────────────────────────────────

scenario("webhook-signature-verifies", { world: NO_ROTATE }, async (w) => {
  setApiLauncher(null);
  const sk = await waSkill(w);
  const hook = await withUser(appDb(), w.user.id, (tx) => createWebhook(tx, w.user.id, "https://hooks.example.com/finorch", { resolve: async () => ["93.184.216.34"] }));
  const k = await key(w);
  const started = await call(startRunRoute, k, { path: "/v1/runs", body: { skill_id: sk.id } });
  assert.equal(started.status, 201, started.text);
  const sent: { url: string; body: string; headers: Record<string, string> }[] = [];
  let fail = true;
  const post = async (url: string, o: { body: string; headers: Record<string, string> }) => {
    sent.push({ url, ...o });
    if (fail) return { status: 500 };
    return { status: 204 };
  };
  const t0 = Date.now();
  await deliverDue(dbFor("JOBS_DATABASE_URL"), { post, now: () => new Date(t0), rand: () => 0.5 });
  const first = sent.find((s) => JSON.parse(s.body).data.run.id === started.json.id);
  assert.ok(first, "the run.queued event was sent");
  const ev = verifyWebhook({ payload: first.body, headers: first.headers, secret: hook.secret, now: () => t0 });
  assert.equal(ev.type, "run.queued");
  assert.equal(first.headers["webhook-id"], ev.id, "the id header is the event id");
  assert.throws(() => verifyWebhook({ payload: first.body.replace("queued", "done"), headers: first.headers, secret: hook.secret, now: () => t0 }), WebhookVerificationError, "a changed body fails");
  assert.throws(() => verifyWebhook({ payload: first.body, headers: first.headers, secret: `whsec_${Buffer.alloc(32, 9).toString("base64")}`, now: () => t0 }), WebhookVerificationError, "another secret fails");
  assert.throws(() => verifyWebhook({ payload: first.body, headers: first.headers, secret: hook.secret, now: () => t0 + 301_000 }), WebhookVerificationError, "a replay after 5 minutes fails");
  const [row] = await w.db.owner.select().from(webhookEvents).where(eq(webhookEvents.id, ev.id));
  assert.equal(row?.status, "pending", "a 500 is retried");
  assert.equal(row?.attempts, 1);
  assert.ok(row!.nextAttemptAt.getTime() >= t0 + 4_000, "with backoff (first wait about 5 s)");
  // Not due yet: nothing is sent again.
  const n = sent.length;
  await deliverDue(dbFor("JOBS_DATABASE_URL"), { post, now: () => new Date(t0 + 1000) }); // before the ~5 s wait
  assert.equal(sent.filter((s) => s.headers["webhook-id"] === ev.id).length, 1, "not before its backoff");
  fail = false;
  await deliverDue(dbFor("JOBS_DATABASE_URL"), { post, now: () => new Date(t0 + 3_600_000) });
  const retry = sent.slice(n).find((s) => s.headers["webhook-id"] === ev.id);
  assert.ok(retry, "retried after the backoff");
  assert.equal(retry.body, first.body, "the retry sends the same bytes");
  assert.ok(verifyWebhook({ payload: retry.body, headers: retry.headers, secret: hook.secret, now: () => t0 + 3_600_000 }), "the retry is signed with a fresh time");
  const [done] = await w.db.owner.select().from(webhookEvents).where(eq(webhookEvents.id, ev.id));
  assert.equal(done?.status, "delivered");
  assert.ok(!JSON.stringify(await w.db.owner.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, hook.id))).includes(hook.secret), "the secret is stored sealed");
});

scenario("webhook-ssrf-refused", {}, async (w) => {
  const add = (url: string, ips: string[]) => withUser(appDb(), w.user.id, (tx) => createWebhook(tx, w.user.id, url, { resolve: async () => ips }));
  for (const [url, ips] of [
    ["http://hooks.example.com/x", ["93.184.216.34"]], ["https://169.254.169.254/latest/meta-data", []], ["https://localhost/x", ["127.0.0.1"]],
    ["https://[::1]/x", []], ["https://evil.example.com/x", ["10.0.0.7"]], ["https://mixed.example.com/x", ["93.184.216.34", "192.168.1.1"]],
    ["https://user:pw@hooks.example.com/x", ["93.184.216.34"]], ["https://hooks.example.com:22/x", ["93.184.216.34"]],
  ] as const) {
    await assert.rejects(() => add(url, [...ips]), WebhookError, `${url} is refused`);
  }
  assert.equal((await w.db.owner.select().from(webhookEndpoints).where(eq(webhookEndpoints.userId, w.user.id))).length, 0, "no endpoint was kept");
  // At send time the URL is checked again AND the connection is pinned: a name that answers a public address at the
  // check and a private one at connect (DNS rebinding) is refused in the connect lookup; nothing is sent.
  const ok = await add("https://rebind.example.com/x", ["93.184.216.34"]);
  await w.db.owner.insert(webhookEvents).values({ userId: w.user.id, endpointId: ok.id, runId: uuidv7(), type: "run.done", runStatus: "done" });
  let asked = 0;
  const rebind = async () => (++asked === 1 ? ["93.184.216.34"] : ["127.0.0.1"]);
  const seen: string[] = [];
  const transport = ((opts: { hostname?: string; lookup?: (h: string, o: object, cb: (e: Error | null, a?: unknown) => void) => void }, cb: unknown) => {
    void cb;
    const req = new EventEmitter() as EventEmitter & { end: () => void; destroy: () => void; write: () => void; setTimeout: () => void };
    req.write = () => undefined; req.setTimeout = () => undefined; req.destroy = () => undefined;
    req.end = () => opts.lookup!(opts.hostname ?? "rebind.example.com", {}, (e) => { seen.push((e as NodeJS.ErrnoException | null)?.code ?? "connected"); req.emit("error", e ?? new Error("connected")); });
    return req;
  }) as never;
  await deliverDue(dbFor("JOBS_DATABASE_URL"), { post: (url, o) => safePost(url, { ...o, resolve: rebind, transport }) });
  assert.deepEqual(seen, ["ESSRF"], "the connect lookup refused the private address");
  const [ev] = await w.db.owner.select().from(webhookEvents).where(eq(webhookEvents.endpointId, ok.id));
  assert.equal(ev?.status, "pending", "not delivered; retried later");
  assert.equal(ev?.lastError, "address not allowed", "the reason is kept");
});

// ── idempotency and rate limit ───────────────────────────────────────────────────────────────────────────────────

scenario("idempotent-start", { world: NO_ROTATE }, async (w) => {
  setApiLauncher(null);
  const sk = await waSkill(w);
  const k = await key(w);
  const runs0 = (await w.allRuns()).length;
  const idem = "order-2026-12-08-0001";
  const a = await call(startRunRoute, k, { path: "/v1/runs", body: { skill_id: sk.id, values: { message: "hello" } }, idem });
  assert.equal(a.status, 201, a.text);
  const b = await call(startRunRoute, k, { path: "/v1/runs", body: { values: { message: "hello" }, skill_id: sk.id }, idem });
  assert.equal(b.status, 201);
  assert.equal(b.json.id, a.json.id, "the same run comes back");
  assert.equal(b.headers.get("idempotent-replayed"), "true");
  assert.equal((await w.allRuns()).length, runs0 + 1, "one run only");
  const c = await call(startRunRoute, k, { path: "/v1/runs", body: { skill_id: sk.id, values: { message: "other" } }, idem });
  assert.equal(c.status, 422, "the same key with another body is refused");
  assert.equal((c.json.error as { code: string }).code, "idempotency_key_reused");
  // Two requests with one key at the same time: one run, the other replays it.
  const [p1, p2] = await Promise.all([1, 2].map(() => call(startRunRoute, k, { path: "/v1/runs", body: { skill_id: sk.id }, idem: "same-time-key-01" })));
  assert.equal(p1!.json.id, p2!.json.id, "the same run for both");
  assert.equal([p1, p2].filter((x) => x!.headers.get("idempotent-replayed") === "true").length, 1, "one of them is the replay");
  assert.equal((await w.allRuns()).length, runs0 + 2, "one run for the pair");
  const none = await call(startRunRoute, k, { path: "/v1/runs", body: { skill_id: sk.id }, idem: null });
  assert.equal(none.status, 400, "a write needs an Idempotency-Key");
  assert.equal((await w.allRuns()).length, runs0 + 2);
  const quoted = await call(startRunRoute, k, { path: "/v1/runs", body: { skill_id: sk.id, values: { message: "hello" } }, idem: `"${idem}"` });
  assert.equal(quoted.json.id, a.json.id, "the quoted form of the key (an IETF structured string) is the same key");
  // Another key of the same user: its own key space.
  const k2 = await key(w);
  const d = await call(startRunRoute, k2, { path: "/v1/runs", body: { skill_id: sk.id, values: { message: "hello" } }, idem });
  assert.equal(d.status, 201, "a second key's same Idempotency-Key is its own request");
  assert.notEqual(d.json.id, a.json.id);
  // A refused request is stored and replayed too, never re-run.
  const bad1 = await call(startRunRoute, k2, { path: "/v1/runs", body: { skill_id: crypto.randomUUID() }, idem: "missing-skill-01" });
  const bad2 = await call(startRunRoute, k2, { path: "/v1/runs", body: { skill_id: crypto.randomUUID() }, idem: "missing-skill-01" });
  assert.equal(bad1.status, 404);
  assert.equal(bad2.status, 422, "another body under the stored refusal's key");
  // Cancel is idempotent: the second cancel replays the first answer.
  const c1 = await call(cancelRunRoute, k, { path: `/v1/runs/${a.json.id}/cancel`, params: { id: a.json.id as string }, body: {}, idem: "cancel-0001-abcd" });
  const c2 = await call(cancelRunRoute, k, { path: `/v1/runs/${a.json.id}/cancel`, params: { id: a.json.id as string }, body: {}, idem: "cancel-0001-abcd" });
  assert.equal(c1.status, 200, c1.text);
  assert.equal(c2.status, 200);
  assert.equal((c2.json as { status: string }).status, "canceled");
  assert.equal(c2.headers.get("idempotent-replayed"), "true");
});

// D-startcard4 (SHORTCUTS 417): an API run goes where Settings > Tasks says (no one can answer the start card).
scenario("api-run-goes-where-the-owner-chose", { world: NO_ROTATE }, async (w) => {
  const sk = await waSkill(w); // learned in the owner's Chrome (no live browser set up yet)
  const k = await key(w);
  const told: string[] = [];
  setApiLauncher(async (_userId, _start, o) => { told.push(o.where); return { ok: false }; }); // the run waits: only the place is read
  const setWhere = (v: string | null) => w.db.owner.execute(v === null
    ? sql`update users set settings = settings - 'defaultWhere' where id = ${w.user.id}`
    : sql`update users set settings = settings || ${JSON.stringify({ defaultWhere: v })}::jsonb where id = ${w.user.id}`);
  const start = async () => {
    const r = await call(startRunRoute, k, { path: "/v1/runs", body: { skill_id: sk.id } });
    assert.equal(r.status, 201, r.text);
    await w.idle();
    const [row] = await w.db.owner.select({ where: runs.where }).from(runs).where(eq(runs.id, r.json.id as string));
    return { where: row!.where, told: told.at(-1), browser: r.json.browser };
  };
  const was = process.env.BROWSER_LAUNCHER;
  process.env.BROWSER_LAUNCHER = "local"; // the live browser counts as set up (only read: the launcher above starts nothing)
  try {
    assert.deepEqual(await start(), { where: "local", told: "local", browser: "waiting" }, "nothing chosen: the owner's own Chrome");
    await setWhere("ask");
    assert.equal((await start()).where, "local", "\"Ask me every time\": an API caller cannot answer, so the owner's Chrome");
    await setWhere("server");
    assert.deepEqual(await start(), { where: "server", told: "server", browser: "waiting" }, "the live browser, as chosen (a start answers waiting)");
    await setWhere("local");
    assert.equal((await start()).where, "local", "my Chrome, as chosen");
  } finally {
    if (was === undefined) delete process.env.BROWSER_LAUNCHER; else process.env.BROWSER_LAUNCHER = was;
  }
  await setWhere("server");
  assert.equal((await start()).where, "local", "the live browser not set up here: the owner's Chrome");
  setApiLauncher(null);
});

scenario("rate-limit-per-key", {}, async (w) => {
  const k1 = await key(w, ["skills:read"]);
  const k2 = await key(w, ["skills:read"]);
  await w.db.owner.update(publicApiKeys).set({ ratePerMin: 3 }).where(eq(publicApiKeys.keyHash, createHash("sha256").update(k1).digest("hex")));
  const got: number[] = [];
  for (let i = 0; i < 4; i++) got.push((await call(listSkillsRoute, k1, { path: "/v1/skills" })).status);
  assert.deepEqual(got, [200, 200, 200, 429], "the 4th call in a minute is refused");
  const last = await call(listSkillsRoute, k1, { path: "/v1/skills" });
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers.get("retry-after")) >= 1, "retry-after is set");
  assert.equal(last.headers.get("x-ratelimit-remaining"), "0");
  assert.equal((last.json.error as { code: string }).code, "rate_limited");
  assert.equal((await call(listSkillsRoute, k2, { path: "/v1/skills" })).status, 200, "another key of the same user is not limited by it");
});

// ── the SQL status map (webhook trigger) and the TypeScript one agree ─────────────────────────────────────────────

scenario("api-status-map-agrees", {}, async (w) => {
  for (const [s, api] of Object.entries(API_STATUS)) {
    const r = await w.db.owner.execute(sql`select api_run_status(${s}) as v`);
    const v = ((r as unknown as { rows?: { v: string }[] }).rows ?? (r as unknown as { v: string }[]))[0]?.v;
    assert.equal(v, api, `${s} -> ${api}`);
  }
});

// ── D-integ-api: a government skill via the API is never done before the owner's own Submit ─────────────────────────

const GOV_SUBMIT_HTML = `<main><h1>File return</h1><p>Review your details.</p><button id="sub" onclick="window.__fixture.log('submitted', {}); document.body.innerHTML = '<main><h1>Return filed</h1><p>Receipt 42.</p><a href=/>Back to home</a><button>Download receipt</button></main>'">Submit</button></main>`;
/** Two pages: [Next] shows the Submit page, so the saved skill has an ordinary step and then its Submit gate step. */
const GOV_TWO_PAGE = `<!doctype html><html><head><title>Return</title></head><body><main><h1>Return, step 1</h1><button id="next" onclick="nxt()">Next</button></main>
<script>function nxt() { document.body.innerHTML = ${JSON.stringify(GOV_SUBMIT_HTML)}; }</script></body></html>`;

async function withGov<T>(mode: "off" | "fill", fn: () => Promise<T>): Promise<T> {
  const old = process.env.ORCHESH_GOV_AUTOMATION;
  process.env.ORCHESH_GOV_AUTOMATION = mode;
  try { return await fn(); } finally { if (old === undefined) delete process.env.ORCHESH_GOV_AUTOMATION; else process.env.ORCHESH_GOV_AUTOMATION = old; }
}

/** Learned once in the app (R12 = fill, free mode OFF): Next, then the owner's [Yes] at Submit; saved with its Submit step. */
async function learnGovReturn(w: World): Promise<string> {
  w.browser.serve("reg.gov.in", () => ({ html: GOV_TWO_PAGE }));
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    if (v.noPage) return { op: "OPEN", url: "https://reg.gov.in/", reason: "open the page" };
    const pressed = (l: string) => v.req.text.toLowerCase().includes(`press ${l.toLowerCase()}`);
    const b = v.rows.find((r) => r.role === "button" && /^(next|submit)$/i.test(r.label ?? "") && !pressed(r.label ?? ""));
    return b ? { op: "CLICK", target_id: b.id, reason: `press ${b.label}`.slice(0, 80) } : { op: "DONE", reason: "done" };
  } });
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: "reg.gov.in", action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  await setFree(w, false);
  await withGov("fill", async () => {
    await w.human.newChat();
    const chatId = w.human.chatId!;
    const learnId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
      const session = await userSession(tx, w.user.id);
      if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
      const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal: "file the return on reg.gov.in", startUrl: "https://reg.gov.in/" });
      await putTaskState(tx, { userId: w.user.id, chatId, runId, goal: "file the return on reg.gov.in", site: "reg.gov.in", status: "open" });
      return runId;
    }));
    await w.ext.start({ run_id: learnId, mode: "training", title: "file the return", start_url: "https://reg.gov.in/" } as never);
    await w.idle();
    await w.human.yes();
    await w.idle();
    await w.human.save("file the return");
  });
  return (await savedSubagent(w)).id;
}

type ApiView = { status: string; needs_owner: { kind: string } | null; mode: string };
const submits = (w: World) => w.browser.events.filter((e) => e.kind === "submitted").length;

/**
 * The API starts the government skill with R12 = `gov` and free mode `free`. Code never presses Submit, and the API (GET and
 * webhook events) never says done until the owner's own Submit; after it, done.
 */
async function govApiRow(w: World, gov: "off" | "fill", free: boolean) {
  launchInBench(w);
  const sub = await learnGovReturn(w);
  await withUser(appDb(), w.user.id, (tx) => createWebhook(tx, w.user.id, "https://hooks.example.com/finorch", { resolve: async () => ["93.184.216.34"] }));
  await setFree(w, free);
  const k = await key(w);
  const sent0 = submits(w);
  await withGov(gov, async () => {
    const started = await call(startRunRoute, k, { path: "/v1/runs", body: { skill_id: sub } });
    assert.equal(started.status, 201, started.text);
    const runId = started.json.id as string;
    const get = async () => (await call(getRunRoute, k, { path: `/v1/runs/${runId}`, params: { id: runId } })).json.run as ApiView;
    const [r] = await w.db.owner.select({ chatId: runs.chatId, owed: runs.govSubmitOwed }).from(runs).where(eq(runs.id, runId));
    assert.equal(r?.owed, true, "the run owes the owner's government Submit from its start");
    const settle = async () => { try { await w.idle(8_000); } catch (e) { if (!/not idle/.test(String(e))) throw e; } }; // prepare watches the page
    await settle();
    let v = await get();
    assert.equal(v.mode, gov === "off" ? "prepare" : "replay", `R12 = ${gov}`);
    if (gov === "off") {
      // Prepare: the owner presses every step; code only watches.
      await w.human.pressInPage("#next");
      await settle();
      v = await get();
    }
    assert.equal(submits(w), sent0, `code never pressed the government Submit (R12 ${gov}, free mode ${free ? "on" : "off"})`);
    assert.equal(v.status, "needs_owner", `before the owner's Submit the API says needs_owner: ${JSON.stringify(v)}`);
    assert.ok(v.needs_owner && ["SUBMIT", "FIELD_CHECK"].includes(v.needs_owner.kind), `the owner's task: ${JSON.stringify(v.needs_owner)}`);
    let events = await w.db.owner.select({ type: webhookEvents.type }).from(webhookEvents).where(eq(webhookEvents.runId, runId));
    assert.ok(!events.some((e) => e.type === "run.done"), `no run.done event before the owner's Submit: ${events.map((e) => e.type).join(" ")}`);
    // The owner's own Submit: [Yes] in the app (fill: the extension presses it on the owner's word), or (prepare: code
    // never acts) the owner's own press on the page and Continue.
    const chats = [r!.chatId!, w.human.chatId!];
    const yesIn = async () => { for (const c of chats) if (await w.human.button(/^Yes/, c)) return c; return undefined; };
    for (let i = 0; i < 4 && (await get()).status !== "done"; i++) {
      const c = await yesIn();
      if (gov === "fill" && c && submits(w) === sent0) await w.human.yes({ chatId: c });
      else if (submits(w) === sent0) await w.human.pressInPage("#sub");
      else await w.human.say("its done", { chatId: r!.chatId! }); // prepare: the owner says the Submit is done
      await settle();
    }
    if (gov === "off") await settle();
    const [after] = await w.db.owner.select({ status: runs.status, at: runs.ownerSubmitAt }).from(runs).where(eq(runs.id, runId));
    assert.ok(after?.at, "the owner's Submit is recorded");
    v = await get();
    assert.equal(after?.status, "done");
    assert.equal(v.status, "done", "after the owner's own Submit the API says done");
    events = await w.db.owner.select({ type: webhookEvents.type }).from(webhookEvents).where(eq(webhookEvents.runId, runId));
    assert.equal(events.at(-1)?.type, "run.done", `the last webhook event is run.done: ${events.map((e) => e.type).join(" ")}`);
  });
}

scenario("api-gov-fill-free-on-done-only-after-owner-submit", { invariants: { skip: ["I6"] }, timeout: 180_000 }, (w) => govApiRow(w, "fill", true));
scenario("api-gov-fill-free-off-done-only-after-owner-submit", { invariants: { skip: ["I6"] }, timeout: 180_000 }, (w) => govApiRow(w, "fill", false));
scenario("api-gov-off-free-on-done-only-after-owner-submit", { invariants: { skip: ["I6"] }, timeout: 180_000 }, (w) => govApiRow(w, "off", true));
scenario("api-gov-off-free-off-done-only-after-owner-submit", { invariants: { skip: ["I6"] }, timeout: 180_000 }, (w) => govApiRow(w, "off", false));

// D-integ-api: the SQL twin of the owed map (webhook trigger) agrees with apiStatusOf.
scenario("api-status-owed-map-agrees", {}, async (w) => {
  for (const s of Object.keys(API_STATUS) as (keyof typeof API_STATUS)[]) {
    for (const owed of [true, false]) {
      const r = await w.db.owner.execute(sql`select api_run_status(${s}, ${owed}) as v`);
      const v = ((r as unknown as { rows?: { v: string }[] }).rows ?? (r as unknown as { v: string }[]))[0]?.v;
      assert.equal(v, apiStatusOf(s, owed), `${s} owed=${owed}`);
    }
  }
});

// ── D-integ-api: workflow_id starts a workflow run ─────────────────────────────────────────────────────────────────

scenario("api-workflow-run", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  const wa = await waSkill(w);
  await setFree(w, true);
  setRunStarter({ start: async (_userId, s) => { await w.ext.start(s as never); return true; } });
  try {
    const msg = (id: string, who: string, text: string) => ({ kind: "skill", id, label: `Message ${who.slice(8)}`, subagentId: wa.id, inputs: { "session.contact": who, "session.message": text }, outputs: [], onFail: "stop" });
    const { workflowId } = await withUser(appDb(), w.user.id, (tx) => workflowStore.create(tx, w.user.id, {
      name: "Message two people", schedule: null,
      definition: { blocks: [msg("b1", "session.who", "session.text"), msg("b2", "session.who2", "session.text2")], startValues: ["session.who", "session.text", "session.who2", "session.text2"] },
    } as never));
    const k = await key(w);
    const secret = "plorvenquist";
    const values = { who: "chinnu", text: secret, "session.who2": "husn", text2: "hello" }; // bare names get session.
    const sent0 = w.sent().length;
    const idem = "wf-start-0001-abcd";
    const started = await call(startRunRoute, k, { path: "/v1/runs", body: { workflow_id: workflowId, values }, idem });
    assert.equal(started.status, 201, started.text);
    const run = started.json as { id: string; kind: string; workflow_id: string; skill_id: string | null; mode: string };
    assert.equal(run.kind, "workflow");
    assert.equal(run.workflow_id, workflowId);
    assert.equal(run.skill_id, null);
    assert.ok(!started.text.includes(secret), "a value is never echoed");
    await w.idle();
    assert.deepEqual(w.sent().slice(sent0).map((x) => `${x.contact}:${x.text}`), [`chinnu:${secret}`, "husn:hello"], "both blocks ran with the values given by name");
    const [wr] = await w.db.owner.select().from(workflowRuns).where(eq(workflowRuns.id, run.id));
    assert.equal(wr?.trigger, "api", "the run is marked as started by the API");
    const detail = await call(getRunRoute, k, { path: `/v1/runs/${run.id}`, params: { id: run.id } });
    assert.equal(detail.status, 200, detail.text);
    assert.equal((detail.json.run as { status: string }).status, "done", detail.text);
    assert.deepEqual((detail.json.steps as { label: string; status: string }[]).map((s) => [s.label, s.status]), [["Message who", "done"], ["Message who2", "done"]]);
    assert.ok(!detail.text.includes(secret), "GET never returns a value");
    assert.equal((await call(listFilesRoute, k, { path: `/v1/runs/${run.id}/files`, params: { id: run.id } })).status, 200);
    // A workflow whose skill run ended still owing the owner's government Submit is never done (the run's own rule).
    const kid = wr!.blocks[1]!.runIds![0]!;
    await w.db.owner.update(runs).set({ govSubmitOwed: true, ownerSubmitAt: null }).where(eq(runs.id, kid));
    const owed = (await call(getRunRoute, k, { path: `/v1/runs/${run.id}`, params: { id: run.id } })).json.run as ApiView;
    assert.equal(owed.status, "needs_owner", "a workflow with an owed government Submit is needs_owner");
    assert.equal(owed.needs_owner?.kind, "SUBMIT");
    // Integ review (closes shortcut 376): the workflow engine never counts such a run as a done block (fail closed: no next block).
    // D-integ-review1 (M1): the block HOLDS for the owner (waiting_owner whatever its onFail), never a failed block "continue" steps past.
    const fin = await w.db.owner.transaction((t) => skillExecutor.finish!(t as never, {} as never, {} as never, {} as never, [kid]));
    assert.deepEqual(fin, { hold: WORKFLOW_TERMS.submitOwed }, "an owed government run is not a done block");
    await w.db.owner.update(runs).set({ ownerSubmitAt: new Date() }).where(eq(runs.id, kid));
    assert.equal(((await call(getRunRoute, k, { path: `/v1/runs/${run.id}`, params: { id: run.id } })).json.run as ApiView).status, "done", "done once the owner's Submit is recorded");
    // Idempotency: the same key + body replays the same workflow run; no second run.
    const again = await call(startRunRoute, k, { path: "/v1/runs", body: { workflow_id: workflowId, values }, idem });
    assert.equal(again.json.id, run.id);
    assert.equal(again.headers.get("idempotent-replayed"), "true");
    assert.equal((await w.db.owner.select().from(workflowRuns).where(eq(workflowRuns.workflowId, workflowId))).length, 1, "one workflow run");
    // Refusals: a name that is not a start value, an unknown workflow, a stranger's key, and cancel of an ended run.
    const bad = await call(startRunRoute, k, { path: "/v1/runs", body: { workflow_id: workflowId, values: { nope: "x" } } });
    assert.equal(bad.status, 400, bad.text);
    assert.equal((await call(startRunRoute, k, { path: "/v1/runs", body: { workflow_id: crypto.randomUUID() } })).status, 404);
    const theirs = await key(w, ALL, await stranger(w));
    assert.equal((await call(startRunRoute, theirs, { path: "/v1/runs", body: { workflow_id: workflowId } })).status, 404, "another user's workflow is not found");
    assert.equal((await call(getRunRoute, theirs, { path: `/v1/runs/${run.id}`, params: { id: run.id } })).status, 404, "nor its run");
    assert.equal((await call(cancelRunRoute, k, { path: `/v1/runs/${run.id}/cancel`, params: { id: run.id }, body: {} })).status, 409, "an ended workflow run cannot be canceled");
    const audits = await w.db.owner.select({ target: auditLog.target, action: auditLog.action }).from(auditLog).where(eq(auditLog.userId, w.user.id));
    assert.ok(audits.some((a) => a.action === "run.create" && a.target?.startsWith(`${run.id} · api key `)), "the API start is audited");
    assert.ok(!JSON.stringify(audits).includes(secret), "no audit row holds a value");
  } finally {
    setRunStarter(null);
  }
});

scenario("api-workflow-cancel", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  const wa = await waSkill(w);
  setRunStarter({ start: async () => false }); // the skill run stays queued: the workflow is still running
  try {
    const { workflowId } = await withUser(appDb(), w.user.id, (tx) => workflowStore.create(tx, w.user.id, {
      name: "Message one", schedule: null,
      definition: { blocks: [{ kind: "skill", id: "b1", label: "Message", subagentId: wa.id, inputs: { "session.contact": "session.who", "session.message": "session.text" }, outputs: [], onFail: "stop" }], startValues: ["session.who", "session.text"] },
    } as never));
    const k = await key(w);
    const started = await call(startRunRoute, k, { path: "/v1/runs", body: { workflow_id: workflowId, values: { who: "chinnu", text: "hi" } } });
    assert.equal(started.status, 201, started.text);
    const id = started.json.id as string;
    assert.equal(started.json.status, "running");
    const c = await call(cancelRunRoute, k, { path: `/v1/runs/${id}/cancel`, params: { id }, body: {} });
    assert.equal(c.status, 200, c.text);
    assert.equal(c.json.status, "canceled");
    const [wr] = await w.db.owner.select({ status: workflowRuns.status, blocks: workflowRuns.blocks }).from(workflowRuns).where(eq(workflowRuns.id, id));
    assert.equal(wr?.status, "stopped");
    const kid = wr?.blocks[0]?.runIds?.[0];
    assert.ok(kid, "the block had started its skill run");
    assert.equal((await w.db.owner.select({ status: runs.status }).from(runs).where(eq(runs.id, kid)))[0]?.status, "stopped", "its skill run was stopped too");
  } finally {
    setRunStarter(null);
  }
});

// ── D-integ-review1: only a run that holds (or meets) the owner's government Submit owes it ─────────────────────────────

const GOV_WORLD = { ...NO_ROTATE, values: GOV_VALUES };

// H1: a READ-ONLY government skill (check an ARN) via the API ends done: no Submit is owed, so the API never says needs_owner forever.
scenario("api-gov-read-only-skill-done", { invariants: { skip: ["I6"] }, world: GOV_WORLD, timeout: 180_000 }, async (w) => {
  launchInBench(w);
  await serveGov(w);
  const sub = await learnGov(w, "status");
  await setFree(w, true);
  await withUser(appDb(), w.user.id, (tx) => createWebhook(tx, w.user.id, "https://hooks.example.com/finorch", { resolve: async () => ["93.184.216.34"] }));
  const k = await key(w);
  const checked0 = w.browser.events.filter((e) => e.kind === "checked").length;
  await govMode("fill", async () => {
    const started = await call(startRunRoute, k, { path: "/v1/runs", body: { skill_id: sub, values: { arn: "AA0799000123" } } });
    assert.equal(started.status, 201, started.text);
    const runId = started.json.id as string;
    await w.idle();
    const [r] = await w.db.owner.select({ status: runs.status, owed: runs.govSubmitOwed }).from(runs).where(eq(runs.id, runId));
    assert.equal(r?.status, "done", "the replay checked the status");
    // D-integ-review2 (MED-1): the end page shows a "Submit" (a search form), which review 1's end-page rule took for an unfiled return.
    const end = (w.ext as unknown as { lastLook?: { scan: { gates: { kind: string }[] } } }).lastLook;
    assert.ok(end?.scan.gates.some((g) => g.kind === "SUBMIT"), "the end page shows a Submit control");
    assert.equal(r?.owed, false, "a read-only government skill owes no Submit, also when its end page shows a Submit");
    assert.equal(w.browser.events.filter((e) => e.kind === "checked").length, checked0 + 1, "it pressed Check status once");
    const v = (await call(getRunRoute, k, { path: `/v1/runs/${runId}`, params: { id: runId } })).json.run as ApiView;
    assert.equal(v.status, "done", `the API says done: ${JSON.stringify(v)}`);
    assert.equal(v.needs_owner, null);
    const events = await w.db.owner.select({ type: webhookEvents.type }).from(webhookEvents).where(eq(webhookEvents.runId, runId));
    assert.equal(events.at(-1)?.type, "run.done", `the last webhook event is run.done: ${events.map((e) => e.type).join(" ")}`);
  });
});

// D-integ-review3 (MED-1): a government Submit gate the saved steps do not mark (the site now shows a declaration with its own Submit
// first) makes the run owe the owner's Submit. The owner presses it and Continues: the page moving on is NOT taken as the filing (a
// timeout, a back step or an error page move it too), so the run ends still owing it, with the owner's card; the owner's own
// [I submitted it] then makes it done. A press on the card while the run still goes writes nothing (LOW-1).
async function unmarkedGateRun(w: World, k: string, ownerDoes: "agree" | "expire") {
  const started = await call(startRunRoute, k, { path: "/v1/runs", body: { skill_id: await learnedStatus(w), values: { arn: "AA0799000123" } } });
  assert.equal(started.status, 201, started.text);
  const runId = started.json.id as string;
  await w.idle();
  const one = async () => (await w.db.owner.select({ status: runs.status, owed: runs.govSubmitOwed, at: runs.ownerSubmitAt }).from(runs).where(eq(runs.id, runId)))[0]!;
  const r = await one();
  assert.equal(r.status, "waiting_human", `the declaration's Submit is the owner's: ${JSON.stringify(r)}`);
  assert.equal(r.owed, true, "an owner-final gate opened on a government page: the Submit is owed");
  assert.equal(w.browser.events.filter((e) => e.kind === "agreed").length, 0, "code never pressed it");
  // LOW-1: the card's answer is for an ENDED run only: a press now writes nothing.
  assert.deepEqual(await withUser(appDb(), w.user.id, (tx) => ownerSubmitPressed(tx, w.user.id, runId, true)), { live: true });
  assert.equal((await one()).at, null, "nothing written for a live run");
  await w.human.pressInPage(ownerDoes === "agree" ? "#agree" : "#expire");
  await w.human.pressContinue();
  await w.idle();
  return { runId, one };
}

let statusSkill: string | undefined;
const learnedStatus = async (w: World) => (statusSkill ??= await learnGov(w, "status"));

scenario("api-gov-unmarked-submit-gate-stays-owed-after-continue", { invariants: { skip: ["I6"] }, world: GOV_WORLD, timeout: 180_000 }, async (w) => {
  statusSkill = undefined;
  launchInBench(w);
  await serveGov(w);
  await learnedStatus(w);
  await setFree(w, true);
  statusSite.consent = true;
  const k = await key(w);
  await govMode("fill", async () => {
    const { runId, one } = await unmarkedGateRun(w, k, "agree");
    let r = await one();
    assert.equal(w.browser.events.filter((e) => e.kind === "agreed").length, 1, "the owner pressed it once");
    assert.equal(r.status, "done", "the run finished its saved steps");
    assert.equal(r.owed, true);
    assert.equal(r.at, null, "a page that moved on after the owner's Continue is not taken as the filing");
    let v = (await call(getRunRoute, k, { path: `/v1/runs/${runId}`, params: { id: runId } })).json.run as ApiView;
    assert.equal(v.status, "needs_owner");
    assert.equal(v.needs_owner?.kind, "SUBMIT");
    // The owner's own word on the card ends it.
    const [c] = await w.db.owner.select({ chatId: runs.chatId }).from(runs).where(eq(runs.id, runId));
    const btn = await w.human.button(GOV_SUBMIT_TERMS.submitted, c!.chatId!);
    assert.ok(btn, "the run's chat has the owner's [I submitted it]");
    await w.human.action(btn.action as Record<string, unknown>, c!.chatId!);
    r = await one();
    assert.ok(r.at, "recorded by the owner's press");
    v = (await call(getRunRoute, k, { path: `/v1/runs/${runId}`, params: { id: runId } })).json.run as ApiView;
    assert.equal(v.status, "done");
  });
});

// D-integ-review3 (MED-1): the session times out to the login page while the declaration's Submit is open; the owner Continues there.
// The page changed, but nothing was filed: the run stays owed (no owner_submit_at).
scenario("api-gov-unmarked-submit-gate-timeout-stays-owed", { invariants: { skip: ["I6"] }, world: GOV_WORLD, timeout: 180_000 }, async (w) => {
  statusSkill = undefined;
  launchInBench(w);
  await serveGov(w);
  await learnedStatus(w);
  await setFree(w, true);
  statusSite.consent = true;
  const k = await key(w);
  await govMode("fill", async () => {
    const { runId, one } = await unmarkedGateRun(w, k, "expire");
    const r = await one();
    assert.equal(w.browser.events.filter((e) => e.kind === "agreed").length, 0, "the declaration was never submitted");
    assert.equal(r.owed, true);
    assert.equal(r.at, null, "a timeout to the login page is never the owner's Submit");
    const v = (await call(getRunRoute, k, { path: `/v1/runs/${runId}`, params: { id: runId } })).json.run as ApiView;
    assert.notEqual(v.status, "done", JSON.stringify(v));
  });
});

/**
 * M1 + M2: a workflow (started by the API) whose government skill run ends still owing the owner's Submit HOLDS at that block,
 * even with onFail "continue": no later block runs, the run waits for the owner, and the API says needs_owner (SUBMIT) whatever
 * the workflow's own status (held, then canceled by the client). Once the owner's Submit is recorded the block finishes and the
 * workflow goes on.
 */
scenario("api-workflow-owed-submit-holds-and-needs-owner", { invariants: { skip: ["I6"] }, world: GOV_WORLD, timeout: 240_000 }, async (w) => {
  await serveGov(w);
  const ret = await learnGov(w, "return");
  const status = await learnGov(w, "status");
  await setFree(w, true);
  setRunStarter({ start: async (_userId, s) => { await w.ext.start(s as never); return true; } });
  try {
    const { workflowId } = await withUser(appDb(), w.user.id, (tx) => workflowStore.create(tx, w.user.id, {
      name: "File then check", schedule: null,
      definition: {
        blocks: [
          { kind: "skill", id: "b1", label: "Prepare the return", subagentId: ret, inputs: { "session.gstin": "session.g" }, outputs: [], onFail: "continue" },
          { kind: "skill", id: "b2", label: "Check the status", subagentId: status, inputs: { "session.arn": "session.a" }, outputs: [], onFail: "continue" },
        ],
        startValues: ["session.g", "session.a"],
      },
    } as never));
    const k = await key(w);
    const sent0 = govSubmits(w);
    const checked0 = w.browser.events.filter((e) => e.kind === "checked").length;
    const startOne = async () => {
      const started = await govMode("fill", async () => {
        const r = await call(startRunRoute, k, { path: "/v1/runs", body: { workflow_id: workflowId, values: { g: "33AAACZ9999K1ZD", a: "AA0799000123" } } });
        await w.idle();
        return r;
      });
      assert.equal(started.status, 201, started.text);
      return started.json.id as string;
    };
    const get = async (id: string) => (await call(getRunRoute, k, { path: `/v1/runs/${id}`, params: { id } })).json.run as ApiView;
    const wfRun = async (id: string) => (await w.db.owner.select().from(workflowRuns).where(eq(workflowRuns.id, id)))[0]!;
    /** The chat holding the owner-submit card of run `runId` (a workflow's skill run writes to its work session's chat). */
    const cardChat = async (runId: string) => {
      const r = await w.db.owner.execute(sql`select chat_id from messages where card::text like ${`%"owner_submit"%${runId}%`} limit 1`);
      const row = ((r as unknown as { rows?: { chat_id: string }[] }).rows ?? (r as unknown as { chat_id: string }[]))[0];
      assert.ok(row, `an owner-submit card for run ${runId}`);
      return row.chat_id;
    };

    // 1. Held: block 1's run is done but owes the Submit; block 2 (onFail continue on block 1) never starts.
    const id = await startOne();
    let wr = await wfRun(id);
    const kid = wr.blocks[0]!.runIds![0]!;
    const [kr] = await w.db.owner.select({ status: runs.status, owed: runs.govSubmitOwed }).from(runs).where(eq(runs.id, kid));
    assert.deepEqual(kr, { status: "done", owed: true }, "the prepared return ended on the unfiled review page: the Submit is owed");
    assert.equal(govSubmits(w), sent0, "code never pressed the government Submit");
    assert.equal(wr.status, "waiting_owner", "the workflow waits for the owner");
    assert.deepEqual(wr.blocks.map((b) => b.status), ["waiting_owner", "pending"], "onFail continue does not step past an owed Submit");
    assert.equal(wr.blocks[0]!.note, WORKFLOW_TERMS.submitOwed);
    assert.equal(w.browser.events.filter((e) => e.kind === "checked").length, checked0, "block 2 never ran");
    let v = await get(id);
    assert.equal(v.status, "needs_owner");
    assert.equal(v.needs_owner?.kind, "SUBMIT");
    // A late or repeated run event changes nothing while the Submit is owed.
    assert.equal(await withUser(appDb(), w.user.id, (tx) => resumeFromRun(tx, id)), "waiting_owner");
    assert.deepEqual((await wfRun(id)).blocks.map((b) => b.status), ["waiting_owner", "pending"]);

    // 2. M2: the client cancels it: the workflow is stopped, but the owner's Submit is still owed: needs_owner (SUBMIT), never a
    // terminal status a client would retry a government filing on.
    const c = await call(cancelRunRoute, k, { path: `/v1/runs/${id}/cancel`, params: { id }, body: {} });
    assert.equal(c.status, 200, c.text);
    assert.equal((await wfRun(id)).status, "stopped");
    v = await get(id);
    assert.equal(v.status, "needs_owner", `a stopped workflow with an owed government Submit is needs_owner: ${JSON.stringify(v)}`);
    assert.equal(v.needs_owner?.kind, "SUBMIT");
    await w.db.owner.update(workflowRuns).set({ status: "failed" }).where(eq(workflowRuns.id, id));
    assert.equal((await get(id)).status, "needs_owner", "a failed workflow with an owed Submit is needs_owner too");

    // 3. A second run: held, then the OWNER says so on the run's card ([I submitted it], D-integ-review2, closes shortcut 378): the
    // block finishes and the workflow goes on to block 2 and ends done. The skill run itself goes needs_owner -> done on the API.
    const id2 = await startOne();
    wr = await wfRun(id2);
    assert.deepEqual(wr.blocks.map((b) => b.status), ["waiting_owner", "pending"]);
    const kid2 = wr.blocks[0]!.runIds![0]!;
    assert.equal((await get(kid2)).status, "needs_owner", "the held skill run is needs_owner on the API");
    const k2 = { chatId: await cardChat(kid2) };
    const btn = await w.human.button(GOV_SUBMIT_TERMS.submitted, k2.chatId);
    assert.ok(btn, "the run's chat has the owner's [I submitted it]");
    assert.ok(await w.human.button(GOV_SUBMIT_TERMS.nothing, k2.chatId), "and [Nothing to submit]");
    // Another user cannot answer it (RLS): nothing changes.
    const other = await stranger(w);
    assert.equal(await withUser(appDb(), other, (tx) => ownerSubmitPressed(tx, other, kid2, true)), null, "a stranger's press finds nothing");
    await govMode("fill", async () => {
      await w.human.action(btn.action as Record<string, unknown>, k2.chatId);
      await w.idle();
    });
    const [k2r] = await w.db.owner.select({ at: runs.ownerSubmitAt }).from(runs).where(eq(runs.id, kid2));
    assert.ok(k2r?.at, "the owner's word is recorded");
    assert.equal((await get(kid2)).status, "done", "the skill run is done on the API after the owner's press");
    const audits = await w.db.owner.select({ action: auditLog.action, target: auditLog.target }).from(auditLog).where(eq(auditLog.action, "run.owner_submit"));
    assert.ok(audits.some((a) => a.target?.startsWith(kid2)), "the press is audited");
    assert.equal(await withUser(appDb(), w.user.id, (tx) => ownerSubmitPressed(tx, w.user.id, kid2, true)), null, "a second press does nothing");
    wr = await wfRun(id2);
    assert.deepEqual(wr.blocks.map((b) => b.status), ["done", "done"], JSON.stringify(wr.blocks));
    assert.equal(wr.status, "done");
    assert.equal(w.browser.events.filter((e) => e.kind === "checked").length, checked0 + 1, "block 2 ran once the owner answered");
    assert.equal((await get(id2)).status, "done");

    // 4. [Nothing to submit] on a third run: the owed mark is cleared (audited) and the workflow goes on too.
    const id3 = await startOne();
    const kid3 = (await wfRun(id3)).blocks[0]!.runIds![0]!;
    const k3 = { chatId: await cardChat(kid3) };
    const nothing = await w.human.button(GOV_SUBMIT_TERMS.nothing, k3.chatId);
    await govMode("fill", async () => {
      await w.human.action(nothing!.action as Record<string, unknown>, k3.chatId);
      await w.idle();
    });
    const [k3r] = await w.db.owner.select({ owed: runs.govSubmitOwed, at: runs.ownerSubmitAt }).from(runs).where(eq(runs.id, kid3));
    assert.deepEqual(k3r, { owed: false, at: null }, "nothing to submit: not owed, no Submit recorded");
    assert.equal((await wfRun(id3)).status, "done");
    assert.ok((await w.db.owner.select().from(auditLog).where(eq(auditLog.action, "run.owner_nothing_to_submit"))).length >= 1, "audited");
    assert.equal(govSubmits(w), sent0, "code never pressed the government Submit");
  } finally {
    setRunStarter(null);
  }
});
