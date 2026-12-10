/**
 * Choices bench (D-choices, incident run 01a25e4a "open github and create a repository"). A page choice (a visibility
 * menu, a native select, a radio group) is a CLASS of control every portal has (GST return type, MCA form, TRACES
 * quarter, ITR year). The rows hold the four broken links of that run, on bench pages that behave like the real ones:
 *   ask:*    one open question per value: the brain's order-time ask and the explorer's ASK never make two cards, and
 *            the order-time ask is the run's own (its answer reaches the run);
 *   choice:* the explorer asks a fixed choice as a CHOICE card (buttons), code clicks the picked option by its label
 *            (CHOOSE) in a menu (button + role=menu + menuitemradio), a native select and a radio group; a typed reply
 *            to a choice card is mapped to an option by code;
 *   steer:*  words while the run waits for the owner go to that run (no which-task question); a hint that holds a
 *            saved value is used with the value's NAME (never refused); a refused steer says why;
 *   guard:*  a click that opened a menu is progress; a stop names the real reason and offers the options.
 * Value-blind throughout: the scripted explorer sees only the page table and the value NAMES (R2/R3); code applies the
 * owner's answer. No real site, no paid model. Each row failed before its fix (proof: docs/review/choices.md).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { eq, rules, runValueRows, withUser, workSessions, putTaskState } from "@orchesh/db";
import { CHOICE_TERMS } from "@orchesh/shared";
import { textHash } from "@orchesh/snapshot";
import { appDb } from "@/lib/db";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { lastRun, runById } from "../harness/flows";
import { leave } from "../harness/states";
import { viewOf, type ExplorerView, type ExploreAnswer } from "../harness/explorer-policy";
import { intentReply } from "../harness/brain-policy";
import { tagOf } from "../harness/model";
import { scenario, type ScenarioOptions } from "../harness/scenario";
import type { World } from "../harness/world";

const ROW: ScenarioOptions = { invariants: false, timeout: 90_000 };
const HOST = "repo.test";
const ORDER = "create a repository on repo.test";

type Card = { t: string; data: Record<string, unknown> };
const md = (c: Card) => String((c.data as { markdown?: string }).markdown ?? "");

// ── the bench pages ─────────────────────────────────────────────────────────────────────────────────────────────

/** GitHub-like "new repository": a name box, a visibility button that opens role=menu with menuitemradio items. */
const REPO_PAGE = `<!doctype html><html><head><title>New repository</title></head><body><main>
<h1>Create a new repository</h1>
<form onsubmit="return false">
<label>Repository name <input name="repo" id="repo"></label>
<p>Visibility</p>
<button type="button" id="vis" aria-haspopup="menu" aria-expanded="false" aria-controls="vm">Public</button>
<div role="menu" id="vm" hidden>
<div role="menuitemradio" aria-checked="true" tabindex="-1">Public</div>
<div role="menuitemradio" aria-checked="false" tabindex="-1">Private</div>
</div>
<button type="button" id="go">Continue</button>
</form></main>
<script>
const b = document.getElementById("vis"), m = document.getElementById("vm");
b.addEventListener("click", () => { const open = m.hidden; m.hidden = !open; b.setAttribute("aria-expanded", String(open)); });
for (const it of m.querySelectorAll("[role=menuitemradio]")) it.addEventListener("click", () => {
  for (const x of m.querySelectorAll("[role=menuitemradio]")) x.setAttribute("aria-checked", String(x === it));
  b.textContent = it.textContent; m.hidden = true; b.setAttribute("aria-expanded", "false");
});
document.getElementById("go").addEventListener("click", () => {
  window.__made = { name: document.getElementById("repo").value, visibility: b.textContent };
  document.querySelector("main").innerHTML = "<h1>Repository created</h1><a href='/code'>Code</a> <a href='/settings'>Settings</a>";
});
</script></body></html>`;

