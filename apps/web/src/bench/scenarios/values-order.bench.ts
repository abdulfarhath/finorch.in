/**
 * CORE2-1b (SPEC-5 §5.1, D-core2-1b1..4): values belong to the ORDER, not the profile. Owner's case: "client A's PAN
 * can fill client B's run" and "the husn song comes back in every order".
 * - A file given for a run (its missing_data card) fills that run only; a file attached in a chat with no run open
 *   waits for that chat's next run; only a file given outside any order fills the profile, with profile facts only.
 * - The brain's ask with no run open: a profile fact (PAN) goes to the profile, a task input (song name) waits in the
 *   chat for its next run, never the profile and never another chat.
 * - Migration 0022 takes 0021's task answers (session.song_name) back out of the profile.
 * - The profile work session is found by kind, one per user, whatever a session is titled.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  createWorkSession, defaultWorkSession, profileSession, putSessionValue, readProfileValueForTyping, readRunValueForTyping, withUser,
} from "@orchesh/db";
import { isProfileFactName } from "@orchesh/shared";
import { POST as uploadRoute } from "@/app/api/sessions/[id]/files/route";
import { appDb } from "@/lib/db";
import { q } from "../harness/checks";
import { lastRun, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const PAN_A = "ABCPE1234F";

/** A text PDF that holds one PAN (canary-like test value), as a portal certificate would. */
function panPdf(pan: string): File {
  const body = `BT /F1 12 Tf 72 700 Td (PAN: ${pan}) Tj ET`;
  const bytes = Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${body.length} >>\nstream\n${body}\nendstream\nendobj\ntrailer\n<<>>\n%%EOF\n`, "latin1");
  return new File([bytes], "client.pdf", { type: "application/pdf" });
}

/** POST /api/sessions/:id/files as the signed-in user, with the order the file is given for. */
async function upload(w: World, sessionId: string, name: string, file: File, scope: { runId?: string; chatId?: string } = {}) {
  const form = new FormData();
  form.set("name", name);
  form.set("file", file);
  if (scope.runId) form.set("runId", scope.runId);
  if (scope.chatId) form.set("chatId", scope.chatId);
  const res = await w.as(() => uploadRoute(new Request(`http://app.bench.test/api/sessions/${sessionId}/files`, { method: "POST", body: form }), {
    params: Promise.resolve({ id: sessionId }),
  }));
  return { status: res.status, body: (await res.json()) as { ok: boolean; values?: string[]; error?: string } };
}

const profileNames = async (w: World) =>
  (await q<{ name: string }>(w, `select name from profile_values where user_id = '${w.user.id}' order by name`)).map((r) => r.name);
const chatNames = async (w: World, chatId: string) =>
  (await q<{ name: string }>(w, `select name from chat_values where chat_id = '${chatId}' order by name`)).map((r) => r.name);
const runRows = async (w: World, runId: string) =>
  q<{ name: string; source: string }>(w, `select name, source from run_values where run_id = '${runId}' and text_hash is not null order by name`);
const typedFor = (w: World, runId: string, name: string) => withUser(appDb(), w.user.id, async (tx) => (await readRunValueForTyping(tx, runId, name))?.value ?? null);

