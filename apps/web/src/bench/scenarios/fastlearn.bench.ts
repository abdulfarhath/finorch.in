/**
 * FAST-LEARN bench (lane/fast-learn; docs/review/fast-learn.md). A learning run at about 1 s per step: the model chains every act
 * it already knows in ONE call (C2), the table carries only what changed or is on screen (C6), the fixed prompt comes first and the
 * fresh page last (C8). Fake model only (no paid call). Each row fails without its fix (mutation proofs in the review file).
 * Rows: chain-four-acts-one-call, chain-stops-at-an-unexpected-page-change, chain-stops-at-a-page-change-on-the-same-address,
 * chain-never-passes-a-gate,
 * prompt-puts-the-page-last, repeat-look-is-smaller, off-screen-controls-are-one-line.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { SIM } from "../../../../simulator/src/pages";
import type { Snapshot } from "@orchesh/snapshot";
import * as ex from "@/lib/engine/explorer";
import { MODEL_IDS, setModelTier } from "@/lib/ai/models";
import { setQualityFirst } from "@/lib/policy";
import { lastRun, ytOrder } from "../harness/flows";
import { viewOf, type ExploreAnswer, type ExplorerView } from "../harness/explorer-policy";
import { liteScript, siteScript, whatsappScript, youtubeScript } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const VALUES = {
  "session.username": { value: SIM.username, label: "Username" },
  "session.legal_name": { value: "Fakecorp Testing", label: "Legal name of the business" },
  "session.pan": { value: "ABCPE1234F", label: "PAN" },
  "session.state": { value: "Karnataka", label: "State" },
  "session.address_line": { value: "1 Test Street", label: "Building and street" },
  "session.city": { value: "Testcity", label: "City" },
  "session.pin": { value: "560001", label: "PIN code" },
  "session.email": { value: "owner@bench.test", label: "Email address" },
  "session.mobile": { value: "9876543210", label: "Mobile number" },
};
const calls = (w: World) => w.model.byTool("explore_act");
/** The model calls that looked at a page showing a row with this label (the portal's steps share one url_path: /lite/step/:id). */
const seeing = (w: World, label: string) => calls(w).filter((r) => viewOf(r).rows.some((x) => x.label === label));
const STEP1 = "Legal name of the business";
const STEP2 = "Building and street";
const base = () => siteScript({ wa: whatsappScript(), yt: youtubeScript(), lite: liteScript() });
const norm = (s: string | undefined) => (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();

/** Every empty, known field of the page in order, then the Next button: the chain a quick model would write. */
function chainOf(v: ExplorerView, extra: ExploreAnswer[] = []): ExploreAnswer[] {
  const acts: ExploreAnswer[] = [];
  for (const r of v.rows) {
    if (r.secret || (r.role !== "textbox" && r.role !== "combobox") || r.state !== "empty" || !r.label) continue;
    const name = [...v.values].find(([, x]) => norm(x.label) === norm(r.label))?.[0];
    if (!name || !v.values.get(name)!.filled) continue;
    acts.push(r.role === "combobox"
      ? { op: "SELECT", target_id: r.id, value: name, reason: `choose ${r.label}`.slice(0, 80) }
      : { op: "TYPE", target_id: r.id, value: name, reason: `fill ${r.label}`.slice(0, 80) });
  }
  const next = v.rows.find((r) => r.role === "button" && r.label === "Next");
  if (next) acts.push({ op: "CLICK", target_id: next.id, reason: "go to the next step" });
  return [...acts, ...extra];
}

/** The lite flow up to the first step page: login filled by code, the user types the captcha and presses Login. */
async function toSteps(w: World) {
  await w.human.say("register my business on the portal");
  const pw = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data" && JSON.stringify(c.data).includes("password"));
  if (pw) await w.human.answer({ [(pw.data.items as { key: string }[])[0]!.key]: SIM.password }, { keep: true });
  await w.human.typeInPage("#f_captcha", SIM.captcha);
  await w.human.pressInPage('button[type="submit"]');
  await w.human.pressContinue();
}
const inv = { invariants: { secrets: [SIM.password, SIM.captcha, "ABCPE1234F"] } };
const acted = (w: World) => w.ext.acts.map((a) => `${a.op}:${a.label ?? ""}`);

scenario("chain-four-acts-one-call", { world: { values: VALUES }, ...inv }, async (w) => {
  // Step 1 of the portal holds two boxes, a choice and Next. A model that chains them answers ONCE; code does all four in order.
  w.model.use({ explore_act: (req: Parameters<ReturnType<typeof base>>[0]) => {
    const v = viewOf(req);
    if (v.rows.some((r) => r.label === STEP1) && !v.done.some((d) => /legal name/i.test(d))) return { acts: chainOf(v) };
    return { acts: [base()(req)] };
  } });
  await toSteps(w);
  const step1 = seeing(w, STEP1);
  assert.equal(step1.length, 1, `one model call for the whole page (${step1.length})`);
  const first = (step1[0]!.answer as { acts: unknown[] }).acts;
  assert.equal(first.length, 4, "the answer held four acts");
  const log = acted(w);
  const at = log.findIndex((x) => /^TYPE:Legal name/.test(x));
  assert.ok(at >= 0, "the first act ran");
  assert.deepEqual(log.slice(at).filter((x) => /^(TYPE|SELECT|CLICK):(Legal|PAN|State|Next)/.test(x)).slice(0, 4).map((x) => x.split(":")[0]), ["TYPE", "TYPE", "SELECT", "CLICK"], "all four ran, in order");
  assert.match(w.ext.tab!.url, /\/lite\/(step\/2|step\/3|submit)$/, "the run is on a later step");
});

scenario("chain-every-page-one-call-per-step-page", { world: { values: VALUES }, ...inv }, async (w) => {
  // The whole portal: a chain on every step page. Three step pages, three calls (one act per call took twelve with the login).
  w.model.use({ explore_act: (req: Parameters<ReturnType<typeof base>>[0]) => {
    const v = viewOf(req);
    const chain = v.url === "/lite/step/:id" ? chainOf(v) : [];
    return { acts: chain.length ? chain : [base()(req)] };
  } });
  await toSteps(w);
  const stepCalls = calls(w).filter((r) => viewOf(r).url === "/lite/step/:id");
  assert.equal(stepCalls.length, 3, `one call per step page (${stepCalls.length})`);
  assert.ok(calls(w).length <= 4, `login + three pages (${calls(w).length} calls)`);
  assert.equal((await lastRun(w))?.status, "ready_to_submit", "the run reached the Submit question");
  if (process.env.FASTLEARN_STATS) (await import("node:fs")).writeFileSync(process.env.FASTLEARN_STATS, JSON.stringify({ calls: calls(w).length, userChars: calls(w).map((r) => r.msgs.join("\n").length), systemChars: calls(w)[0]!.system.length }));
});

scenario("chain-stops-at-an-unexpected-page-change", { world: { values: VALUES }, ...inv }, async (w) => {
  // The chain goes on past Next with an act for a box that will exist on the NEXT page ("Building and street"). Next changes the
  // page, so code drops the rest: that act is not done blind, the model looks at the new page and decides again.
  w.model.use({ explore_act: (req: Parameters<ReturnType<typeof base>>[0]) => {
    const v = viewOf(req);
    if (v.rows.some((r) => r.label === STEP1) && !v.done.some((d) => /legal name/i.test(d))) {
      return { acts: chainOf(v, [{ op: "TYPE", target_id: 99, value: "session.address_line", reason: "blind street" }]) };
    }
    return { acts: [base()(req)] };
  } });
  await toSteps(w);
  const two = seeing(w, STEP2);
  assert.ok(two.length >= 1, "the model was asked again on the new page");
  assert.ok(!viewOf(two[0]!).done.some((d) => /blind street/.test(d)), "the act past the page change was not run");
  assert.match(w.ext.tab!.url, /\/lite\/(step\/[23]|submit)$/, "the run went on from the new page");
});

scenario("chain-stops-at-a-page-change-on-the-same-address", {}, async (w) => {
  // Review (mutation a): in the lite row above the act past Next is stopped by other guards too (an id not on the page is
  // never kept; a second Next is a repeat). Here only the page-change rule can stop it: WhatsApp opens a chat on the SAME
  // address (page_sig changes), and the act after the click is a TYPE into the search box that BOTH pages show (same role
  // and label, not a repeat of the click). The chat opens, so code drops the rest: the model looks at the chat first.
  let searchTypesAtChat: number | undefined; // TYPEs into the search box when the model first sees the open chat
  let chained = 0;
  w.model.use({ explore_act: (req: Parameters<ReturnType<typeof base>>[0]) => {
    const v = viewOf(req);
    const one = base()(req);
    const box = v.rows.find((r) => r.role === "textbox" && /^search/i.test(r.label ?? ""));
    const composer = v.rows.some((r) => r.role === "textbox" && r.label === "Type a message");
    if (composer && searchTypesAtChat === undefined) searchTypesAtChat = w.ext.acts.filter((a) => a.op === "TYPE" && box !== undefined && a.label === box.label).length;
    if (one.op === "CLICK" && /open the chat/.test(one.reason) && box) {
      chained++;
      return { acts: [one, { op: "TYPE", target_id: box.id, value: "session.contact", reason: "blind search" }] };
    }
    return { acts: [one] };
  } });
  await w.human.say("message chinnu saying hi on whatsapp");
  assert.equal(chained, 1, "the model sent the chain [open the chat, type into search]");
  assert.equal(searchTypesAtChat, 1, "only the first search was typed before the model looked at the open chat");
  assert.ok(!calls(w).some((r) => viewOf(r).done.some((d) => /blind search/.test(d))), "the act past the page change was never done");
});

scenario("chain-never-passes-a-gate", { world: { values: VALUES }, ...inv, invariants: false }, async (w) => {
  // On the login page a chain names the user box, then the Login button. Login (captcha) is the user's gate (D-cc1): the
  // click on Login is never sent by code, whatever the list says.
  const sent: unknown[] = [];
  w.model.use({ explore_act: (req: Parameters<ReturnType<typeof base>>[0]) => {
    const v = viewOf(req);
    if (v.url === "/lite/login") {
      const user = v.rows.find((r) => r.role === "textbox" && r.label === "Username");
      const login = v.rows.find((r) => r.role === "button" && /^log ?in|^sign ?in/i.test(r.label ?? ""));
      if (user && login && !v.done.length) { sent.push(login.id); return { acts: [{ op: "TYPE", target_id: user.id, value: "session.username", reason: "fill username" }, { op: "CLICK", target_id: login.id, reason: "press login" }] }; }
    }
    return { acts: [base()(req)] };
  } });
  await w.human.say("register my business on the portal");
  assert.ok(sent.length === 1, "the model sent the chain with the Login click");
  assert.ok(!acted(w).some((x) => /^CLICK:(Log ?in|Sign ?in)/i.test(x)), "no click on Login came from code");
  // The SERVER holds the gate (R4 / D-cc1): no CLICK on Login even left it, so this does not lean on the extension's refusal.
  const dos = w.ext.framesIn.filter((f) => f.frame.t === "do").map((f) => (f.frame as unknown as { act: { op: string; target_id?: number } }).act);
  assert.deepEqual(dos.filter((a) => a.op === "CLICK" && a.target_id !== undefined && sent.includes(a.target_id)), [], "no click on Login left the server");
  assert.match(w.ext.tab!.url, /\/lite\/login/, "still on the login page: the user's gate");
});

scenario("prompt-puts-the-page-last", { world: { values: VALUES }, ...inv }, async (w) => {
  // C8: fixed system prompt and tools first, then the task, the guide, the values and the sites, then the done steps and the last
  // error, and the fresh page LAST. Nothing follows the page but its own notes.
  await toSteps(w);
  assert.ok(calls(w).length > 0);
  for (const r of calls(w)) {
    const heads = [...r.user.matchAll(/^# (.+)$/gm)].map((m) => m[1]!);
    const order = ["Goal", "Guide from the user", "Values you may name", "Files you may name", "Allowed sites", "Steps already done", "Last error", "Current page"];
    const idx = order.map((o) => heads.findIndex((h) => h.startsWith(o)));
    assert.ok(idx.every((i) => i >= 0), `all sections present: ${heads.join(" | ")}`);
    assert.deepEqual([...idx].sort((a, b) => a - b), idx, "sections in the fixed order, the page last");
    assert.equal(heads.at(-1), "Current page", "the page is the last section");
    assert.ok(r.user.lastIndexOf("</page>") > r.user.lastIndexOf("# Last error"), "the page block closes the message");
    assert.ok(r.user.slice(r.user.lastIndexOf("</page>") + 7).trim().length === 0, "nothing after the page");
  }
});

/** A made-up long page: `n` shelves (a heading and a link each) and two boxes; `off` marks the shelves from this one on as off-screen. */
const snapOf = (n: number, o: { offFrom?: number; state?: "filled" } = {}): Snapshot => ({
  page_sig: "sigF", url_path: "/", text_hashes: [],
  els: [
    { id: 0, role: "textbox", label: "Search", state: o.state ?? "empty" },
    { id: 1, role: "textbox", label: "Filter", state: "empty" },
    ...Array.from({ length: n }, (_, i) => {
      const off = o.offFrom !== undefined && i >= o.offFrom ? { off: true as const } : {};
      return [
        { id: 2 + i * 2, role: "heading" as const, label: `Shelf ${i}`, ...off },
        { id: 3 + i * 2, role: "link" as const, label: `Recommended clip number ${i} with a long title`, ...off },
      ];
    }).flat(),
    ...(o.offFrom !== undefined ? [{ id: 2 + n * 2, role: "button" as const, label: "Load more clips", off: true as const }] : []),
  ],
});
async function look(w: World, runId: string, sessionId: string, snap: Snapshot, o: { done?: string[]; before?: Snapshot; lastError?: string } = {}) {
  return ex.explore(w.db.owner as never, { runId, userId: w.user.id, sessionId, goal: "find the clip", done: o.done ?? [], snap, ...(o.before ? { before: o.before } : {}), ...(o.lastError ? { lastError: o.lastError } : {}) });
}
async function aRun(w: World) {
  await ytOrder(w, "play husn song on youtube");
  const run = (await lastRun(w))!;
  ex.forgetRun(run.id);
  ex.reviveRun(run.id);
  return { id: run.id, sessionId: run.sessionId! };
}
const chars = (r: { msgs: string[] }) => r.msgs.at(-1)!.length;

scenario("repeat-look-is-smaller", {}, async (w) => {
  // C6/C8: on a long page the second look (after a TYPE on the same page) carries the change only, and the growing chat keeps the
  // first message byte for byte (the cached prefix): the prompt that is NEW each step shrinks to a small part of the first look.
  const run = await aRun(w);
  const page = snapOf(30);
  w.model.use({ explore_act: () => ({ acts: [{ op: "CLICK", target_id: 0, reason: "go on" }] }) });
  await look(w, run.id, run.sessionId, page);
  await look(w, run.id, run.sessionId, snapOf(30, { state: "filled" }), { done: ["type the search"], before: page });
  const [one, two] = calls(w).slice(-2);
  assert.ok(chars(two!) < chars(one!) * 0.3, `the repeat look is under 30% of the first (${chars(two!)} vs ${chars(one!)})`);
  assert.equal(two!.msgs[0], one!.msgs[0], "the first message (the cached prefix) is unchanged");
});

scenario("off-screen-controls-are-one-line", {}, async (w) => {
  // C6: only the part on screen is sent as rows; texts / links beyond the edge are a count, controls beyond it are one short line
  // with their ids (they still work). Everything on screen (and all of it on a re-ask) stays.
  const run = await aRun(w);
  w.model.use({ explore_act: () => ({ acts: [{ op: "CLICK", target_id: 0, reason: "go on" }] }) });
  await look(w, run.id, run.sessionId, snapOf(30));
  await look(w, run.id, run.sessionId, snapOf(30, { offFrom: 3 }));
  await look(w, run.id, run.sessionId, snapOf(30, { offFrom: 3 }), { done: ["x"] });
  const [all, cut, cut2] = calls(w).slice(-3);
  const t = (r: { msgs: string[] }) => r.msgs.at(-1)!;
  assert.match(t(all!), /Shelf 29/, "nothing is marked off: the whole page is sent");
  assert.doesNotMatch(t(cut!), /Shelf 29/, "an off-screen text is not a row");
  assert.match(t(cut!), /Shelf 2\b/, "the part on screen is sent");
  assert.match(t(cut!), /off-screen \(scroll down or up to see them; the ids work as they are\): \[\d+\] button "Load more clips"; \d+ texts \/ links not shown/, "one line lists the off-screen control and counts the rest");
  assert.ok(t(cut!).length < t(all!).length * 0.6, `the cut page is under 60% (${t(cut!).length} vs ${t(all!).length})`);
  assert.equal(t(cut2!).includes("Load more clips"), true, "a later look still names the control");
});

scenario("quality-page-reading-is-opus-and-not-low-by-default", {}, async (w) => {
  // OPUS-ALL (owner 10 Dec 2026): the accurate tier (default): a learning run's explorer calls are ALL Opus, none at low effort.
  const run = await aRun(w);
  setQualityFirst(true); // main-green: until the world closed (scenario.ts resets it)
  {
    let stuck = false;
    w.model.use({ explore_act: () => ({ acts: [stuck ? { op: "STUCK", reason: "nothing fits" } : { op: "CLICK", target_id: 0, reason: "go on" }] }) });
    await look(w, run.id, run.sessionId, snapOf(3));
    await look(w, run.id, run.sessionId, snapOf(3), { done: ["x"], lastError: "the click did nothing" });
    stuck = true;
    await look(w, run.id, run.sessionId, snapOf(3), { done: ["x", "y"] });
    stuck = false;
    await look(w, run.id, run.sessionId, snapOf(3), { done: ["x", "y", "z"] });
    await look(w, run.id, run.sessionId, snapOf(3), { done: ["x", "y", "z", "w"] });
    const all = calls(w).slice(-5); // the five looks above (earlier calls are the run set-up, before quality was switched on)
    assert.equal(all.length, 5, "five explorer calls");
    for (const c of all) { assert.equal(c.model, MODEL_IDS.opus, "every explore call: Opus"); assert.notEqual(c.effort, "low", "no low effort"); }
  }
});

scenario("quality-page-reading-is-fast-unless-stuck", {}, async (w) => {
  // C7 (review, mutation f), FINORCH_MODEL_TIER=fast only: in quality mode a routine page read goes to Sonnet at LOW effort; a retry-ladder look (last
  // error) and the look after a STUCK answer go to Opus at the prompt's own effort (not low).
  const run = await aRun(w);
  setQualityFirst(true); // main-green: both switches hold until the world closed (scenario.ts resets them)
  setModelTier("fast");
  {
    let stuck = false;
    w.model.use({ explore_act: () => ({ acts: [stuck ? { op: "STUCK", reason: "nothing fits" } : { op: "CLICK", target_id: 0, reason: "go on" }] }) });
    await look(w, run.id, run.sessionId, snapOf(3));
    const routine = calls(w).at(-1)!;
    assert.equal(routine.model, MODEL_IDS.sonnet, "a routine page read: Sonnet");
    assert.equal(routine.effort, "low", "a routine page read: low effort");
    await look(w, run.id, run.sessionId, snapOf(3), { done: ["x"], lastError: "the click did nothing" });
    const ladder = calls(w).at(-1)!;
    assert.equal(ladder.model, MODEL_IDS.opus, "a ladder look: Opus");
    assert.notEqual(ladder.effort, "low", "a ladder look: not low effort");
    stuck = true;
    await look(w, run.id, run.sessionId, snapOf(3), { done: ["x", "y"] });
    stuck = false;
    await look(w, run.id, run.sessionId, snapOf(3), { done: ["x", "y", "z"] });
    const after = calls(w).at(-1)!;
    assert.equal(after.model, MODEL_IDS.opus, "the look after STUCK: Opus");
    assert.notEqual(after.effort, "low");
    await look(w, run.id, run.sessionId, snapOf(3), { done: ["x", "y", "z", "w"] });
    assert.equal(calls(w).at(-1)!.model, MODEL_IDS.sonnet, "back to routine: Sonnet");
    assert.equal(calls(w).at(-1)!.effort, "low");
  }
});
