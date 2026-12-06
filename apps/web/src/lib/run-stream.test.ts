import assert from "node:assert/strict";
import { test } from "node:test";
import { chatStreamHandler, liveLine, type StreamView } from "./chat-stream";
import { readNdjson, type RunStreamEvent } from "./run-stream";

const RUN = "4b1a7c2e-1f0a-4c3e-9a8b-2d6e5f7a8b9c";

function chunks(parts: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const p of parts) c.enqueue(enc.encode(p));
      c.close();
    },
  });
}

test("reader joins a line split across two chunks and skips a bad line", async () => {
  const got: unknown[] = [];
  await readNdjson(chunks(['{"type":"end","ru', 'nId":"a"}\nnot json\n\n{"type":"end","runId":"b"}\n']), (e) => got.push(e));
  assert.deepEqual(got, [{ type: "end", runId: "a" }, { type: "end", runId: "b" }]);
});

test("reader keeps a last line that has no newline", async () => {
  const got: unknown[] = [];
  await readNdjson(chunks(['{"type":"end","runId":"a"}']), (e) => got.push(e));
  assert.deepEqual(got, [{ type: "end", runId: "a" }]);
});

const view = (over: Partial<StreamView> = {}): StreamView => ({
  run: { id: RUN, status: "running", live: false },
  subagent: { agent: "GST", subagentId: "sub-1" },
  steps: [{ intent: "open the return", state: "done" }, { intent: "fill the table", state: "working" }],
  stepsDone: 1,
  stepsExpected: 6,
  ...over,
});

test("route refuses without a session", async () => {
  let loaded = false;
  const GET = chatStreamHandler({ userId: async () => null, view: async () => { loaded = true; return view(); } });
  const res = await GET(new Request(`http://x/api/chat/stream?runId=${RUN}`));
  assert.equal(res.status, 401);
  assert.equal(loaded, false);
});

test("route refuses a bad run id", async () => {
  const GET = chatStreamHandler({ userId: async () => "u1", view: async () => view() });
  const res = await GET(new Request("http://x/api/chat/stream?runId=nope"));
  assert.equal(res.status, 404);
});

test("route streams dispatch, status and end as NDJSON", async () => {
  const GET = chatStreamHandler({ userId: async () => "u1", view: async () => view(), pollMs: 1 });
  const res = await GET(new Request(`http://x/api/chat/stream?runId=${RUN}`));
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /application\/x-ndjson/);
  const got: RunStreamEvent[] = [];
  await readNdjson(res.body!, (e) => got.push(e));
  assert.deepEqual(got.map((e) => e.type), ["dispatch", "status", "end"]);
  assert.deepEqual(got[0], { type: "dispatch", runId: RUN, agent: "GST", subagentId: "sub-1" });
  assert.equal(got[1]?.type === "status" && got[1].line, "Step 2 of about 6: fill the table");
});

test("live line without an expected count or a step", () => {
  assert.equal(liveLine(view({ stepsExpected: null })), "Step 2: fill the table");
  assert.equal(liveLine(view({ steps: [] , stepsDone: 0 })), "Step 1 of about 6");
});

// M9 H5: a run that waits for the user says what for, not "Step N of about M".
test("H5: a waiting run's line says what it waits for", () => {
  const wait = { run: { id: RUN, status: "waiting_human" as const, live: true } };
  assert.equal(liveLine(view({ ...wait, gate: { kind: "SUBMIT" }, site: "web.whatsapp.com" })), "waiting for you: press Send on WhatsApp");
  assert.equal(liveLine(view({ ...wait, yourTurn: [{ runId: RUN, ask: true }] })), "waiting for you: a value");
  assert.equal(liveLine(view({ ...wait, yourTurn: [{ runId: "other", ask: true }] })), "waiting for you: a step");
  assert.equal(liveLine(view(wait)), "waiting for you: a step");
  assert.equal(liveLine(view({ run: { id: RUN, status: "ready_to_submit", live: true } })), "waiting for you: check the fields");
  assert.equal(liveLine(view()), "Step 2 of about 6: fill the table");
});

// CORE2-5 RN-5: "needs repair: step n" is its own line, never "waiting for you" and never only "paused".
test("RN-5: a run that needs repair says which step", () => {
  const repair = { run: { id: RUN, status: "needs_repair" as const, live: false } };
  assert.equal(liveLine(view({ ...repair, stepsDone: 3 })), "needs repair: step 4");
  assert.doesNotMatch(liveLine(view(repair)), /waiting for you|paused/);
});