/** A GST-like return page: a native select (return type) and a radio group (quarter). */
const RETURN_PAGE = `<!doctype html><html><head><title>File return</title></head><body><main>
<h1>Choose the return</h1>
<form onsubmit="return false">
<label>Return type <select id="rt"><option value="">Select</option><option value="r1">GSTR-1</option><option value="r3b">GSTR-3B</option></select></label>
<fieldset><legend>Quarter</legend>
<label><input type="radio" name="q" value="1"> Q1</label><label><input type="radio" name="q" value="2"> Q2</label>
<label><input type="radio" name="q" value="3"> Q3</label><label><input type="radio" name="q" value="4"> Q4</label>
</fieldset>
<button type="button" id="go">Continue</button>
</form></main>
<script>
document.getElementById("go").addEventListener("click", () => {
  const s = document.getElementById("rt"), q = document.querySelector("input[name=q]:checked");
  window.__made = { type: s.options[s.selectedIndex].text, quarter: q ? q.parentElement.textContent.trim() : null };
  document.querySelector("main").innerHTML = "<h1>Return opened</h1><a href='/tables'>Tables</a> <a href='/summary'>Summary</a>";
});
</script></body></html>`;

/** What the page's own Continue handler recorded (copied out of the page's realm). */
const made = (w: World) => {
  const m = (w.ext.tab?.window as unknown as { __made?: Record<string, string | null> } | undefined)?.__made;
  return m ? (JSON.parse(JSON.stringify(m)) as Record<string, string | null>) : undefined;
};

// ── explorer scripts (value-blind: the page table and the value NAMES only) ──────────────────────────────────────

const rowOf = (v: ExplorerView, role: string, label: RegExp) => v.rows.find((r) => r.role === role && label.test(r.label ?? ""));
/** A filled value whose label matches (a careful model reads the value list by its labels). */
const filledBy = (v: ExplorerView, label: RegExp) => [...v.values].find(([, x]) => x.filled && label.test(x.label))?.[0];
const has = (v: ExplorerView, name: string) => v.values.get(name)?.filled === true;

/** The careful model on REPO_PAGE: name, then the visibility choice asked with its options, CHOOSE, Continue. */
function repoScript(o: { nameAs?: string; plainAsk?: boolean; reopen?: boolean } = {}) {
  return (v: ExplorerView): ExploreAnswer => {
    if (v.noPage) return { op: "OPEN", url: `https://${HOST}/new`, reason: "open new repository" };
    if (rowOf(v, "heading", /^Repository created$/)) return { op: "DONE", reason: "repository created" };
    const name = filledBy(v, /repository name/i);
    if (!name) return { op: "ASK", ask: { name: o.nameAs ?? "session.repo_name", label: "Repository name" }, reason: "ask repository name" };
    const box = rowOf(v, "textbox", /^Repository name$/);
    if (box && box.state === "empty") return { op: "TYPE", target_id: box.id, value: name, reason: "type repository name" };
    const items = v.rows.filter((r) => r.role === "radio");
    const opener = v.rows.find((r) => r.role === "button" && r.label !== "Continue");
    if (!has(v, "session.visibility")) {
      if (!items.length) return { op: "CLICK", target_id: opener!.id, reason: "open visibility menu" };
      if (o.plainAsk) return { op: "ASK", ask: { name: "session.visibility", label: "Repository visibility" }, reason: "ask visibility" };
      return { op: "ASK", ask: { name: "session.visibility", label: "Repository visibility", choices: items.map((i) => i.label!) }, reason: "ask visibility" };
    }
    if (opener?.label !== "[session.visibility]") return { op: "CHOOSE", target_id: opener!.id, value: "session.visibility", reason: "choose visibility" };
    return { op: "CLICK", target_id: rowOf(v, "button", /^Continue$/)!.id, reason: "continue" };
  };
}

async function allowHost(w: World): Promise<void> {
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: HOST, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() }).onConflictDoNothing();
}

