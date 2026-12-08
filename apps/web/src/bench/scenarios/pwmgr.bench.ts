/**
 * Feature #12 bench (lane/pwmgr): password managers as login sources next to the FINORCH vault. The /lite portal login
 * (D-cc1: code fills the user name and the password; the user types the captcha) with a FAKE Bitwarden `bw serve`
 * (no real account, no network: setPmFetchForTests). Rows:
 *   pm-token-encrypted-at-rest, pm-secret-never-in-prompt-or-log, pm-fill-by-code-like-vault,
 *   pm-other-users-token-refused, pm-disconnect-wipes-token, vault-still-works-without-pm.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after } from "node:test";
import { getPmSource, listPmSources, openPmSecret, passwordSources, runValueHashes, runValueTags, savePmSource, setLoginSource, sql, withUser, type Tx } from "@orchesh/db";
import { textHash } from "@orchesh/snapshot";
import { appDb } from "@/lib/db";
import { connectSource, disconnectSource, loginValue, pmLoginFor, setPmFetchForTests, type PmRunner } from "@/lib/pwmgr/source";
import { SIM } from "../../../../simulator/src/pages";
import { lastCard, lastRun, runSkill, savedSubagent } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

// The fake `bw serve` runs on the owner's own machine (localhost): allowed only by the dev switch (never in production).
process.env.FINORCH_PM_ALLOW_LOCAL = "1";
const BW = "http://localhost:8087";
// Fake credentials (bench-only canaries; never a real account).
const PROXY_TOKEN = "pm-canary-token-7f3a9c";
const PM_USER = SIM.username; // the portal checks these exact values
const PM_PASS = SIM.password;

const VALUES = {
  "session.legal_name": { value: "Fakecorp Testing", label: "Legal name of the business" },
  "session.pan": { value: "ABCPE1234F", label: "PAN" },
  "session.state": { value: "Karnataka", label: "State" },
  "session.address_line": { value: "1 Test Street", label: "Building and street" },
  "session.city": { value: "Testcity", label: "City" },
  "session.pin": { value: "560001", label: "PIN code" },
  "session.email": { value: "owner@bench.test", label: "Email address" },
  "session.mobile": { value: "9876543210", label: "Mobile number" },
};

type FakeCall = { url: string; auth: string | null; redirect: RequestRedirect | undefined };

/** A fake `bw serve` (Vault Management API): unlocked, one login item for portal.test (and one for another site). */
type Item = { type: number; login: { uris: { uri: string }[]; username: string; password: string } };
const PORTAL_ITEM: Item = { type: 1, login: { uris: [{ uri: "http://portal.test/lite/login" }], username: PM_USER, password: PM_PASS } };

function fakeBitwarden(o: { requireToken?: string; items?: Item[] } = {}) {
  const calls: FakeCall[] = [];
  const f = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const auth = new Headers(init.headers).get("authorization");
    calls.push({ url: url.toString(), auth, redirect: init.redirect });
    if (url.origin !== BW) throw new TypeError("fetch failed");
    if (o.requireToken && auth !== `Bearer ${o.requireToken}`) return new Response("{}", { status: 401 });
    const j = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
    if (url.pathname === "/status") return j({ success: true, data: { object: "template", template: { status: "unlocked" } } });
    if (url.pathname === "/list/object/items") {
      return j({ success: true, data: { object: "list", data: o.items ?? [
        { type: 1, login: { uris: [{ uri: "https://other.test" }], username: "someone_else", password: "not-this-one-123" } },
        PORTAL_ITEM,
      ] } });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { fetch: f, calls };
}

const runnerOf = (userId: string): PmRunner => (fn) => withUser(appDb(), userId, fn);

async function connectBw(w: World, fake: ReturnType<typeof fakeBitwarden>, token = PROXY_TOKEN) {
  setPmFetchForTests(fake.fetch);
  const r = await connectSource(runnerOf(w.user.id), "bitwarden", { baseUrl: BW, secret: token });
  assert.deepEqual(r, { ok: true, label: "localhost:8087" }, "connected through one live test call");
}

/** Every text the process printed while `fn` ran (console and stdout / stderr). */
async function captureLogs<T>(fn: () => Promise<T>): Promise<{ out: T; logs: string }> {
  const lines: string[] = [];
  const keep = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  const so = process.stdout.write.bind(process.stdout);
  const se = process.stderr.write.bind(process.stderr);
  const grab = (...a: unknown[]) => { lines.push(a.map((x) => (typeof x === "string" ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })())).join(" ")); };
  console.log = console.info = console.warn = console.error = console.debug = grab;
  process.stdout.write = ((c: unknown, ...r: unknown[]) => { lines.push(String(c)); return (so as (...x: unknown[]) => boolean)(c, ...r); }) as typeof process.stdout.write;
  process.stderr.write = ((c: unknown, ...r: unknown[]) => { lines.push(String(c)); return (se as (...x: unknown[]) => boolean)(c, ...r); }) as typeof process.stderr.write;
  try {
    return { out: await fn(), logs: lines.join("\n") };
  } finally {
    Object.assign(console, keep);
    process.stdout.write = so;
    process.stderr.write = se;
  }
}

