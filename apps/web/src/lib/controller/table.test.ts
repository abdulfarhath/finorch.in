// CORE2-2 (SPEC-5 §6.1-6.4 + A1, A7, A8; D-core2-2a): every cell of the controller table, in every run mode, and the
// derived state. The expected grid below is written from SPEC-5 §6.3 by hand (not from table.ts): a change of one
// cell needs a change here too (tests are locked, loop-engineer rule 5).
import assert from "node:assert/strict";
import { test } from "node:test";
import { ENUMS, type RunMode } from "@orchesh/shared";
import { INTENT_NAMES, zIntent, type Intent, type IntentName } from "./intent";
import { deriveState, STATE_KEYS, stateKey, type ControllerFacts, type ControllerState, type StateKey } from "./state";
import { ACTION_KINDS, allowedIntents, cellOf, decide, MODE_CELLS, MODE_KEYS, TABLE, type TableRow } from "./table";

const MODES = ENUMS.runMode;

/** A state for one row, mode and flags (what deriveState gives for that row). */
function stateFor(key: StateKey, mode: RunMode | null, o: { chatSkill?: boolean; parkedRunId?: string | null } = {}): ControllerState {
  const wait = key.startsWith("wait:") ? (key.slice(5) as ControllerState["wait"]) : null;
  return {
    name: wait ? "waiting_user" : (key as ControllerState["name"]), wait, mode, runId: key === "idle" ? null : "run-1",
    gateId: key === "wait:approve" ? "gate-1" : null, gateKind: key === "wait:approve" ? "SUBMIT" : null, stuckLoad: false,
    parkKind: key === "parked" ? "pause" : null, secretField: false, parkedRunId: o.parkedRunId ?? null, chatSkill: o.chatSkill ?? false,
  };
}

/** A sample intent with valid args for each name. */
const SAMPLE: Record<IntentName, Intent> = {
  answer: { intent: "answer" }, steer: { intent: "steer", hint: "search the name first" }, confirm_done: { intent: "confirm_done" },
  retry_step: { intent: "retry_step" }, approve: { intent: "approve" }, decline: { intent: "decline", instead: "change the message to hello" },
  new_order: { intent: "new_order", order: "play husn song on youtube" }, side_task: { intent: "side_task", order: "check my email" },
  stop: { intent: "stop" }, pause: { intent: "pause" }, resume: { intent: "resume" }, rule: { intent: "rule", rule: "always search first" },
  save: { intent: "save", name: "message chinnu" }, question: { intent: "question" },
};

test("the table has every state row and every intent column (14 x 14 = 196 cells)", () => {
  assert.deepEqual(Object.keys(TABLE), [...STATE_KEYS]);
  for (const k of STATE_KEYS) assert.deepEqual(Object.keys(TABLE[k]), [...INTENT_NAMES], k);
  assert.equal(STATE_KEYS.length * INTENT_NAMES.length, 196);
});

test("a row with a missing cell is a compile error (pnpm typecheck checks this file)", () => {
  const { question: _q, ...noQuestion } = TABLE.idle;
  // @ts-expect-error idle has no `question` cell: TypeScript refuses the table
  const broken = { ...TABLE, idle: noQuestion } satisfies Record<StateKey, TableRow>;
  assert.equal(Object.keys(broken.idle).length, INTENT_NAMES.length - 1);
});

test("demo / prepare change confirm_done, retry_step, approve, decline on MODE_KEYS rows only (never login, code, manual)", () => {
  for (const mode of ["demo", "prepare"] as const) {
    for (const key of STATE_KEYS) {
      for (const intent of INTENT_NAMES) {
        const base = cellOf(stateFor(key, "replay", { chatSkill: true }), intent);
        const got = cellOf(stateFor(key, mode, { chatSkill: true }), intent);
        const changes = MODE_KEYS.has(key) && (intent === "confirm_done" || intent === "retry_step" || intent === "approve" || intent === "decline");
        assert.equal(got, changes ? MODE_CELLS[mode][intent] : base, `${mode} ${key} x ${intent}`);
      }
    }
  }
  for (const key of ["wait:login", "wait:code", "wait:manual"] as const) {
    assert.ok(!MODE_KEYS.has(key), key);
    for (const mode of ["demo", "prepare"] as const) assert.equal(cellOf(stateFor(key, mode), "confirm_done"), "check_wait", `${mode} ${key}`);
  }
  assert.deepEqual(MODE_CELLS.demo, { confirm_done: "end_recording", retry_step: "record_again", approve: null, decline: null });
  assert.deepEqual(MODE_CELLS.prepare, { confirm_done: "step_by_you", retry_step: "show_copy_card", approve: null, decline: null });
});