function serve(w: World): void {
  w.browser.serve(HOST, ({ url }) => ({ html: url.pathname.startsWith("/return") ? RETURN_PAGE : REPO_PAGE }));
}

/** A learning run on the bench page with no chat order (the never-stuck rows' start), in a chat of its own. */
async function startRaw(w: World, goal: string, path = "/new"): Promise<string> {
  await allowHost(w);
  await w.human.newChat().catch(() => undefined);
  const chatId = w.human.chatId!;
  const runId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
    const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal, startUrl: `https://${HOST}${path}` });
    await putTaskState(tx, { userId: w.user.id, chatId, runId, goal, site: HOST, status: "open" });
    return runId;
  }));
  await w.ext.start({ run_id: runId, mode: "training", title: goal, start_url: `https://${HOST}${path}` } as never);
  await w.idle(30_000);
  return runId;
}

/** The order from the chat, with the brain's own order-time ask for the repository name (the incident's first card). */
function orderWorld(): ScenarioOptions["world"] {
  return {
    model: {
      order_site: () => ({ sites: [{ name: HOST, url: `https://${HOST}/new`, sure: true }] }),
    },
    brainWords: (msg, _state, req) => (msg === ORDER
      ? intentReply(req, { intent: "new_order", order: msg }, {
        steps: ["Open the new repository page", "Name it", "Pick the visibility", "Create it"],
        tools: [{ name: "ask_value", value_name: "session.repo_name", label: "Repository name", why: "to name it" }],
      })
      : null),
  };
}

const missingCards = async (w: World) => (await w.human.cards()).filter((c) => c.t === "missing_data");
const asksFor = (c: Card, re: RegExp) => ((c.data.items ?? []) as { key: string; label: string }[]).some((i) => re.test(i.key) || re.test(i.label));

// ── R1: one open question per value ─────────────────────────────────────────────────────────────────────────────

scenario("ask:one-card-per-value (fails before)", { ...ROW, world: orderWorld() }, async (w) => {
  serve(w);
  await allowHost(w);
  w.model.use({ explore_act: (req) => repoScript({ nameAs: "session.repository_name", plainAsk: true })(viewOf(req)) });
  await w.human.say(ORDER);
  const run = (await lastRun(w))!;
  const named = (await missingCards(w)).filter((c) => asksFor(c, /repo(sitory)?[_ ]name/i));
  assert.equal(named.length, 1, `one card for the repository name, not ${named.length}: ${JSON.stringify(named)}`);
  assert.equal(named[0]!.data.runId, run.id, "the one card is the run's");
  // Its answer reaches the run: the name is typed and the run asks the next thing.
  await w.human.answer({ [String(((named[0]!.data.items as { key: string }[])[0])!.key)]: "alpha-repo" });
  assert.equal(w.ext.tab?.document.querySelector<HTMLInputElement>("#repo")?.value, "alpha-repo", "the answer was typed by code");
  assert.equal((await missingCards(w)).filter((c) => asksFor(c, /repo(sitory)?[_ ]name/i)).length, 1, "still one card for the name");
  void run;
});

scenario("ask:order-time-ask-binds-to-run (fails before)", { ...ROW, world: orderWorld() }, async (w) => {
  serve(w);
  await allowHost(w);
  // An explorer that never asks (it waits for the name): only the order-time binding can make the card the run's.
  w.model.use({ explore_act: (req) => { const v = viewOf(req); return v.noPage ? { op: "OPEN", url: `https://${HOST}/new`, reason: "open new repository" } : { op: "WAIT", reason: "wait for the name" }; } });
  await w.human.say(ORDER);
  const run = (await lastRun(w))!;
  const first = (await missingCards(w))[0];
  assert.ok(first, "the brain asked for the name");
  assert.equal(first!.data.runId, run.id, "the order-time ask is bound to the run made in the same order");
  await w.human.answer({ "session.repo_name": "beta-repo" });
  const rows = await w.as(() => withUser(appDb(), w.user.id, (tx) => runValueRows(tx, run.id)));
  assert.ok(rows.some((v) => v.name === "session.repo_name" && v.scope === "run" && v.filled), "the answer is the run's value, not a chat value");
  await leave(w, (await runById(w, run.id))!);
});