/** Tables (as the owner role) whose row text holds `needle`. */
async function tablesHolding(w: World, needle: string): Promise<string[]> {
  const r = await w.db.owner.execute(sql`select tablename from pg_tables where schemaname = 'public'`);
  const names = ((r as unknown as { rows?: { tablename: string }[] }).rows ?? (r as unknown as { tablename: string }[])).map((x) => x.tablename);
  const hit: string[] = [];
  for (const t of names) {
    const q = await w.db.owner.execute(sql`select count(*)::int as n from ${sql.identifier(t)} x where x::text like ${`%${needle}%`}`);
    const n = ((q as unknown as { rows?: { n: number }[] }).rows ?? (q as unknown as { n: number }[]))[0]?.n ?? 0;
    if (n > 0) hit.push(t);
  }
  return hit;
}

/** The learning run of the /lite flow up to the first form page (login done). */
async function loginWithPm(w: World) {
  await w.human.say("register my business on the portal");
  const tab = w.ext.tab!;
  return {
    pass: tab.document.querySelector<HTMLInputElement>('input[type="password"]')?.value,
    user: tab.document.querySelector<HTMLInputElement>('input[name="username"]')?.value,
    askedPassword: (await w.human.cards()).some((c) => c.t === "missing_data" && JSON.stringify(c.data).includes("password")),
  };
}

/** Finishes the learning run: captcha, sign in, the steps, the user's Submit (like lite.bench.ts). */
async function finishLearning(w: World) {
  await w.human.typeInPage("#f_captcha", SIM.captcha);
  await w.human.pressInPage('button[type="submit"]');
  await w.human.pressContinue();
  const run = (await lastRun(w))!;
  assert.equal(run.status, "ready_to_submit");
  assert.ok(await lastCard(w, "field_review"));
  await w.human.tick('input[name="confirm"]');
  await w.human.pressInPage('button[type="submit"]');
  await w.human.action({ type: "field_review_confirm", runId: run.id });
  assert.match(w.ext.tab!.url, /\/lite\/result$/);
  assert.equal((await lastRun(w))!.status, "done");
}

after(() => setPmFetchForTests(undefined));

scenario("pm-token-encrypted-at-rest", { invariants: false }, async (w) => {
  const fake = fakeBitwarden({ requireToken: PROXY_TOKEN });
  await connectBw(w, fake);
  const [row] = await w.db.owner.select().from(passwordSources).where(sql`${passwordSources.userId} = ${w.user.id}`);
  assert.ok(row, "one row");
  assert.ok(!row.tokenCiphertext.includes(PROXY_TOKEN), "the token is not stored in plain text");
  assert.ok(!JSON.stringify(row.config).includes(PROXY_TOKEN), "config holds no secret");
  assert.match(JSON.parse(row.tokenCiphertext).ciphertext as string, /^v1\./, "a vault envelope");
  assert.deepEqual(await tablesHolding(w, PROXY_TOKEN), [], "no table holds the token in plain text");
  // The envelope opens only for its own row (aad = row id + provider).
  assert.deepEqual(await openPmSecret(row), { secret: PROXY_TOKEN });
  await assert.rejects(openPmSecret({ ...row, id: randomUUID() }), "a ciphertext copied to another row does not open");
  await assert.rejects(openPmSecret({ ...row, provider: "1password" }), "nor under another provider");
  // A wrong token never gets saved: the live test call fails first.
  const bad = await connectSource(runnerOf(w.user.id), "1password", { server: "https://connect.invalid", token: "x" });
  assert.equal(bad.ok, false);
  assert.equal((await withUser(appDb(), w.user.id, (tx) => listPmSources(tx))).length, 1, "nothing saved for a failed connect");
});

