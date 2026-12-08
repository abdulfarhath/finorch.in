import { test } from "node:test";
import assert from "node:assert/strict";
import { onepassword as op } from "./onepassword";
import { PmError } from "./types";

/** The contract returns every tied login (findLogins); these rows check the one best (or none). */
const firstLogin = async (...a: Parameters<typeof op.findLogins>) => (await op.findLogins(...a))[0] ?? null;

const V1 = "a".repeat(26);
const V2 = "b".repeat(26);
const I = (n: string) => n.repeat(26).slice(0, 26);
const TOKEN = "FAKE-TOKEN-xyz123";
const PASS = "fake-pass-Qw9!";
const USER = "fake-user-77";
const conn = (extra: Record<string, string> = {}) => ({
  secret: { token: TOKEN },
  config: { server: "https://connect.example.com", ...extra },
});

type Call = { url: string; init: RequestInit };
function fake(routes: Record<string, unknown | number | "timeout">) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const path = url.replace("https://connect.example.com", "");
    const r = routes[path];
    if (r === "timeout")
      return new Promise((_, rej) => init.signal?.addEventListener("abort", () => rej(new Error("aborted"))));
    if (r === undefined) return new Response("{}", { status: 404 });
    if (typeof r === "number") return new Response(`body ${TOKEN}`, { status: r });
    return new Response(JSON.stringify(r), { status: 200 });
  }) as unknown as typeof fetch;
  return { f, calls };
}
const detail = (fields: unknown[]) => ({ fields });
const pwFields = [
  { label: "zzz", purpose: "USERNAME", value: USER },
  { label: "username", purpose: "NOTES", value: "decoy" },
  { label: "password", purpose: "PASSWORD", value: PASS },
];

test("parseConnect accepts and labels", () => {
  const c = op.parseConnect({ server: "https://connect.example.com:8443/", token: TOKEN, vault: V1 });
  assert.equal(c.label, "connect.example.com:8443");
  assert.deepEqual(c.secret, { token: TOKEN });
  assert.equal(c.config.vault, V1);
  assert.ok(!JSON.stringify(c.config).includes(TOKEN));
  assert.equal(op.parseConnect({ server: "http://localhost:8080", token: TOKEN }).label, "localhost:8080");
  assert.ok(op.parseConnect({ server: "http://[::1]:8080", token: TOKEN }));
});

test("parseConnect rejects bad input", () => {
  const bads: Record<string, string>[] = [
    { server: "", token: TOKEN },
    { server: "http://connect.example.com", token: TOKEN },
    { server: "ftp://x.com", token: TOKEN },
    { server: "https://u:p@x.com", token: TOKEN },
    { server: "https://x.com/?a=1", token: TOKEN },
    { server: "https://x.com/#f", token: TOKEN },
    { server: "https://x.com", token: "" },
    { server: "https://x.com", token: "a b" },
    { server: "https://x.com", token: "a".repeat(4097) },
    { server: "https://x.com", token: TOKEN, vault: "short" },
  ];
  for (const b of bads) assert.throws(() => op.parseConnect(b), (e) => e instanceof PmError && e.why === "bad_input");
});

test("test(): ok, 401, timeout, 500, bad shape", async () => {
  const ok = fake({ "/v1/vaults": [{ id: V1 }] });
  await op.test(conn(), { fetch: ok.f });
  const hdr = ok.calls[0].init.headers as Record<string, string>;
  assert.equal(hdr.Authorization, `Bearer ${TOKEN}`);
  assert.equal(ok.calls[0].init.redirect, "error");
  const why = async (r: Record<string, unknown>, ms?: number) => {
    try {
      await op.test(conn(), { fetch: fake(r).f, timeoutMs: ms });
    } catch (e) {
      return (e as PmError).why;
    }
  };
  assert.equal(await why({ "/v1/vaults": 401 }), "unauthorized");
  assert.equal(await why({ "/v1/vaults": 403 }), "unauthorized");
  assert.equal(await why({ "/v1/vaults": 503 }), "unreachable");
  assert.equal(await why({ "/v1/vaults": "timeout" }, 20), "unreachable");
  assert.equal(await why({ "/v1/vaults": { nope: 1 } }), "bad_answer");
});