scenario("values:file-belongs-to-its-order", { invariants: { secrets: [PAN_A] } }, async (w) => {
  // Order A (client A) runs; the user gives client A's PAN as a file FOR run A. Run B (client B) never gets it, and
  // neither does the profile.
  const a = (await waOrder(w, WA))!;
  const chatA = w.human.chatId!;
  const ra = await upload(w, a.sessionId, "file.pan_card", panPdf(PAN_A), { runId: a.id });
  assert.equal(ra.status, 200, JSON.stringify(ra.body));
  assert.deepEqual(ra.body.values, ["session.pan"]);
  assert.deepEqual((await runRows(w, a.id)).filter((r) => r.name === "session.pan"), [{ name: "session.pan", source: "upload" }], "the PAN is run A's");
  assert.deepEqual(await profileNames(w), [], "a file of an order never fills the profile");
  await w.human.newChat();
  const b = (await waOrder(w, "message husn saying hello on whatsapp"))!;
  assert.notEqual(a.id, b.id);
  assert.equal(await typedFor(w, b.id, "session.pan"), null, "client A's PAN never fills client B's run");
  assert.equal(await typedFor(w, a.id, "session.pan"), PAN_A);

  // A run of another session is refused (the file and its run must agree).
  const other = await withUser(appDb(), w.user.id, (tx) => createWorkSession(tx, { userId: w.user.id, title: "other" }));
  const bad = await upload(w, other.id, "file.pan_card", panPdf(PAN_A), { runId: a.id });
  assert.equal(bad.status, 400, "a run of another session is refused");

  // A file attached in chat A with no run open waits for chat A's NEXT run (not the profile, not chat B).
  const rc = await upload(w, a.sessionId, "file.pan_card", panPdf("ABCPF9999K"), { chatId: chatA });
  assert.equal(rc.status, 200, JSON.stringify(rc.body));
  assert.deepEqual(await chatNames(w, chatA), ["session.pan"]);
  assert.deepEqual(await profileNames(w), []);
  w.human.open(chatA);
  await waOrder(w, "message chinnu saying bye on whatsapp", { chatId: chatA });
  const a2 = (await lastRun(w))!;
  assert.notEqual(a2.id, a.id);
  assert.deepEqual((await runRows(w, a2.id)).filter((r) => r.name === "session.pan"), [{ name: "session.pan", source: "upload" }], "the chat's next run took it");
  assert.equal(await typedFor(w, a2.id, "session.pan"), "ABCPF9999K");
  assert.deepEqual(await chatNames(w, chatA), [], "it left the chat");
  const vaultLeft = await q<{ n: number }>(w, `select count(*)::int as n from pii_vault v where v.user_id = '${w.user.id}' and not exists (select 1 from run_values r where r.vault_token = v.token) and not exists (select 1 from profile_values p where p.vault_token = v.token) and not exists (select 1 from chat_values c where c.vault_token = v.token) and not exists (select 1 from session_values s where s.vault_token = v.token)`);
  assert.equal(vaultLeft[0]!.n, 0, "no vault row is left without its value");

  // Only a file given outside any order fills the profile, with profile facts only.
  const rp = await upload(w, a.sessionId, "file.my_pan", panPdf(PAN_A));
  assert.equal(rp.status, 200);
  assert.deepEqual(await profileNames(w), ["profile.pan"]);
});

scenario("values:ask-with-no-run-belongs-to-the-chat", {
  invariants: { secrets: [PAN_A, "husnsong"] },
  world: {
    brainWords: (msg) => {
      if (/^i want a song played/i.test(msg)) return { reply: "Which song?", tools: [{ name: "ask_value", value_name: "session.song_name", label: "song name", why: "to play it" }] };
      if (/^use my pan/i.test(msg)) return { reply: "What is your PAN?", tools: [{ name: "ask_value", value_name: "session.pan", label: "PAN", why: "for the form" }] };
      return null;
    },
  },
}, async (w) => {
  // The brain asks with no run open. A task input (song name) waits in THIS chat for its next run; a profile fact
  // (PAN) goes to the profile. Another chat's run never gets the song.
  await w.human.say("i want a song played");
  const chatA = w.human.chatId!;
  const asked = (await w.human.cards()).filter((c) => c.t === "missing_data").at(-1)!;
  assert.equal(asked.data.runId, undefined, "no run is open");
  const r1 = await w.human.answer({ "session.song_name": "husnsong" });
  assert.ok(!("error" in r1 && r1.error), JSON.stringify(r1));
  assert.deepEqual(await profileNames(w), [], "a task input never becomes a profile value");
  assert.deepEqual(await chatNames(w, chatA), ["session.song_name"], "it waits in the chat");
  await w.human.say("use my pan");
  await w.human.answer({ "session.pan": PAN_A });
  assert.deepEqual(await profileNames(w), ["profile.pan"], "a profile fact goes to the profile");
  assert.deepEqual(await chatNames(w, chatA), ["session.song_name"]);

  // Chat B: its run gets the profile PAN, never chat A's song.
  await w.human.newChat();
  const b = (await waOrder(w, WA))!;
  assert.equal(await typedFor(w, b.id, "session.song_name"), null, "another chat's run never gets it");
  assert.equal(await typedFor(w, b.id, "session.pan"), PAN_A, "the profile PAN serves every run");
  assert.deepEqual(await chatNames(w, chatA), ["session.song_name"]);

  // Chat A's next run takes it, as its own value.
  w.human.open(chatA);
  const a = (await waOrder(w, "message husn saying hello on whatsapp", { chatId: chatA }))!;
  assert.notEqual(a.id, b.id);
  assert.deepEqual((await runRows(w, a.id)).filter((r) => r.name === "session.song_name"), [{ name: "session.song_name", source: "you" }]);
  assert.equal(await typedFor(w, a.id, "session.song_name"), "husnsong");
  assert.deepEqual(await chatNames(w, chatA), [], "it left the chat");
  assert.deepEqual(await profileNames(w), ["profile.pan"], "still only the PAN in the profile");
});