test("flags: idle retry_step only when the chat owns a skill; with a parked run a side task goes to a new chat", () => {
  for (const mode of [null, ...MODES]) {
    assert.equal(cellOf(stateFor("idle", mode, { chatSkill: false }), "retry_step"), null);
    assert.equal(cellOf(stateFor("idle", mode, { chatSkill: true }), "retry_step"), "run_again");
  }
  for (const key of STATE_KEYS) {
    if (TABLE[key].side_task !== "park_and_start") continue;
    assert.equal(cellOf(stateFor(key, "replay", { parkedRunId: "run-0" }), "side_task"), "new_chat", key);
  }
});

test("allowedIntents = exactly the intents decide() acts on; a disallowed intent runs nothing (every state x mode)", () => {
  for (const mode of [null, ...MODES]) {
    for (const key of STATE_KEYS) {
      for (const flags of [{}, { chatSkill: true }, { parkedRunId: "run-0" }]) {
        const s = stateFor(key, mode, flags);
        const allowed = allowedIntents(s);
        for (const name of INTENT_NAMES) {
          const a = decide(s, SAMPLE[name]);
          if (allowed.includes(name)) {
            assert.notEqual(a.kind, "not_allowed", `${mode} ${key} ${name}`);
            assert.ok((ACTION_KINDS as readonly string[]).includes(a.kind));
            assert.deepEqual(a.intent, SAMPLE[name], "the action keeps the intent's args");
          } else {
            assert.equal(a.kind, "not_allowed", `${mode} ${key} ${name}`);
            assert.ok(a.kind === "not_allowed" && a.allowed.join() === allowed.join(), "not_allowed names what is allowed");
          }
        }
        // question and rule are allowed everywhere: every message gets a reply (I8)
        assert.ok(allowed.includes("question") && allowed.includes("rule"), `${mode} ${key}`);
      }
    }
  }
});

test("safety cells: a click only at the approve wait; answer never at a login / code / manual wait (R4); stop never after the end", () => {
  for (const key of STATE_KEYS) {
    assert.equal(TABLE[key].approve === "approve_click", key === "wait:approve", `the approve click in ${key}`);
    assert.equal(TABLE[key].approve !== null, key === "wait:approve" || key === "wait:review", `approve in ${key}`);
    assert.equal(TABLE[key].decline !== null, key === "wait:approve" || key === "wait:review", `decline in ${key}`);
  }
  assert.equal(TABLE["wait:review"].approve, "confirm_review", "at the field review, yes = the values are right; the approve card comes next");
  for (const key of ["wait:login", "wait:code", "wait:manual"] as const) {
    assert.equal(TABLE[key].answer, null);
    assert.equal(TABLE[key].steer, "keep_hint", "words never end the user's own step");
  }
  for (const key of ["idle", "done", "failed"] as const) assert.equal(TABLE[key].stop, null);
});

test("every action kind is used by some cell", () => {
  const used = new Set<string>();
  for (const key of STATE_KEYS) for (const i of INTENT_NAMES) if (TABLE[key][i]) used.add(TABLE[key][i]!);
  for (const m of Object.values(MODE_CELLS)) for (const v of Object.values(m)) if (v) used.add(v);
  assert.deepEqual(ACTION_KINDS.filter((k) => !used.has(k)), []);
});

// ── the intent schema ──

test("zIntent: args are checked, unknown intents and empty words are refused", () => {
  assert.ok(zIntent.safeParse({ intent: "steer", hint: "search first" }).success);
  assert.ok(!zIntent.safeParse({ intent: "steer", hint: "  " }).success);
  assert.ok(!zIntent.safeParse({ intent: "steer" }).success);
  assert.ok(!zIntent.safeParse({ intent: "click_send" }).success);
  assert.ok(!zIntent.safeParse({ intent: "new_order", order: "x".repeat(401) }).success);
  assert.ok(zIntent.safeParse({ intent: "decline" }).success, "a plain no");
  assert.ok(!zIntent.safeParse({ intent: "answer", option: 0 }).success);
});

// ── deriveState (SPEC-5 §6.1 + A1, A8) ──

const run = (r: Partial<NonNullable<ControllerFacts["run"]>> & Pick<NonNullable<ControllerFacts["run"]>, "status">): ControllerFacts["run"] =>
  ({ id: "run-1", mode: "training", ...r });
const facts = (r: ControllerFacts["run"], o: Partial<ControllerFacts> = {}): ControllerFacts => ({ run: r, parkedRunId: null, ...o });
const key = (f: ControllerFacts) => stateKey(deriveState(f));

test("deriveState: no run / start question / working", () => {
  assert.equal(key(facts(null)), "idle");
  assert.equal(key(facts(null, { startAsk: true })), "starting");
  assert.equal(key(facts(run({ status: "queued" }))), "starting");
  assert.equal(key(facts(run({ status: "running", phase: "explore" }))), "running");
});