scenario("pm-fill-by-code-like-vault", { world: { values: VALUES }, invariants: { secrets: [PROXY_TOKEN, PM_PASS, PM_USER, SIM.captcha, "ABCPE1234F"] } }, async (w) => {
  const fake = fakeBitwarden({ requireToken: PROXY_TOKEN });
  await connectBw(w, fake);
  await withUser(appDb(), w.user.id, (tx) => setLoginSource(tx, w.user.id, "password_manager"));
  const got = await loginWithPm(w);
  assert.equal(got.pass, PM_PASS, "code filled the password from the password manager (secret_fill, like the vault)");
  assert.equal(got.user, PM_USER, "code typed the user name the AI named as session.username");
  assert.equal(got.askedPassword, false, "no password card: the manager had it");
  // The AI named only session.username; no request names the password or holds a value.
  const explore = w.model.log.filter((r) => r.tool === "explore_act");
  assert.ok(explore.some((r) => r.text.includes("session.username")), "the AI sees the name session.username");
  assert.ok(explore.every((r) => !/session\.password/.test(r.text)), "the password is never named to the AI");
  assert.ok(fake.calls.every((c) => c.redirect === "error" && c.auth === `Bearer ${PROXY_TOKEN}`), "code-only calls with the sealed token");
  assert.ok(fake.calls.some((c) => c.url.includes("/list/object/items")), "the login was found by the site URL");
  // H1 (R2): the user name code typed from the manager is masked like a vault value (hash only, tag session.username).
  const runId = (await lastRun(w))!.id;
  const held = await withUser(appDb(), w.user.id, (tx) => runValueHashes(tx, runId));
  assert.ok(held.has(textHash(PM_USER)), "a page echo of the manager's user name counts as a held value");
  const tags = await withUser(appDb(), w.user.id, (tx) => runValueTags(tx, runId));
  assert.equal(tags.exact.get(textHash(PM_USER)), "session.username", "and is masked as [session.username] in page text");
  // Nothing from the manager is kept in the vault (no session / profile / run value).
  assert.deepEqual(await tablesHolding(w, PM_PASS), [], "the manager's password is not stored anywhere");
  await finishLearning(w);
  // Replay: the saved step types session.username again from the manager.
  await w.human.save("register on the portal");
  const sub = await savedSubagent(w);
  const replay = (await runSkill(w, sub.id, "register my business on the portal"))!;
  assert.ok(replay, "the replay started");
  assert.equal(w.ext.tab!.document.querySelector<HTMLInputElement>('input[name="username"]')?.value, PM_USER, "the replay typed the user name from the manager");
});

scenario("pm-secret-never-in-prompt-or-log", { world: { values: VALUES }, invariants: { secrets: [PROXY_TOKEN, PM_PASS, PM_USER, SIM.captcha] } }, async (w) => {
  const fake = fakeBitwarden({ requireToken: PROXY_TOKEN });
  const { logs } = await captureLogs(async () => {
    await connectBw(w, fake);
    await withUser(appDb(), w.user.id, (tx) => setLoginSource(tx, w.user.id, "password_manager"));
    const got = await loginWithPm(w);
    assert.equal(got.pass, PM_PASS);
    // A refused token and a dead server: errors are code words, never the token.
    setPmFetchForTests(fakeBitwarden({ requireToken: "another" }).fetch);
    assert.equal(await pmLoginFor(runnerOf(w.user.id), "http://portal.test/lite/login"), null);
    setPmFetchForTests((async () => { throw new TypeError(`connect ECONNREFUSED ${PROXY_TOKEN}`); }) as typeof fetch);
    const r = await connectSource(runnerOf(w.user.id), "bitwarden", { baseUrl: BW, secret: PROXY_TOKEN });
    assert.deepEqual(r, { ok: false, why: "unreachable" }, "the error is a code word");
  });
  for (const s of [PROXY_TOKEN, PM_PASS]) {
    assert.ok(!logs.includes(s), "no log line holds the token or the password");
    for (const req of w.model.log) assert.ok(!req.text.includes(s), `no model request holds a manager secret (${req.tool})`);
  }
  assert.deepEqual(await tablesHolding(w, PROXY_TOKEN), [], "no audit row, card or memory holds the token");
  assert.deepEqual(await tablesHolding(w, PM_PASS), [], "nor the password");
});