// ── R2 + R3: choice questions, and code clicks the picked option ───────────────────────────────────────────────

scenario("choice:menu-visibility (fails before)", ROW, async (w) => {
  serve(w);
  w.model.use({ explore_act: (req) => repoScript()(viewOf(req)) });
  const id = await startRaw(w, "create a repository named on repo.test");
  await w.human.answer({ "session.repo_name": "gamma-repo" });
  const card = (await missingCards(w)).at(-1)!;
  const item = (card.data.items as { key: string; type: string; choices?: string[] }[])[0]!;
  assert.equal(item.key, "session.visibility");
  assert.equal(item.type, "choice", "a page choice is asked as a choice, never as free text");
  assert.deepEqual(item.choices, ["Public", "Private"], "the options are the page's own labels");
  await w.human.answer({ "session.visibility": "Private" });
  assert.deepEqual(made(w), { name: "gamma-repo", visibility: "Private" }, "code clicked Private in the menu and the run went on");
  const r = (await runById(w, id))!;
  assert.equal(r.status, "done", `the run ended done (${r.status})`);
  const cards = JSON.stringify(await w.human.cards());
  assert.doesNotMatch(cards, /kept repeating/, "no repeat stop");
  assert.ok(w.ext.acts.some((a) => a.runId === id && a.op === "SELECT" && a.reply === "ok"), "the choose went to the extension and worked");
});

scenario("choice:native-select-and-radio (fails before)", ROW, async (w) => {
  serve(w);
  w.model.use({
    explore_act: (req) => {
      const v = viewOf(req);
      if (v.noPage) return { op: "OPEN", url: `https://${HOST}/return`, reason: "open return page" };
      if (rowOf(v, "heading", /^Return opened$/)) return { op: "DONE", reason: "return opened" };
      const sel = v.rows.find((r) => r.role === "combobox")!;
      const radios = v.rows.filter((r) => r.role === "radio");
      const opts = (JSON.parse(`[${/options=\[(.*?)\]/.exec(sel.line)?.[1] ?? ""}]`) as string[]).filter((x) => x !== "Select");
      if (!has(v, "session.return_type")) return { op: "ASK", ask: { name: "session.return_type", label: "Return type", choices: opts }, reason: "ask return type" };
      if (!has(v, "session.quarter")) return { op: "ASK", ask: { name: "session.quarter", label: "Quarter", choices: radios.map((r) => r.label!) }, reason: "ask quarter" };
      if (sel.state !== "filled") return { op: "CHOOSE", target_id: sel.id, value: "session.return_type", reason: "choose return type" };
      if (!radios.some((r) => r.state === "filled")) return { op: "CHOOSE", target_id: radios[0]!.id, value: "session.quarter", reason: "choose quarter" };
      return { op: "CLICK", target_id: rowOf(v, "button", /^Continue$/)!.id, reason: "continue" };
    },
  });
  // The select's options are static page text (seen on every load): only static options are listed to the AI (R3).
  w.ext.statics = new Set(["Select", "GSTR-1", "GSTR-3B"].map(textHash));
  const id = await startRaw(w, "open the gst return on repo.test", "/return");
  const asked = (await missingCards(w)).at(-1)!;
  assert.deepEqual((asked.data.items as { type: string; choices?: string[] }[])[0], { key: "session.return_type", label: (asked.data.items as { label: string }[])[0]!.label, type: "choice", choices: ["GSTR-1", "GSTR-3B"] });
  await w.human.answer({ "session.return_type": "GSTR-3B" });
  const q = (await missingCards(w)).at(-1)!;
  assert.deepEqual((q.data.items as { choices?: string[] }[])[0]!.choices, ["Q1", "Q2", "Q3", "Q4"]);
  await w.human.answer({ "session.quarter": "Q3" });
  assert.deepEqual(made(w), { type: "GSTR-3B", quarter: "Q3" }, "code picked the option of the select and the radio of the group");
  assert.equal((await runById(w, id))!.status, "done");
});