/** The statements of a migration from `first` (a statement that includes it) to `last` (one that starts with it). */
function migrationSteps(file: string, first: string, last: string): string[] {
  const text = readFileSync(resolve(import.meta.dirname, "../../../../../packages/db/migrations", file), "utf8");
  const steps = text.split("--> statement-breakpoint").map((x) => x.trim());
  const from = steps.findIndex((x) => x.includes(first));
  const to = steps.findIndex((x, i) => i >= from && x.includes(last));
  assert.ok(from >= 0 && to >= from, `${file}: ${first} .. ${last}`);
  return steps.slice(from, to + 1);
}

scenario("values:migration-0022-takes-task-answers-out-of-profile", {}, async (w) => {
  // 0021 moved every old answer without a task word into the profile, so `session.song_name` ("husn song") filled
  // every later order. 0022 takes such values back to history (vault row back in its session, no session value
  // deleted); profile facts and a value the user saved later stay.
  const uid = w.user.id;
  const s = await withUser(appDb(), uid, async (tx) => {
    const s = await createWorkSession(tx, { userId: uid, title: "old" });
    await putSessionValue(tx, { userId: uid, sessionId: s.id, name: "session.pan", value: PAN_A, source: "you" });
    await putSessionValue(tx, { userId: uid, sessionId: s.id, name: "session.name", value: "Asha Fakename", source: "ai_ask" });
    await putSessionValue(tx, { userId: uid, sessionId: s.id, name: "session.song_name", value: "husn", source: "ai_ask" });
    await putSessionValue(tx, { userId: uid, sessionId: s.id, name: "session.video", value: "husn live", source: "you" });
    return s;
  });
  for (const st of migrationSteps("0021_run_values.sql", 'CREATE TEMP TABLE "core2_profile_cand"', 'DROP TABLE "core2_profile_cand"')) await q(w, st);
  // 0021 made the profile session by title only; on a real database 0022's own UPDATE marks it (the bench migrated
  // already, so it runs here again).
  for (const st of migrationSteps("0022_order_values_fix.sql", 'UPDATE "work_sessions" w SET "kind"', 'UPDATE "work_sessions" w SET "kind"')) await q(w, st);
  assert.deepEqual(await profileNames(w), ["profile.name", "profile.pan", "profile.song_name", "profile.video"], "0021 moved the task answers (the bug)");
  // The user saves a video name themself after 0021 (own vault row): their explicit write stays.
  await w.human.setValues({ "session.video": { value: "my channel", label: "Video" } });
  const before = await q<{ n: number }>(w, `select count(*)::int as n from session_values where user_id = '${uid}'`);
  for (const st of migrationSteps("0022_order_values_fix.sql", 'UPDATE "pii_vault" v SET "session_id"', 'DELETE FROM "profile_values"')) await q(w, st);
  assert.deepEqual(await profileNames(w), ["profile.name", "profile.pan", "profile.video"], "only profile facts and the user's own later save stay");
  const after = await q<{ n: number }>(w, `select count(*)::int as n from session_values where user_id = '${uid}'`);
  assert.deepEqual(after, before, "no session value is deleted");
  const back = await q<{ sid: string }>(w, `select v.session_id as sid from session_values sv join pii_vault v on v.token = sv.vault_token where sv.session_id = '${s.id}' and sv.name = 'session.song_name'`);
  assert.equal(back[0]?.sid, s.id, "the song's vault row is back in its own session (history)");
  await withUser(appDb(), uid, async (tx) => {
    assert.equal(await readProfileValueForTyping(tx, uid, "session.song_name"), null, "no order reads the song from the profile");
    assert.equal((await readProfileValueForTyping(tx, uid, "session.pan"))?.value, PAN_A);
    assert.equal((await readProfileValueForTyping(tx, uid, "session.video"))?.value, "my channel");
  });
});