scenario("pm-other-users-token-refused", { invariants: false }, async (w) => {
  const fake = fakeBitwarden({ requireToken: PROXY_TOKEN });
  await connectBw(w, fake);
  const other = randomUUID();
  await w.db.owner.execute(sql`insert into users (id, email, name, email_verified, settings) values (${other}, ${`b-${other}@bench.test`}, 'B', true,
    ${JSON.stringify({ monthlyTokenLimit: 1000, alertPct: 80 })}::jsonb)`);
  const asB = <T>(fn: (tx: Tx) => Promise<T>) => withUser(appDb(), other, fn);
  assert.equal(await asB((tx) => getPmSource(tx, "bitwarden")), null, "B cannot read A's sealed token (RLS)");
  assert.deepEqual(await asB((tx) => listPmSources(tx)), [], "B lists nothing");
  assert.equal(await asB((tx) => disconnectSource(tx, "bitwarden")), false, "B cannot delete A's token");
  const n = await asB((tx) => tx.update(passwordSources).set({ tokenCiphertext: "x" }).returning({ id: passwordSources.id }));
  assert.equal(n.length, 0, "B cannot overwrite A's token");
  await assert.rejects(asB((tx) => tx.insert(passwordSources).values({ userId: w.user.id, provider: "1password", tokenCiphertext: "x" })),
    "B cannot write a row for A (RLS WITH CHECK)");
  fake.calls.length = 0;
  assert.equal(await pmLoginFor(asB, "http://portal.test/lite/login"), null, "a login lookup as B finds nothing");
  assert.equal(fake.calls.length, 0, "and never used A's token");
  // B's own row is sealed for B's row: A's ciphertext moved into it does not open.
  await asB((tx) => savePmSource(tx, "bitwarden", { secret: "b-own" }, { config: { baseUrl: BW }, label: "b" }));
  const a = (await withUser(appDb(), w.user.id, (tx) => getPmSource(tx, "bitwarden")))!;
  const b = (await asB((tx) => getPmSource(tx, "bitwarden")))!;
  await assert.rejects(openPmSecret({ ...b, tokenCiphertext: a.tokenCiphertext }), "A's sealed token does not open as B's row");
  assert.ok((await pmLoginFor(runnerOf(w.user.id), "http://portal.test/lite/login")) !== null, "A still works");
});

scenario("pm-disconnect-wipes-token", { invariants: false }, async (w) => {
  const fake = fakeBitwarden({ requireToken: PROXY_TOKEN });
  await connectBw(w, fake);
  const run = runnerOf(w.user.id);
  assert.ok(await pmLoginFor(run, "http://portal.test/lite/login"), "connected: the login is found");
  assert.equal(await run((tx) => disconnectSource(tx, "bitwarden")), true);
  const [n] = await w.db.owner.select({ n: sql<number>`count(*)::int` }).from(passwordSources).where(sql`${passwordSources.userId} = ${w.user.id}`);
  assert.equal(n!.n, 0, "the row and its sealed token are gone");
  fake.calls.length = 0;
  assert.equal(await pmLoginFor(run, "http://portal.test/lite/login"), null, "no login after disconnect");
  assert.equal(fake.calls.length, 0, "the manager is not called again");
  assert.equal(await run((tx) => disconnectSource(tx, "bitwarden")), false, "a second disconnect finds nothing");
});

scenario("vault-still-works-without-pm", { world: { values: { ...VALUES, "session.username": { value: SIM.username, label: "Username" } } }, invariants: { secrets: [SIM.password, SIM.captcha] } }, async (w) => {
  // No manager connected: the vault's saved password is asked once and filled by code (D-cc1), as before.
  const fake = fakeBitwarden();
  setPmFetchForTests(fake.fetch);
  await w.human.say("register my business on the portal");
  const pw = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data" && JSON.stringify(c.data).includes("password"));
  assert.ok(pw, "the vault asks for the password once");
  await w.human.answer({ [((pw.data.items as { key: string }[])[0]!).key]: SIM.password }, { keep: true });
  assert.equal(w.ext.tab!.document.querySelector<HTMLInputElement>('input[type="password"]')?.value, SIM.password, "code filled the vault's password");
  assert.equal(fake.calls.length, 0, "no password manager is called");
  await finishLearning(w);
  // A manager connected but the vault wins (the default): the vault's value is used and the manager is not asked.
  const fake2 = fakeBitwarden();
  await connectBw(w, fake2);
  const before = fake2.calls.length;
  const lv = (vaultPassword: string | null, vaultUser: string | null = null, runId = randomUUID()) => loginValue(runnerOf(w.user.id), w.user.id, {
    runId, host: "portal.test", pageUrl: "https://portal.test/lite/login", pick: "password", vaultUser: async () => vaultUser, vaultPassword: async () => vaultPassword,
  });
  const v = await lv("vault-wins-1");
  assert.equal(v, "vault-wins-1", "the vault wins by default");
  assert.equal(fake2.calls.length, before, "the manager is not called when the vault has it");
  // The vault has none: the manager fills the gap.
  assert.equal(await lv(null), PM_PASS);
});