scenario("choice:typed-answer-maps-to-option (fails before)", {
  ...ROW,
  world: { brainWords: (msg, _s, req) => (/^private$/i.test(msg) ? intentReply(req, { intent: "answer" }) : null) },
}, async (w) => {
  serve(w);
  w.model.use({ explore_act: (req) => repoScript()(viewOf(req)) });
  const id = await startRaw(w, "create a repository named on repo.test");
  await w.human.answer({ "session.repo_name": "delta-repo" });
  await w.human.say("private");
  assert.deepEqual(made(w), { name: "delta-repo", visibility: "Private" }, "the typed reply was mapped to the option Private by code");
  assert.equal((await runById(w, id))!.status, "done");
  assert.equal((await missingCards(w)).filter((c) => asksFor(c, /visibility/)).length, 1, "the choice card was not posted again");
});

// ── R4: words while the run waits for the owner ────────────────────────────────────────────────────────────────

/** A run that asks the visibility as plain text (an older run), then gets stuck on the menu. */
async function stuckAfterVisibility(w: World, words: string): Promise<string> {
  serve(w);
  let hinted = false;
  w.model.use({
    explore_act: (req) => {
      const v = viewOf(req);
      if (v.noPage) return { op: "OPEN", url: `https://${HOST}/new`, reason: "open new repository" };
      if (rowOf(v, "heading", /^Repository created$/)) return { op: "DONE", reason: "repository created" };
      if (!has(v, "session.visibility")) return { op: "ASK", ask: { name: "session.visibility", label: "Repository visibility" }, reason: "ask visibility" };
      if (/session\.visibility|menu/i.test(v.guide ?? "")) hinted = true;
      if (!hinted) return { op: "STUCK", reason: "no way to set visibility" };
      const opener = v.rows.find((r) => r.role === "button" && r.label !== "Continue")!;
      if (opener.label !== "[session.visibility]") return { op: "CHOOSE", target_id: opener.id, value: "session.visibility", reason: "choose visibility" };
      return { op: "CLICK", target_id: rowOf(v, "button", /^Continue$/)!.id, reason: "continue" };
    },
    brain_reply: (req) => {
      const msg = tagOf(req.text, "message").trim();
      return msg === words ? intentReply(req, { intent: "steer", hint: words }) : intentReply(req, { intent: "question" });
    },
  });
  const id = await startRaw(w, "set the repository visibility on repo.test");
  await w.human.answer({ "session.visibility": "Private" });
  const r = (await runById(w, id))!;
  assert.equal(r.status, "waiting_human", "the run is stuck and waits for the owner");
  assert.equal(r.loopState.training?.phase, "stuck");
  return id;
}

const whichTask = async (w: World) => (await w.human.cards()).find((c) => /task, or a new task\?/.test(md(c)));
const hintsOf = async (w: World, id: string) => ((await runById(w, id))!.loopState.training?.hints ?? []) as string[];

scenario("steer:at-stuck-no-which-task (fails before)", ROW, async (w) => {
  const id = await stuckAfterVisibility(w, "use the menu next to Visibility");
  await w.human.say("use the menu next to Visibility");
  assert.ok(!(await whichTask(w)), "no which-task question while the run waits for the owner");
  assert.ok((await hintsOf(w, id)).some((h) => /menu next to Visibility/.test(h)), "the words are the run's hint");
  const r = (await runById(w, id))!;
  assert.notEqual(r.loopState.training?.phase, "stuck", "the run left the stuck step");
  assert.equal(r.status, "done", `the run went on to the end (${r.status})`);
});

