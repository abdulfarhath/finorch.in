import { test } from "node:test";
import assert from "node:assert/strict";
import { bitwarden } from "./bitwarden";
import { PmError } from "./types";

/** The contract returns every tied login (findLogins); these rows check the one best (or none). */
const firstLogin = async (...a: Parameters<typeof bitwarden.findLogins>) => (await bitwarden.findLogins(...a))[0] ?? null;

const SECRET = "proxy-secret-XYZ";
const PASS = "p4ss-w0rd-QQQ";
const USER = "user-name-QQQ";
const conn = { secret: { secret: SECRET }, config: { baseUrl: "http://localhost:8087" } };

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const items = (list: unknown[]) => json({ success: true, data: { object: "list", data: list } });
const item = (uri: string, password: string | null = PASS, type = 1) => ({
  type, login: { uris: [{ uri }], username: USER, password },
});
function fake(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return handler(url, init); }) as unknown as typeof fetch;
  return { f, calls };
}
const status = (s: string) => json({ success: true, data: { template: { status: s } } });
const why = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as PmError).why; } return "none"; };

test("parseConnect accepts loopback http and https, label is host", () => {
  assert.equal(bitwarden.parseConnect({ baseUrl: "http://localhost:8087", secret: SECRET }).label, "localhost:8087");
  const c = bitwarden.parseConnect({ baseUrl: "https://bw.example.com/", secret: SECRET });
  assert.equal(c.config.baseUrl, "https://bw.example.com");
  assert.equal(c.secret.secret, SECRET);
  assert.equal(JSON.stringify(c.config).includes(SECRET), false);
});

test("parseConnect rejects bad urls and long input", () => {
  for (const baseUrl of ["http://bw.example.com", "ftp://x.com", "nope", "", "https://u:p@x.com", "https://x.com/?a=1", "https://x.com/#f", "https://x.com/" + "a".repeat(2100)])
    assert.throws(() => bitwarden.parseConnect({ baseUrl }), (e) => e instanceof PmError && e.why === "bad_input", baseUrl);
  assert.throws(() => bitwarden.parseConnect({ baseUrl: "https://x.com", secret: "a".repeat(4097) }), PmError);
});

test("test: ok, locked, 401, timeout", async () => {
  assert.deepEqual(await bitwarden.test(conn, { fetch: fake(() => status("unlocked")).f }), {});
  assert.equal(await why(bitwarden.test(conn, { fetch: fake(() => status("locked")).f })), "unauthorized");
  assert.equal(await why(bitwarden.test(conn, { fetch: fake(() => new Response("x", { status: 401 })).f })), "unauthorized");
  assert.equal(await why(bitwarden.test(conn, { fetch: fake(() => new Response("x", { status: 502 })).f })), "unreachable");
  const hang = (async (_u: string, init: RequestInit) =>
    new Promise((_r, rej) => init.signal!.addEventListener("abort", () => rej(new Error("aborted"))))) as unknown as typeof fetch;
  assert.equal(await why(bitwarden.test(conn, { fetch: hang, timeoutMs: 20 })), "unreachable");
  assert.equal(await why(bitwarden.test(conn, { fetch: fake(() => json({ nope: 1 })).f })), "bad_answer");
  assert.equal(await why(bitwarden.test(conn, { fetch: fake(() => new Response("<html>")).f })), "bad_answer");
});

test("findLogin: exact host beats parent domain", async () => {
  const f = fake(() => items([
    { ...item("https://gst.gov.in"), login: { uris: [{ uri: "https://gst.gov.in" }], username: "parent", password: "pp" } },
    { ...item("https://services.gst.gov.in/login"), login: { uris: [{ uri: "https://services.gst.gov.in/login" }], username: "exact", password: "ee" } },
  ]));
  const r = await firstLogin(conn, "https://services.gst.gov.in/services/login", { fetch: f.f });
  assert.deepEqual(r, { username: "exact", password: "ee" });
  // Review L5: only the page's origin goes to the owner's server, never its path (it may hold a client id).
  assert.ok(f.calls[0].url.endsWith("/list/object/items?url=" + encodeURIComponent("https://services.gst.gov.in")));
  assert.ok(!f.calls[0].url.includes(encodeURIComponent("/services/login")));
});

test("findLogin: ignores non-matching, no-password and non-login items; none = null", async () => {
  const f = fake(() => items([item("https://evil.com"), item("https://site.com", null), item("https://site.com", PASS, 2)]));
  assert.equal(await firstLogin(conn, "https://site.com/a", { fetch: f.f }), null);
  assert.equal(await firstLogin(conn, "https://site.com/a", { fetch: fake(() => items([])).f }), null);
});

test("requests use redirect error, bearer, and abort signal", async () => {
  const f = fake(() => items([item("https://site.com")]));
  await firstLogin(conn, "https://site.com/", { fetch: f.f });
  assert.equal(f.calls[0].init.redirect, "error");
  assert.ok(f.calls[0].init.signal);
  assert.equal((f.calls[0].init.headers as Record<string, string>).authorization, `Bearer ${SECRET}`);
});

test("R2: errors and label never hold the secret or the password", async () => {
  const bodies = [new Response(`${PASS} ${SECRET}`, { status: 500 }), new Response(`${PASS} ${SECRET}`), new Response(`${PASS}`, { status: 401 })];
  for (const b of bodies) {
    try { await firstLogin(conn, "https://site.com/", { fetch: fake(() => b.clone()).f }); assert.fail("no throw"); }
    catch (e) {
      const m = String((e as Error).message) + String((e as Error).stack?.split("\n")[0]);
      assert.equal(m.includes(SECRET) || m.includes(PASS) || m.includes(USER), false);
    }
  }
  const thrower = (async () => { throw new Error(`boom ${SECRET}`); }) as unknown as typeof fetch;
  try { await bitwarden.test(conn, { fetch: thrower }); assert.fail("no throw"); }
  catch (e) { assert.equal((e as Error).message.includes(SECRET), false); }
  const c = bitwarden.parseConnect({ baseUrl: "https://bw.example.com", secret: SECRET });
  assert.equal(c.label.includes(SECRET), false);
});

test("connect (review M3): off this machine `bw serve` must sit behind a proxy secret", () => {
  assert.throws(() => bitwarden.parseConnect({ baseUrl: "https://bw.example.com" }), (e) => (e as PmError).why === "bad_input");
  assert.doesNotThrow(() => bitwarden.parseConnect({ baseUrl: "https://bw.example.com", secret: "s3cret" }));
  assert.doesNotThrow(() => bitwarden.parseConnect({ baseUrl: "http://localhost:8087" }), "loopback needs none");
});

test("findLogins: every tied account for the site is returned (never only the first)", async () => {
  const f = fake(() => items([
    { ...item("https://site.com"), login: { uris: [{ uri: "https://site.com" }], username: "a", password: "pa" } },
    { ...item("https://site.com"), login: { uris: [{ uri: "https://site.com/x" }], username: "b", password: "pb" } },
  ]));
  assert.deepEqual((await bitwarden.findLogins(conn, "https://site.com/", { fetch: f.f })).map((x) => x.username), ["a", "b"]);
});