scenario("pm-two-accounts-never-guessed", { world: { values: VALUES }, invariants: { secrets: [PROXY_TOKEN, PM_PASS, "client-a-pass-99", SIM.captcha] } }, async (w) => {
  // A CA firm keeps two client logins for the same portal: code never picks the first one.
  const items: Item[] = [{ type: 1, login: { uris: [{ uri: "https://portal.test" }], username: "client_a", password: "client-a-pass-99" } }, PORTAL_ITEM];
  const fake = fakeBitwarden({ requireToken: PROXY_TOKEN, items });
  await connectBw(w, fake);
  await withUser(appDb(), w.user.id, (tx) => setLoginSource(tx, w.user.id, "password_manager"));
  await w.human.say("register my business on the portal");
  const ask = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data");
  assert.ok(ask && JSON.stringify(ask.data).includes("session.username"), "two accounts: the user is asked which user name");
  assert.equal(w.ext.tab!.document.querySelector<HTMLInputElement>('input[name="username"]')?.value, "", "nothing typed on a guess");
  // The owner names the client: code picks THAT account's password (by equal user name, never the AI).
  await w.human.answer({ "session.username": PM_USER });
  assert.equal(w.ext.tab!.document.querySelector<HTMLInputElement>('input[name="username"]')?.value, PM_USER);
  assert.equal(w.ext.tab!.document.querySelector<HTMLInputElement>('input[type="password"]')?.value, PM_PASS, "the matching account's password");
});

scenario("pm-no-mixed-sources", { invariants: false }, async (w) => {
  const items: Item[] = [{ type: 1, login: { uris: [{ uri: "https://portal.test" }], username: "client_a", password: "client-a-pass-99" } }, PORTAL_ITEM];
  await connectBw(w, fakeBitwarden({ items }));
  const run = runnerOf(w.user.id);
  const lv = (pick: "username" | "password", runId: string, vaultUser: string | null, vaultPassword: string | null) => loginValue(run, w.user.id, {
    runId, host: "portal.test", pageUrl: "https://portal.test/lite/login", pick, vaultUser: async () => vaultUser, vaultPassword: async () => vaultPassword,
  });
  // The vault wins (default) but has no password: the vault's user name picks the manager account with that name.
  assert.equal(await lv("password", randomUUID(), PM_USER, null), PM_PASS);
  assert.equal(await lv("password", randomUUID(), "client_a", null), "client-a-pass-99");
  // Two accounts and no user name known: no guess.
  assert.equal(await lv("password", randomUUID(), null, null), null);
  // The manager wins: the user name typed from it decides the password, and a vault password of ANOTHER account is never used.
  await withUser(appDb(), w.user.id, (tx) => setLoginSource(tx, w.user.id, "password_manager"));
  const r1 = randomUUID();
  await connectBw(w, fakeBitwarden({ items: [PORTAL_ITEM] }));
  assert.equal(await lv("username", r1, "vault_user", "vault-pass-1"), "vault_user", "the vault's account is not in the manager: the vault's login is used");
  assert.equal(await lv("password", r1, "vault_user", "vault-pass-1"), "vault-pass-1", "with the vault's own password (one account)");
  const r2 = randomUUID();
  assert.equal(await lv("username", r2, null, "vault-pass-1"), PM_USER, "typed from the manager");
  await connectBw(w, fakeBitwarden({ items: [] }));
  assert.equal(await lv("password", r2, "vault_user", "vault-pass-1"), null, "the manager lost the item: the vault password of another account is not mixed in");
});