scenario("values:profile-fact-rule-sql-equals-code", {}, async (w) => {
  // Migration 0022's orchesh_is_profile_fact and isProfileFactName (packages/shared) give the same answer.
  const names = [
    "session.pan", "profile.pan", "session.pan_2", "session.promoter1_pan", "session.gstin", "session.email", "session.mobile",
    "session.phone", "session.bank_ifsc", "session.address_pin", "session.dob", "session.date_of_birth", "session.name",
    "session.first_name", "session.signatory_last_name", "session.company_name", "session.address_line1", "session.city",
    "session.song_name", "session.song", "session.contact", "session.contact_mobile", "session.recipient_email", "session.message",
    "session.search_query", "session.send_to", "session.video_name", "session.amount", "session.due_date", "session.director_name",
    "session.company", "session.x", "pan", "session.", "session.PAN", "session.user_name", "session.gender", "session.notes_pan",
  ];
  for (const n of names) {
    const [r] = await q<{ f: boolean }>(w, `select orchesh_is_profile_fact('${n}') as f`);
    assert.equal(r!.f, isProfileFactName(n), `${n}: sql ${r!.f}, code ${isProfileFactName(n)}`);
  }
});

scenario("values:profile-session-by-kind-one-per-user", {}, async (w) => {
  // The user's order "profile" titles a session 'profile'. It stays an ordinary session: the profile values' session
  // is found by kind, made once, and a second one cannot exist.
  const uid = w.user.id;
  const mine = await withUser(appDb(), uid, (tx) => createWorkSession(tx, { userId: uid, title: "profile" }));
  // Review fix: two FIRST uses at once (no profile session yet) make one (on conflict do nothing, then read).
  assert.deepEqual(await q(w, `select id from work_sessions where user_id = '${uid}' and kind = 'profile'`), [], "no profile session yet");
  const [p1, p1b] = await Promise.all([
    withUser(appDb(), uid, (tx) => profileSession(tx, uid)),
    withUser(appDb(), uid, (tx) => profileSession(tx, uid)),
  ]);
  assert.equal(p1b.id, p1.id, "two first uses at once share one profile session");
  assert.notEqual(p1.id, mine.id, "a session titled 'profile' is not the profile session");
  const [p2, p3] = await Promise.all([
    withUser(appDb(), uid, (tx) => profileSession(tx, uid)),
    withUser(appDb(), uid, (tx) => profileSession(tx, uid)),
  ]);
  assert.equal(p2.id, p1.id);
  assert.equal(p3.id, p1.id);
  const kinds = await q<{ kind: string; n: number }>(w, `select kind, count(*)::int as n from work_sessions where user_id = '${uid}' group by kind order by kind`);
  assert.deepEqual(kinds, [{ kind: "profile", n: 1 }, { kind: "work", n: 1 }]);
  await assert.rejects(q(w, `insert into work_sessions (id, user_id, title, kind) values (gen_random_uuid(), '${uid}', 'x', 'profile')`), "one profile session per user");
  const d = await withUser(appDb(), uid, (tx) => defaultWorkSession(tx, { userId: uid }));
  assert.equal(d.id, mine.id, "the user's own 'profile' session is the default work session (not skipped)");
});

scenario("values:retry-takes-chat-values", {
  invariants: { secrets: ["husnfix"] },
  world: {
    brainWords: (msg) => /^the contact is wrong/i.test(msg)
      ? { reply: "Who should get it?", tools: [{ name: "ask_value", value_name: "session.contact_name", label: "contact", why: "to send it" }] }
      : null,
  },
}, async (w) => {
  // Review fix (CORE2-1b): run A ends; with no run open the user gives a correction in the same chat; then [retry]
  // on run A. The retry IS the chat's next run: it takes the waiting value (newer than its copy of A's values), and the
  // correction never waits on for some later, other order of the chat.
  const a = (await waOrder(w, WA))!;
  const chatA = w.human.chatId!;
  await w.human.say("the contact is wrong");
  const asked = (await w.human.cards()).filter((c) => c.t === "missing_data").at(-1)!;
  assert.equal(asked.data.runId, undefined, "no run is open");
  await w.human.answer({ "session.contact_name": "husnfix" });
  assert.deepEqual(await chatNames(w, chatA), ["session.contact_name"], "it waits in the chat");
  await w.human.action({ type: "run_retry", runId: a.id });
  const r = (await lastRun(w))!;
  assert.notEqual(r.id, a.id, "the retry is a new run");
  assert.equal(await typedFor(w, r.id, "session.contact_name"), "husnfix", "the retry takes the chat's waiting value");
  assert.deepEqual(await chatNames(w, chatA), [], "it left the chat");
});