const items = (list: unknown[]) => list;
const login = (id: string, hrefs: string[], category = "LOGIN") => ({
  id, category, urls: hrefs.map((href) => ({ href })),
});

test("findLogin: exact host beats parent, one detail fetch, purpose-based fields", async () => {
  const { f, calls } = fake({
    "/v1/vaults": [{ id: V1 }],
    [`/v1/vaults/${V1}/items`]: items([
      login(I("c"), ["https://gst.gov.in"]),
      login(I("d"), ["https://services.gst.gov.in/login"]),
    ]),
    [`/v1/vaults/${V1}/items/${I("d")}`]: detail(pwFields),
    [`/v1/vaults/${V1}/items/${I("c")}`]: detail(pwFields),
  });
  const r = await firstLogin(conn(), "https://services.gst.gov.in/services/login", { fetch: f });
  assert.deepEqual(r, { username: USER, password: PASS });
  // Review round 2 MED-3: every matching account is read (the parent-domain one too), so several clients are never
  // mistaken for one; the exact host still comes first. Only matching items are fetched.
  const details = calls.filter((c) => /items\/[a-z0-9]{26}$/.test(c.url)).map((c) => c.url);
  assert.equal(details.length, 2);
  assert.ok(details[0]!.endsWith(I("d")), "the exact host first");
});

test("findLogin: non-LOGIN ignored; no password ignored; no match null", async () => {
  const a = fake({
    "/v1/vaults": [{ id: V1 }],
    [`/v1/vaults/${V1}/items`]: items([login(I("c"), ["https://x.com"], "SECURE_NOTE")]),
  });
  assert.equal(await firstLogin(conn(), "https://x.com", { fetch: a.f }), null);
  assert.equal(a.calls.length, 2);
  const b = fake({
    "/v1/vaults": [{ id: V1 }],
    [`/v1/vaults/${V1}/items`]: items([login(I("c"), ["https://x.com"])]),
    [`/v1/vaults/${V1}/items/${I("c")}`]: detail([{ purpose: "USERNAME", value: USER }]),
  });
  assert.equal(await firstLogin(conn(), "https://x.com", { fetch: b.f }), null);
  const c = fake({ "/v1/vaults": [{ id: V1 }], [`/v1/vaults/${V1}/items`]: items([login(I("c"), ["https://y.com"])]) });
  assert.equal(await firstLogin(conn(), "https://x.com", { fetch: c.f }), null);
});

test("findLogin: configured vault restricts search; no username gives null", async () => {
  const { f, calls } = fake({
    [`/v1/vaults/${V2}/items`]: items([login(I("c"), ["https://x.com"])]),
    [`/v1/vaults/${V2}/items/${I("c")}`]: detail([{ purpose: "PASSWORD", value: PASS }]),
  });
  const r = await firstLogin(conn({ vault: V2 }), "https://x.com", { fetch: f });
  assert.deepEqual(r, { username: null, password: PASS });
  assert.ok(calls.every((c) => !c.url.endsWith("/v1/vaults") && !c.url.includes(V1)));
});

test("findLogin: bad server ids refused", async () => {
  const { f } = fake({ "/v1/vaults": [{ id: "../evil" }] });
  await assert.rejects(firstLogin(conn(), "https://x.com", { fetch: f }), (e) => (e as PmError).why === "bad_answer");
});

test("R2: errors and label never hold the token or values", async () => {
  const c = op.parseConnect({ server: "https://connect.example.com", token: TOKEN });
  assert.ok(!c.label.includes(TOKEN));
  for (const r of [401, 500, "timeout" as const]) {
    try {
      await firstLogin(conn(), "https://x.com", { fetch: fake({ "/v1/vaults": r }).f, timeoutMs: 20 });
      assert.fail("should throw");
    } catch (e) {
      const m = String((e as Error).message) + String((e as Error).stack?.split("\n")[0]);
      assert.ok(!m.includes(TOKEN) && !m.includes(PASS) && !m.includes(USER));
    }
  }
  try {
    op.parseConnect({ server: `http://x.com`, token: TOKEN });
  } catch (e) {
    assert.ok(!(e as Error).message.includes(TOKEN));
  }
});