test("deriveState: each wait kind from the open gate, then the training phase", () => {
  const w = (o: Partial<NonNullable<ControllerFacts["run"]>>) => key(facts(run({ status: "waiting_human", ...o })));
  assert.equal(w({ openGate: { id: "g", kind: "SUBMIT" } }), "wait:approve");
  assert.equal(key(facts(run({ status: "ready_to_submit", phase: "review" }))), "wait:review", "a field review with no gate is not an approve wait");
  assert.equal(key(facts(run({ status: "ready_to_submit", phase: "gate", openGate: { id: "g", kind: "SUBMIT" } }))), "wait:approve");
  assert.equal(w({ openGate: { id: "g", kind: "LOGIN" } }), "wait:login");
  for (const k of ["CAPTCHA", "OTP", "AADHAAR"]) assert.equal(w({ openGate: { id: "g", kind: k } }), "wait:code", k);
  for (const k of ["PAYMENT", "DSC", "EVC", "GSK", "BLOCKED", "PORTAL_DOWN", "SETUP"]) assert.equal(w({ openGate: { id: "g", kind: k } }), "wait:manual", k);
  assert.equal(w({ openGate: { id: "g", kind: "MISSING_DATA" }, mode: "replay" }), "wait:answer");
  assert.equal(w({ phase: "ask" }), "wait:answer");
  assert.equal(w({ phase: "rule" }), "wait:answer", "A8: the rule card folds into answer");
  assert.equal(w({ phase: "stuck" }), "wait:stuck");
  assert.equal(w({ phase: "away" }), "wait:manual");
  const s = deriveState(facts(run({ status: "waiting_human", phase: "stuck", stuckLoad: true })));
  assert.ok(s.stuckLoad);
  assert.equal(deriveState(facts(run({ status: "waiting_human", openGate: { id: "gate-9", kind: "SUBMIT" } }))).gateId, "gate-9");
});

test("deriveState A1: paused means parked only for user pause / take over / side task", () => {
  for (const reason of ["user", "take_over", "side_task", null] as const) {
    const s = deriveState(facts(run({ status: "paused", pauseReason: reason })));
    assert.equal(stateKey(s), "parked", String(reason));
    assert.equal(s.runId, "run-1");
    assert.equal(s.parkKind, reason === "side_task" ? "side_task" : "pause");
  }
  assert.equal(key(facts(run({ status: "paused", mode: "replay", pauseReason: "page_changed" }))), "needs_repair");
  assert.equal(key(facts(run({ status: "paused", mode: "training", pauseReason: "page_changed" }))), "wait:stuck", "§6.4: learning never needs repair");
  assert.equal(key(facts(run({ status: "paused", pauseReason: "setup" }))), "wait:manual", "A1: token cap / site rule / could not open");
});

test("deriveState: needs_repair (CORE2-5 status) only for replay; learning gets a manual step", () => {
  assert.equal(key(facts(run({ status: "needs_repair", mode: "replay" }))), "needs_repair");
  assert.equal(key(facts(run({ status: "needs_repair", mode: "training" }))), "wait:stuck");
});

test("deriveState: ended runs, review closed, and a parked run after the side task", () => {
  assert.equal(key(facts(run({ status: "done" }))), "done");
  assert.equal(key(facts(run({ status: "done", reviewClosed: true }))), "idle");
  assert.equal(key(facts(run({ status: "failed" }))), "failed");
  assert.equal(key(facts(run({ status: "stopped" }))), "failed");
  // The side task ended: "Back to …?" — the parked run is the one that resumes.
  const back = deriveState(facts(run({ status: "done" }), { parkedRunId: "run-0" }));
  assert.equal(stateKey(back), "parked");
  assert.equal(back.runId, "run-0");
  assert.equal(back.parkKind, "side_task", "resume = unpark");
  // The side task still works: its own state, with the parked run as a flag.
  const side = deriveState(facts(run({ status: "running" }), { parkedRunId: "run-0" }));
  assert.equal(stateKey(side), "running");
  assert.equal(side.parkedRunId, "run-0");
  assert.equal(cellOf(side, "side_task"), "new_chat", "one parked run per chat");
});

test("deriveState: a password field on the page (no gate) is a secret field, only for an open run", () => {
  assert.equal(deriveState(facts(run({ status: "running", secretField: true }))).secretField, true);
  assert.equal(deriveState(facts(run({ status: "running" }))).secretField, false);
  assert.equal(deriveState(facts(run({ status: "done", secretField: true }))).secretField, false);
});

test("parked: a user pause + a new order parks the paused run first (\"Back to …?\" comes); an already parked side task just starts", () => {
  assert.equal(cellOf(stateFor("parked", "training"), "new_order"), "park_and_start");
  assert.equal(cellOf(stateFor("parked", "training"), "side_task"), "park_and_start");
  const side = { ...stateFor("parked", null), parkKind: "side_task" as const };
  assert.equal(cellOf(side, "new_order"), "start");
  assert.equal(cellOf(side, "side_task"), "start");
});

test("deriveState: the mode and the chat's skill pass through", () => {
  const s = deriveState(facts(run({ status: "running", mode: "demo" }), { chatSkill: true }));
  assert.equal(s.mode, "demo");
  assert.equal(s.chatSkill, true);
  assert.equal(cellOf(s, "confirm_done"), "end_recording");
  assert.equal(deriveState(facts(null)).mode, null);
});