scenario("steer:hint-with-saved-value-resumes (fails before)", ROW, async (w) => {
  const id = await stuckAfterVisibility(w, "click on private");
  await w.human.say("click on private");
  const hints = await hintsOf(w, id);
  assert.ok(hints.some((h) => /session\.visibility/.test(h)), `the value is named, not refused: ${JSON.stringify(hints)}`);
  assert.ok(!hints.some((h) => /\bprivate\b/i.test(h.replace(/session\.visibility/g, ""))), "the value itself is never in the hint (R2)");
  assert.deepEqual(made(w), { name: "", visibility: "Private" }, "the run went on and chose it");
});

/** A sign-in page whose user name box is still empty: the password box is there, the login gate is not open yet. */
const SIGN_IN = `<!doctype html><html><head><title>Sign in</title></head><body><main><h1>Sign in to continue</h1>
<form onsubmit="return false"><label>Account id <input name="acct"></label><label>Password <input type="password" name="pw"></label>
<button type="button">Login</button></form></main></body></html>`;

scenario("steer:refused-says-why (fails before)", ROW, async (w) => {
  w.browser.serve(HOST, () => ({ html: SIGN_IN }));
  w.model.use({
    explore_act: (req) => (viewOf(req).noPage ? { op: "OPEN", url: `https://${HOST}/login`, reason: "open sign in" } : { op: "STUCK", reason: "no account id given" }),
    brain_reply: (req) => (tagOf(req.text, "message").trim() === "go ahead" ? intentReply(req, { intent: "steer", hint: "go ahead" }) : intentReply(req, { intent: "question" })),
  });
  const id = await startRaw(w, "sign in on repo.test", "/login");
  const r = (await runById(w, id))!;
  assert.equal(r.loopState.training?.phase, "stuck", `the run is stuck on the sign-in page (${r.status} ${r.loopState.training?.phase})`);
  const from = (await w.human.cards()).length;
  await w.human.say("go ahead"); // two words on a page with a password box: maybe the password, so never kept
  const after = (await w.human.cards()).slice(from);
  assert.ok(!(await whichTask(w)), "not the which-task question");
  assert.ok(after.some((c) => md(c).includes(CHOICE_TERMS.steerRefused.secretPage)), `one plain line says why and what to do: ${JSON.stringify(after)}`);
  assert.equal((await hintsOf(w, id)).length, 0, "nothing of it kept");
});

// ── R5: an opened menu is progress; an honest stop ─────────────────────────────────────────────────────────────

scenario("guard:menu-open-is-progress (fails before)", ROW, async (w) => {
  serve(w);
  let clicks = 0;
  w.model.use({
    explore_act: (req) => {
      const v = viewOf(req);
      if (v.noPage) return { op: "OPEN", url: `https://${HOST}/new`, reason: "open new repository" };
      // The incident's model: it only ever presses the visibility button (it cannot pick an item).
      clicks++;
      const opener = v.rows.find((r) => r.role === "button" && r.label === "Public")!;
      return { op: "CLICK", target_id: opener.id, reason: "open visibility menu" };
    },
  });
  const id = await startRaw(w, "make the repository private on repo.test");
  const sent = w.ext.acts.filter((a) => a.runId === id && a.op === "CLICK").length;
  assert.ok(sent >= 2, `a click that opened the menu is progress: the next click was sent (${sent} sent, ${clicks} asked)`);
  const cards = await w.human.cards();
  const text = JSON.stringify(cards);
  assert.doesNotMatch(text, /kept repeating it with no progress/, "the stop does not blame repetition");
  assert.ok(text.includes(CHOICE_TERMS.menuNotPicked), "the stop names the real reason");
  const opts = cards.flatMap((c) => ((c.data.buttons ?? []) as { label: string }[]).map((b) => b.label));
  assert.ok(opts.includes("Public") && opts.includes("Private"), `one button per option: ${JSON.stringify(opts)}`);
  assert.equal((await runById(w, id))!.status, "waiting_human");
});
