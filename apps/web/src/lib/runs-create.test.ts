// CORE2-5 phase 2: POST /api/runs takes the chat the run belongs to (runs.chat_id): its slot and cards go by it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { zCreateRun } from "./runs-create.ts";

const SUB = "0190a000-0000-7000-8000-000000000091";
const CHAT = "0190a000-0000-7000-8000-000000000092";

test("phase 2: POST /api/runs accepts an optional chatId (the run's chat) next to the subagent", () => {
  assert.deepEqual(zCreateRun.parse({ subagentId: SUB, chatId: CHAT }), { subagentId: SUB, chatId: CHAT });
  assert.deepEqual(zCreateRun.parse({ subagentId: SUB }), { subagentId: SUB });
  assert.equal(zCreateRun.safeParse({ subagentId: SUB, chatId: "chat-a" }).success, false, "a chat id is a uuid");
  assert.equal(zCreateRun.safeParse({ subagentId: SUB, other: 1 }).success, false, "no unknown keys");
});
