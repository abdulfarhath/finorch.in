/**
 * C1 (D-conn1): the whole connector flow with the "demo" connector against a local fake OAuth + API server:
 * start -> callback -> token saved sealed -> tool run -> values in the vault -> the brain sees names only ->
 * send tool waits for Yes (D-cc2) -> refresh on expiry -> disconnect. Last: a grep over every text that leaves code
 * (prompt vars, cards, notes, logs): no token and no value.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import type { ConnectionInfo, ConnectionRow } from "@orchesh/db";
import type { ConnectionStatus, TokenSet } from "@orchesh/shared";

process.env.KEY_PROVIDER = "local";
process.env.LOCAL_MASTER_KEY = randomBytes(32).toString("base64");
process.env.ORCHESH_DEMO_CONNECTOR = "1";
const env = { DEMO_CONNECTOR_CLIENT_ID: "demo-client", DEMO_CONNECTOR_CLIENT_SECRET: "demo-client-secret-zz" };
Object.assign(process.env, env);

const USER = "0190a000-0000-7000-8000-0000000000a1";
const OTHER = "0190a000-0000-7000-8000-0000000000a2";
const CHAT = "0190a000-0000-7000-8000-0000000000c1";
const APP_URL = "http://localhost:3999";
const SECRET = "app-secret-for-tests";
const INVOICES = [{ no: "INV-7781", party: "Acme Traders Pvt", amount: 11800 }, { no: "INV-7782", party: "Zenith Mills", amount: 5900 }];

// ── the fake OAuth + API server ─────────────────────────────────────────────
const fake = {
  codes: new Map<string, { challenge: string; redirect: string }>(),
  access: "", refresh: "", n: 0, failRefresh: false, revoked: [] as string[], notes: [] as string[], issued: [] as string[],
};
const body = (req: IncomingMessage) => new Promise<string>((ok) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => ok(b)); });
const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const json = (status: number, j: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
  if (url.pathname === "/oauth/authorize") {
    const code = `code-${randomBytes(6).toString("hex")}`;
    fake.codes.set(code, { challenge: url.searchParams.get("code_challenge") ?? "", redirect: url.searchParams.get("redirect_uri") ?? "" });
    const back = new URL(url.searchParams.get("redirect_uri")!);
    back.searchParams.set("code", code);
    back.searchParams.set("state", url.searchParams.get("state") ?? "");
    res.writeHead(302, { location: back.toString() });
    return res.end();
  }
  if (url.pathname === "/oauth/token") {
    const f = new URLSearchParams(await body(req));
    if (f.get("client_id") !== env.DEMO_CONNECTOR_CLIENT_ID || f.get("client_secret") !== env.DEMO_CONNECTOR_CLIENT_SECRET) return json(401, { error: "invalid_client" });
    const issue = (withRefresh: boolean) => {
      fake.n++;
      fake.access = `AT-${fake.n}-${randomBytes(8).toString("hex")}`;
      if (withRefresh) fake.refresh = `RT-${fake.n}-${randomBytes(8).toString("hex")}`;
      fake.issued.push(fake.access, fake.refresh);
      return { access_token: fake.access, token_type: "Bearer", expires_in: 3600, ...(withRefresh ? { refresh_token: fake.refresh } : {}), scope: "invoices.read notes.send", account: "ca@firm.example" };
    };
    if (f.get("grant_type") === "authorization_code") {
      const c = fake.codes.get(f.get("code") ?? "");
      fake.codes.delete(f.get("code") ?? "");
      const s256 = createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url");
      if (!c || c.challenge !== s256 || c.redirect !== f.get("redirect_uri")) return json(400, { error: "invalid_grant" });
      return json(200, issue(true));
    }
    if (f.get("grant_type") === "refresh_token") {
      if (fake.failRefresh || f.get("refresh_token") !== fake.refresh) return json(400, { error: "invalid_grant" });
      return json(200, issue(false));
    }
    return json(400, { error: "unsupported_grant_type" });
  }
  if (url.pathname === "/oauth/revoke") {
    fake.revoked.push(new URLSearchParams(await body(req)).get("token") ?? "");
    return json(200, {});
  }
  if (req.headers.authorization !== `Bearer ${fake.access}`) return json(401, { error: "bad token" });
  if (url.pathname === "/api/invoices") return json(200, INVOICES);
  if (url.pathname === "/api/notes" && req.method === "POST") {
    fake.notes.push(await body(req));
    return json(200, { ok: true });
  }
  return json(404, {});
});

// ── in-memory connection store with the real vault sealing (the DB store is tested in packages/db) ──
type Db = typeof import("@orchesh/db");
function memStore(db: Pick<Db, "sealTokens">) {
  const rows = new Map<string, ConnectionRow>();
  let ids = 0;
  return {
    rows,
    get: async (p: string) => rows.get(p) ?? null,
    list: async (): Promise<ConnectionInfo[]> => [...rows.values()].map(({ tokenCiphertext: _t, ...r }) => r),
    saveTokens: async (p: string, t: TokenSet, m: { scopes: readonly string[]; accountLabel: string | null }) => {
      const id = rows.get(p)?.id ?? `0190a000-0000-7000-8000-${String(++ids).padStart(12, "0")}`;
      rows.set(p, { id, provider: p, status: "connected", scopes: [...m.scopes], accountLabel: m.accountLabel, config: null, lastUsedAt: null, tokenCiphertext: await db.sealTokens(id, t) });
      return id;
    },
    replaceTokens: async (r: { id: string }, t: TokenSet) => {
      const row = [...rows.values()].find((x) => x.id === r.id)!;
      row.tokenCiphertext = await db.sealTokens(r.id, t);
      row.status = "connected";
    },
    setStatus: async (p: string, s: ConnectionStatus) => { rows.get(p)!.status = s; },
    remove: async (p: string) => rows.delete(p),
    touch: async (p: string) => { const r = rows.get(p); if (r) r.lastUsedAt = new Date(); },
  };
}

// Every text that leaves code in this test: prompt vars, cards, notes, logs.
const out: string[] = [];
const logs: string[] = [];
const keep = <T>(x: T): T => { out.push(JSON.stringify(x)); return x; };
const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info };

let base = "";
before(async () => {
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.ORCHESH_DEMO_CONNECTOR_URL = base;
  for (const k of ["log", "warn", "error", "info"] as const) console[k] = (...a: unknown[]) => { logs.push(a.map(String).join(" ")); };
});
after(() => {
  Object.assign(console, orig);
  server.close();
});

test("the demo connector: connect, read, brain sees names, send on Yes, refresh, disconnect; no token or value leaks", async () => {
  const db = await import("@orchesh/db");
  const reg = await import("./index");
  const { startAuth, finishAuth, cookieName } = await import("./oauth");
  const { accessTokenIn, disconnectIn, ConnectionError } = await import("./tokens");
  const { useConnector, runApproved } = await import("./run-tool");
  const { brainVars } = await import("../brain/context");
  const { runBrainTools } = await import("../brain/tools");

  // Registered (test env) and ready (env set).
  const p = reg.providerById("demo")!;
  assert.ok(p, "demo is registered when ORCHESH_DEMO_CONNECTOR=1");
  assert.equal(reg.providerReady("demo"), true);
  assert.equal(reg.providerReady("demo", {}), false, "no env: not set up");
  assert.deepEqual(reg.toolsFor(["demo"]).map((t) => [t.name, t.kind]), [["demo.list_invoices", "read"], ["demo.send_note", "send"]]);

  // 1. start: the consent URL and the short httpOnly cookie.
  const s = startAuth(p, { userId: USER, appUrl: APP_URL, secret: SECRET, env });
  assert.ok(s.ok);
  const loc = new URL(s.location);
  assert.equal(loc.origin + loc.pathname, `${base}/oauth/authorize`);
  assert.equal(loc.searchParams.get("client_id"), "demo-client");
  assert.equal(loc.searchParams.get("redirect_uri"), `${APP_URL}/api/connect/demo/callback`);
  assert.equal(loc.searchParams.get("scope"), "invoices.read notes.send");
  assert.equal(loc.searchParams.get("code_challenge_method"), "S256");
  assert.ok(!loc.toString().includes(env.DEMO_CONNECTOR_CLIENT_SECRET), "the client secret never goes in the URL");
  assert.equal(s.cookie.name, cookieName("demo"));
  assert.equal(s.cookie.path, "/api/connect/demo");
  assert.ok(s.cookie.maxAge <= 600);
  assert.equal(startAuth(p, { userId: USER, appUrl: APP_URL, secret: SECRET, env: {} }).ok, false);

  // 2. the user agrees: the fake sends the browser back with a code.
  const back = new URL((await fetch(s.location, { redirect: "manual" })).headers.get("location")!);
  const finish = (o: Partial<Parameters<typeof finishAuth>[1]>) =>
    finishAuth(p, { userId: USER, appUrl: APP_URL, secret: SECRET, env, query: back.searchParams, cookie: s.cookie.value, ...o });
  assert.deepEqual(await finish({ userId: OTHER }), { ok: false, why: "bad_state" }, "another user's browser");
  assert.deepEqual(await finish({ cookie: undefined }), { ok: false, why: "bad_state" }, "no cookie");
  assert.deepEqual(await finish({ cookie: `other.${s.cookie.value.split(".")[1]}` }), { ok: false, why: "bad_state" }, "another nonce");
  assert.deepEqual(await finish({ secret: "wrong" }), { ok: false, why: "bad_state" }, "a state not signed by this app");
  assert.deepEqual(await finish({ now: Date.now() + 11 * 60_000 }), { ok: false, why: "bad_state" }, "an old state");
  const denied = new URLSearchParams(back.searchParams);
  denied.set("error", "access_denied");
  assert.deepEqual(await finish({ query: denied }), { ok: false, why: "denied" });
  const f = await finish({});
  assert.ok(f.ok, "the code is traded for tokens (PKCE checked by the fake)");
  assert.equal(f.accountLabel, "ca@firm.example");
  assert.deepEqual(f.scopes, ["invoices.read", "notes.send"]);
  assert.deepEqual(await finish({}), { ok: false, why: "exchange_failed" }, "a code works once");

  // 3. saved sealed.
  const store = memStore(db);
  await store.saveTokens("demo", f.tokens, { scopes: f.scopes, accountLabel: f.accountLabel });
  const row = store.rows.get("demo")!;
  assert.ok(!row.tokenCiphertext.includes(fake.access) && !row.tokenCiphertext.includes(fake.refresh), "no token as plain text");
  assert.equal((await db.openTokens(row)).access_token, fake.access);

  // 4. a read tool: the invoices go to the vault, the card and the brain get names and counts.
  const vault = new Map<string, { label: string; value: string }>();
  const calls: { tool: string; input: unknown }[] = [];
  const deps = {
    store, userId: USER, sessionId: "s1", chatId: CHAT, env,
    available: async () => (await store.list()).filter((r) => r.status === "connected")
      .flatMap((r) => reg.toolsFor([r.provider]).map((tool) => ({ tool, provider: r.provider, app: "Demo", apiHosts: reg.providerById(r.provider)!.apiHosts ?? [] }))),
    putValue: async (name: string, label: string, value: string) => { vault.set(name, { label, value }); return name; },
    valueOf: async (name: string) => vault.get(name)?.value ?? null,
    createCall: async (tool: string, input: unknown) => { calls.push({ tool, input }); return "0190a000-0000-7000-8000-0000000000e1"; },
  };
  const read = keep(await useConnector(deps, { tool: "demo.list_invoices", input: {} }));
  assert.ok(read.ok);
  assert.deepEqual(read.stored, [{ name: "session.demo_invoices", label: "Invoices from Demo" }]);
  assert.match(read.summary, /items/);
  assert.equal(JSON.parse(vault.get("session.demo_invoices")!.value)[0].no, "INV-7781", "the value is in the vault");
  assert.match(JSON.stringify(read.card), /\[session\.demo_invoices\]/);
  assert.ok(store.rows.get("demo")!.lastUsedAt, "last used is kept");

  // Not connected / unknown tool / bad input / a value in the input: refused with a note.
  assert.equal((keep(await useConnector(deps, { tool: "demo.nope", input: {} }))).ok, false);
  assert.equal((keep(await useConnector(deps, { tool: "demo.list_invoices", input: { x: 1 } }))).ok, false);
  const pii = keep(await useConnector(deps, { tool: "demo.send_note", input: { note: "session.x" } }));
  assert.ok(pii.ok, "a value NAME passes");
  calls.length = 0;

  // 5. the brain: tool names + descriptions of connected apps only; the chat line shows names, never the text.
  const facts = {
    turns: [{ role: "user" as const, text: "read my demo invoices" }, { role: "assistant" as const, text: (read.ok ? read.card.data as { markdown: string } : { markdown: "" }).markdown }],
    goal: null, site: null, run: null, rules: [],
    connectors: (await deps.available()).map((a) => ({ name: a.tool.name, kind: a.tool.kind, description: a.tool.description, app: a.app, untrusted: false })),
  };
  const vars = keep(brainVars(facts, "send them as a note"));
  assert.match(vars.connectors!, /demo\.list_invoices \(read, Demo\)/);
  assert.match(vars.connectors!, /demo\.send_note \(send: the user says Yes first, Demo\)/);
  assert.match(vars.chat!, /\[session\.demo_invoices\]/);
  assert.equal(brainVars({ ...facts, connectors: [] }, "x").connectors, "(none)");

  // The brain's use_connector call goes through code: a value-shaped input never reaches the app.
  const posted: unknown[] = [];
  const hands = {
    start: async () => ({ ok: true }), steer: async () => ({ ok: true }), askValue: async () => ({ ok: true }),
    control: async () => ({ ok: true }), remember: async () => ({ ok: true }), askChoice: async () => ({ ok: true }),
    useConnector: async (tool: string, input: Record<string, unknown>) => {
      const r = await useConnector(deps, { tool, input });
      if (!r.ok) return { ok: false, note: r.note };
      posted.push(keep(r.card));
      return { ok: true };
    },
  };
  const bad = keep(await runBrainTools([{ name: "use_connector", tool: "demo.send_note", input: { note: "ABCDE1234F" } }], hands, { runOpen: false }));
  assert.deepEqual(bad.map((r) => r.ok), [false], "a PAN in the input is refused");
  assert.equal(calls.length, 0);
  const none = keep(await runBrainTools([{ name: "use_connector", tool: "demo.list_invoices" }], { ...hands, useConnector: undefined }, { runOpen: false }));
  assert.match(none[0]!.note!, /not connected/);

  // 6. a send tool: the approve card first (D-cc2); nothing is sent until Yes.
  const sendRes = keep(await runBrainTools([{ name: "use_connector", tool: "demo.send_note", input: { note: "session.demo_invoices" } }], hands, { runOpen: false }));
  assert.deepEqual(sendRes.map((r) => r.ok), [true]);
  const ask = posted.at(-1) as { data: { markdown: string; buttons: { label: string; action: { type: string; callId: string } }[] } };
  assert.equal(ask.data.markdown, "Send the note with Demo?");
  assert.deepEqual(ask.data.buttons.map((b) => [b.label, b.action.type]), [["Yes", "approve_tool"], ["No, do this instead", "reject_tool"]]);
  assert.equal(fake.notes.length, 0, "not sent before Yes");
  assert.deepEqual(calls, [{ tool: "demo.send_note", input: { note: "session.demo_invoices" } }]);
  const sent = keep(await runApproved(deps, calls[0]!));
  assert.ok(sent.ok);
  assert.equal(fake.notes.length, 1, "sent on Yes, with the real value typed by code");
  assert.match(fake.notes[0]!, /INV-7781/);

  // 7. refresh when less than 60 s are left; the new token is saved sealed.
  const t0 = await db.openTokens(store.rows.get("demo")!);
  const oldAccess = t0.access_token;
  const fresh = await accessTokenIn(store, "demo", { env, now: t0.expires_at! - 30_000 });
  assert.notEqual(fresh, oldAccess);
  const t1 = await db.openTokens(store.rows.get("demo")!);
  assert.equal(t1.access_token, fresh);
  assert.equal(t1.refresh_token, t0.refresh_token, "the refresh token is kept");
  assert.equal(await accessTokenIn(store, "demo", { env }), fresh, "a fresh token is used as it is");
  // A failed refresh marks the link expired; a tool then says so.
  fake.failRefresh = true;
  await assert.rejects(accessTokenIn(store, "demo", { env, now: t1.expires_at! - 1000 }), (e: unknown) => e instanceof ConnectionError && e.why === "expired" && !String(e).includes(fresh));
  assert.equal(store.rows.get("demo")!.status, "expired");
  assert.equal((await deps.available()).length, 0, "an expired link offers no tools");
  fake.failRefresh = false;
  await store.setStatus("demo", "connected");

  // 8. disconnect: revoke at the app, then the row goes.
  assert.equal(await disconnectIn(store, "demo", { env }), true);
  assert.equal(fake.revoked.length, 1);
  assert.equal(store.rows.has("demo"), false);
  assert.equal(await disconnectIn(store, "demo", { env }), false);
  await assert.rejects(accessTokenIn(store, "demo", { env }), ConnectionError);

  // 9. grep: no token, client secret or invoice value in any text that left code (prompt vars, cards, notes, logs).
  const leaks = [...fake.issued.filter(Boolean), env.DEMO_CONNECTOR_CLIENT_SECRET, "INV-7781", "Acme Traders", "Zenith", "11800"];
  const all = [...out, ...logs].join("\n");
  for (const l of leaks) assert.ok(!all.includes(l), `"${l.slice(0, 6)}…" leaked`);
});

test("summaries are checked again: a tool that puts a value or a token in its summary gets a count", async () => {
  const { safeSummary, resultCard } = await import("./run-tool");
  assert.equal(safeSummary("Read 2 invoices.", ["[{\"no\":\"INV-7781\"}]"], 1), "Read 2 invoices.");
  assert.equal(safeSummary("First is INV-7781", ["[{\"no\":\"INV-7781\",\"party\":\"Acme\"}]"], 1), "Saved 1 value.");
  assert.equal(safeSummary("token AT-1-abcdef", ["AT-1-abcdef"], 0), "Done.");
  assert.equal(safeSummary("PAN ABCDE1234F found", [], 2), "Saved 2 values.");
  assert.equal(safeSummary("", [], 0), "Done.");
  assert.match(JSON.stringify(resultCard("Demo", "Read 2.", [{ name: "session.a", label: "A" }])), /Demo: Read 2\. Saved: A \[session\.a\]\./);
});
