/**
 * Lane values-shortcuts (shortcuts 287, 288): values belong to the order, and the rule that tells a fact about the
 * user from a task input is set at learning time, not guessed from words.
 * - A recipe param carries `fact` (set by the tidy call); value scoping reads it before the word list.
 * - A value waiting in a chat (chat_values) expires with the chat's retention or after 30 days.
 * - A file attached before a brand-new chat has an id: the order box reserves the chat first, so the file waits in it.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { approveAndSign, expireChatValues, loadVerifiedSkill, withUser, writeSkillVersion } from "@orchesh/db";
import type { Recipe } from "@orchesh/shared";
import { POST as uploadRoute } from "@/app/api/sessions/[id]/files/route";
import { giveOrder, uploadSession } from "@/app/(app)/chat/actions";
import { appDb } from "@/lib/db";
import { q } from "../harness/checks";
import { tidyPolicy } from "../harness/brain-policy";
import { savedSubagent, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const PAN = "ABCPE1234F";

function panPdf(pan: string): File {
  const body = `BT /F1 12 Tf 72 700 Td (PAN: ${pan}) Tj ET`;
  const bytes = Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${body.length} >>\nstream\n${body}\nendstream\nendobj\ntrailer\n<<>>\n%%EOF\n`, "latin1");
  return new File([bytes], "client.pdf", { type: "application/pdf" });
}

async function upload(w: World, sessionId: string, file: File, scope: { chatId?: string } = {}) {
  const form = new FormData();
  form.set("name", "file.pan_card");
  form.set("file", file);
  if (scope.chatId) form.set("chatId", scope.chatId);
  const res = await w.as(() => uploadRoute(new Request(`http://app.bench.test/api/sessions/${sessionId}/files`, { method: "POST", body: form }), { params: Promise.resolve({ id: sessionId }) }));
  return { status: res.status, body: (await res.json()) as { ok: boolean; values?: string[]; error?: string } };
}

const profileNames = async (w: World) => (await q<{ name: string }>(w, `select name from profile_values where user_id = '${w.user.id}' order by name`)).map((r) => r.name);
const chatNames = async (w: World, chatId: string) => (await q<{ name: string }>(w, `select name from chat_values where chat_id = '${chatId}' order by name`)).map((r) => r.name);

scenario("values:tidy-marks-params-fact-or-task-input", { invariants: false }, async (w) => {
  // The tidy call names the values that are facts about the user; the saved recipe's params carry `fact`.
  w.model.use({ recipe_tidy: (req) => ({ ...(tidyPolicy(req) as object), facts: ["session.contact", "session.not_in_any_step"] }) });
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const [k] = await q<{ id: string }>(w, `select id from skills where subagent_id = '${sub.id}' order by version desc limit 1`);
  const sk = await withUser(appDb(), w.user.id, (tx) => loadVerifiedSkill(tx, k!.id));
  const flags = Object.fromEntries((sk.recipe.params ?? []).map((p) => [p.name, p.fact]));
  assert.deepEqual(flags, { contact: true, message: false }, "a fact the tidy named is true, every other param is a task input");
  assert.ok(!JSON.stringify(sk.recipe).includes("not_in_any_step"), "a name no step uses cannot become a fact");
});

scenario("values:recipe-flag-decides-profile-or-chat", {
  invariants: { secrets: ["Asha Fakename", "husnsong", PAN] },
  world: {
    brainWords: (msg) => {
      if (/^director please/i.test(msg)) return { reply: "Director name?", tools: [{ name: "ask_value", value_name: "session.director_name", label: "director name", why: "for the form" }] };
      if (/^pan please/i.test(msg)) return { reply: "PAN?", tools: [{ name: "ask_value", value_name: "session.pan", label: "PAN", why: "for the form" }] };
      if (/^email please/i.test(msg)) return { reply: "Email?", tools: [{ name: "ask_value", value_name: "session.email", label: "email", why: "for the form" }] };
      return null;
    },
  },
}, async (w) => {
  // The word list alone: director_name is not a fact (asked per order), pan and email are. A saved skill declares
  // director_name a fact and pan a task input: the flag wins; email (declared nowhere) still goes by the word list.
  await w.human.say("director please");
  const chatA = w.human.chatId!;
  await w.human.answer({ "session.director_name": "Asha Fakename" });
  assert.deepEqual(await profileNames(w), [], "before any skill declares it: a task input, waits in the chat");
  assert.deepEqual(await chatNames(w, chatA), ["session.director_name"]);

  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const [k] = await q<{ id: string; v: number }>(w, `select id, version as v from skills where subagent_id = '${sub.id}' order by version desc limit 1`);
  const base = await withUser(appDb(), w.user.id, (tx) => loadVerifiedSkill(tx, k!.id));
  const recipe: Recipe = {
    ...base.recipe,
    params: [...(base.recipe.params ?? []), { name: "director_name", type: "text", required: true, fact: true }, { name: "pan", type: "text", required: true, fact: false }],
  };
  await withUser(appDb(), w.user.id, async (tx) => {
    const v = await writeSkillVersion(tx, { userId: w.user.id, subagentId: sub.id, files: { "recipe.json": recipe, "fieldmap.json": base.fieldmap, "gates.json": base.gates } });
    await approveAndSign(tx, { skillId: v.id, userId: w.user.id });
  });

  await w.human.newChat();
  const chatB = w.human.chatId!;
  await w.human.say("director please");
  await w.human.answer({ "session.director_name": "Asha Fakename" });
  assert.deepEqual(await profileNames(w), ["profile.director_name"], "the skill declares it a fact: the profile");
  await w.human.say("pan please");
  await w.human.answer({ "session.pan": PAN });
  assert.deepEqual(await profileNames(w), ["profile.director_name"], "the skill declares pan a task input: not the profile");
  assert.ok((await chatNames(w, chatB)).includes("session.pan"), "it waits in the chat");
  await w.human.say("email please");
  await w.human.answer({ "session.email": "asha@example.com" });
  assert.deepEqual(await profileNames(w), ["profile.director_name", "profile.email"], "declared nowhere: the word list");

  // A file given outside any order follows the same rule.
  const s = await withUser(appDb(), w.user.id, async (tx) => (await import("@/lib/orchestrator-chat")).userSession(tx, w.user.id));
  const up = await upload(w, s.id, panPdf("ABCPF9999K"));
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.ok(!(await profileNames(w)).includes("profile.pan"), "a file's PAN is a task input by the skill's flag: never the profile");
});

scenario("values:waiting-chat-values-expire", { invariants: { secrets: [PAN] } }, async (w) => {
  // A value that waits in a chat for its next run does not wait forever: it goes after 30 days, or sooner when the
  // user's session retention is shorter, or when its work session is past delete_after; its vault row goes with it.
  const a = (await waOrder(w, WA))!;
  const chatA = w.human.chatId!;
  const r = await upload(w, a.sessionId, panPdf(PAN), { chatId: chatA });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(await chatNames(w, chatA), ["session.pan"]);
  assert.equal(await expireChatValues(w.db.owner), 0, "a fresh value stays");
  assert.deepEqual(await chatNames(w, chatA), ["session.pan"]);

  await q(w, `update chat_values set updated_at = now() - interval '29 days' where chat_id = '${chatA}'`);
  assert.equal(await expireChatValues(w.db.owner), 0, "29 days: still waiting");
  await q(w, `update chat_values set updated_at = now() - interval '31 days' where chat_id = '${chatA}'`);
  const [tok] = await q<{ t: string }>(w, `select vault_token as t from chat_values where chat_id = '${chatA}'`);
  assert.equal(await expireChatValues(w.db.owner), 1, "31 days: expired");
  assert.deepEqual(await chatNames(w, chatA), []);
  assert.deepEqual(await q(w, `select 1 from pii_vault where token = '${tok!.t}'`), [], "its vault row went with it");

  // The chat's retention is shorter: the user keeps sessions 7 days.
  await upload(w, a.sessionId, panPdf(PAN), { chatId: chatA });
  await q(w, `update users set settings = settings || '{"sessionRetentionDays": 7}'::jsonb where id = '${w.user.id}'`);
  await q(w, `update chat_values set updated_at = now() - interval '8 days' where chat_id = '${chatA}'`);
  assert.equal(await expireChatValues(w.db.owner), 1, "8 days with a 7-day retention: expired");

  // Its work session is past delete_after.
  await upload(w, a.sessionId, panPdf(PAN), { chatId: chatA });
  await q(w, `update work_sessions set delete_after = now() - interval '1 day' where id = '${a.sessionId}'`);
  assert.equal(await expireChatValues(w.db.owner), 1, "a session past delete_after: its waiting values go");
  assert.deepEqual(await chatNames(w, chatA), []);
});

scenario("values:file-before-the-chat-has-an-id-waits-in-the-chat", { invariants: { secrets: [PAN] } }, async (w) => {
  // Shortcut 287: the first thing a user does in a brand-new chat is attach a file. The order box asks for the upload
  // session; the chat is made (or found) THEN and its id comes back, so the file is for that chat's order, not "outside
  // any order" (which would put the PAN in the profile).
  assert.deepEqual(await q(w, `select id from chats where user_id = '${w.user.id}'`), [], "the user has no chat yet");
  const s = await w.as(() => uploadSession({}));
  assert.ok(s.sessionId && s.chatId, JSON.stringify(s));
  const up = await upload(w, s.sessionId!, panPdf(PAN), { chatId: s.chatId });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.deepEqual(await profileNames(w), [], "never the profile");
  assert.deepEqual(await chatNames(w, s.chatId!), ["session.pan"], "it waits in the chat");
  // The order that follows (pinned to the chat the box reserved) is that chat's first run and takes the value.
  const r = await w.as(() => giveOrder({ text: WA, chatId: s.chatId }));
  assert.ok(!r.error, JSON.stringify(r));
  const [run] = await q<{ id: string }>(w, `select id from runs where chat_id = '${s.chatId}' order by created_at desc limit 1`);
  const [taken] = await q<{ name: string }>(w, `select name from run_values where run_id = '${run!.id}' and name = 'session.pan' and text_hash is not null`);
  assert.equal(taken?.name, "session.pan", "the chat's first run took the file's value");
  assert.deepEqual(await chatNames(w, s.chatId!), []);

  // A session of the user's own and a chat that is not the user's: refused.
  const bad = await w.as(() => uploadSession({ chatId: "0190a000-0000-7000-8000-0000000000ff" }));
  assert.ok(bad.error && !bad.chatId, "a chat that is not the user's is refused");
  const badSession = await w.as(() => uploadSession({ sessionId: "0190a000-0000-7000-8000-0000000000fe" }));
  assert.ok(badSession.error && !badSession.chatId && !badSession.sessionId, "a session that is not the user's is refused, not a crash");
});
