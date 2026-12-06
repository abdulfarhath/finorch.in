/**
 * D-172: the Zoho CRM connector (India) and the whole Zoho link life with the real core: tokens sealed in the vault
 * (memStore + sealTokens), the "Zoho-oauthtoken" header, refresh, Zoho's dead grant (HTTP 200 + {"error":"invalid_code"})
 * -> "connect again", disconnect revokes with the token in the query. A fake Zoho behind `fetch` (no network, no real
 * account, synthetic data); a leak grep over everything the brain and the chat get.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { openTokens } from "@orchesh/db";
import { startAuth } from "../oauth";
import { providerById, providerReady, toolsFor } from "../registry";
import { useConnector, type AvailableTool, type ConnectorDeps, type ConnectorOutcome } from "../run-tool";
import { memStore } from "../testkit";
import { disconnectIn } from "../tokens";
import "./index";
import { zohoTiming } from "./zoho-common";

process.env.KEY_PROVIDER = "local";
process.env.LOCAL_MASTER_KEY ??= randomBytes(32).toString("base64");
zohoTiming.waitMs = () => 0;

const ENV = { ZOHO_CLIENT_ID: "1000.TESTCLIENT", ZOHO_CLIENT_SECRET: "zoho-test-secret" };
const OLD = "1000.old-access-token";
const NEW = "1000.new-access-token";
const REFRESH = "1000.refresh-token-for-tests";
const ACCOUNTS = [
  { id: "4876000000011001", Account_Name: "Acme Traders Pvt", Industry: "Retail", Phone: "+91 98000 00001", Website: "acme.example", Billing_City: "Pune", Billing_State: "MH", GSTIN_No: "27AAACA1234A1Z5" },
  { id: "4876000000011002", Account_Name: "Zenith Mills, Surat", Industry: "Textiles", Phone: "", Website: "", Billing_City: "Surat", Billing_State: "GJ", GSTIN_No: "" },
];
const SECRET_BITS = ["Acme Traders", "Zenith Mills", "27AAACA1234A1Z5", "AAACA1234A", "4876000000011001", "Kiran Rao", "Ledger audit FY26", "250000", OLD, NEW, REFRESH];

type Req = { method: string; url: URL; auth: string | null; body: string };

function fakeZoho(o: { refresh?: "ok" | "dead"; empty?: boolean; more?: boolean; fieldsStatus?: number; total?: number } = {}) {
  const reqs: Req[] = [];
  let access = OLD;
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    reqs.push({ method: init?.method ?? "GET", url, auth: new Headers(init?.headers).get("authorization"), body: String(init?.body ?? "") });
    const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
    if (url.host === "accounts.zoho.in") {
      if (url.pathname === "/oauth/v2/token/revoke") return json(200, { status: "success" });
      if (url.pathname === "/oauth/v2/token") {
        if (o.refresh === "dead") return json(200, { error: "invalid_code" });
        access = NEW;
        return json(200, { access_token: NEW, api_domain: "https://www.zohoapis.in", token_type: "Bearer", expires_in: 3600 });
      }
    }
    if (url.host !== "www.zohoapis.in" || !url.pathname.startsWith("/crm/v8/")) return json(404, {});
    if (new Headers(init?.headers).get("authorization") !== `Zoho-oauthtoken ${access}`) return json(401, { code: "INVALID_TOKEN" });
    const p = url.pathname.slice("/crm/v8".length);
    if (p === "/settings/fields" && o.fieldsStatus) return json(o.fieldsStatus, { code: o.fieldsStatus === 400 ? "INVALID_MODULE" : "X", message: "Acme Traders secret" });
    if (o.total && p === "/Contacts") {
      // Zoho: `page` works up to 2,000 records; after that only the page_token of the last answer does.
      const q = url.searchParams;
      const tok = q.get("page_token");
      const pg = tok ? Number(tok.slice(1)) : Number(q.get("page") ?? 1);
      if (!tok && pg > 10) return json(400, { code: "DISCOVERY_LIMIT" });
      const from = (pg - 1) * 200;
      const data = Array.from({ length: Math.max(0, Math.min(200, o.total - from)) }, (_, i) => ({ First_Name: "P", Last_Name: `R${from + i}` }));
      return json(200, { data, info: { more_records: from + 200 < o.total, ...(from + 200 < o.total ? { next_page_token: `t${pg + 1}` } : {}) } });
    }
    if (p === "/settings/fields") return json(200, { fields: [{ api_name: "Account_Name" }, { api_name: "GSTIN_No" }, { api_name: "Industry" }, { api_name: "bad name; drop" }] });
    if (o.empty) return new Response(null, { status: 204 });
    const info = { more_records: !!o.more };
    if (p === "/Accounts") return json(200, { data: ACCOUNTS, info });
    if (p === "/Contacts") return json(200, { data: [{ First_Name: "Kiran", Last_Name: "Rao", Account_Name: { name: "Acme Traders Pvt", id: "1" }, Email: "kiran@acme.example" }], info });
    if (p === "/Deals") return json(200, { data: [{ Deal_Name: "Ledger audit FY26", Stage: "Proposal", Amount: 250000, Closing_Date: "2026-12-31", Account_Name: { name: "Acme Traders Pvt", id: "1" } }], info });
    if (p === "/Leads") return json(200, { data: [{ First_Name: "Kiran", Last_Name: "Rao", Company: "Zenith Mills, Surat", Lead_Status: "New" }], info });
    return json(404, {});
  }) as typeof fetch;
  return { f, reqs };
}

async function setup(z: ReturnType<typeof fakeZoho>, expiresAt = Date.now() + 3_600_000, userId = "u1") {
  const store = memStore();
  await store.saveTokens("zoho-crm", { access_token: OLD, refresh_token: REFRESH, expires_at: expiresAt }, { scopes: ["ZohoCRM.modules.accounts.READ"], accountLabel: null });
  const files = new Map<string, { fileName: string; mime: string; text: string }>();
  const p = providerById("zoho-crm")!;
  const deps: ConnectorDeps = {
    store, userId, sessionId: "s1", chatId: "c1", env: ENV, fetch: z.f,
    // As server.ts availableTools: the provider's apiHosts and authScheme.
    available: async () => (await store.list()).filter((r) => r.status === "connected").flatMap((r) =>
      toolsFor([r.provider]).map((tool): AvailableTool => ({ tool, provider: r.provider, app: "Zoho CRM", apiHosts: p.apiHosts ?? [], ...(p.authScheme ? { authScheme: p.authScheme } : {}) }))),
    putValue: async (name) => name,
    putFile: async (name, fileName, mime, bytes) => { files.set(name, { fileName, mime, text: bytes.toString("utf8") }); },
    createCall: async () => "call-1",
  };
  const outs: ConnectorOutcome[] = [];
  const run = async (tool: string, input: unknown) => {
    const r = await useConnector(deps, { tool: `zoho-crm.${tool}`, input });
    outs.push(r);
    return r;
  };
  return { store, run, files, outs };
}

const noLeak = (outs: readonly ConnectorOutcome[]) => {
  const all = JSON.stringify(outs);
  for (const bit of SECRET_BITS) assert.ok(!all.includes(bit), `no "${bit}" in what the brain and the chat get`);
};

test("D-172: Zoho CRM is the India data centre, read scopes only, the same Zoho client env names, ready only with both", () => {
  const p = providerById("zoho-crm")!;
  assert.ok(p);
  assert.equal(providerReady("zoho-crm", {}), false, "no env: not set up");
  assert.equal(providerReady("zoho-crm", { ZOHO_CLIENT_ID: "x" }), false);
  assert.equal(providerReady("zoho-crm", ENV), true);
  assert.ok(p.scopes.every((s) => s.startsWith("ZohoCRM.") && s.endsWith(".READ")));
  const s = startAuth(p, { userId: "u1", appUrl: "http://localhost:3100", secret: "app-secret", env: ENV });
  assert.ok(s.ok);
  const u = new URL(s.location);
  assert.equal(`${u.origin}${u.pathname}`, "https://accounts.zoho.in/oauth/v2/auth");
  assert.equal(u.searchParams.get("scope"), p.scopes.join(","));
  assert.equal(u.searchParams.get("redirect_uri"), "http://localhost:3100/api/connect/zoho-crm/callback");
  assert.equal(u.searchParams.get("access_type"), "offline");
  assert.deepEqual(p.apiHosts, ["www.zohoapis.in"]);
  assert.equal(p.authScheme, "Zoho-oauthtoken");
  assert.deepEqual(toolsFor(["zoho-crm"]).map((t) => t.name).sort(), ["zoho-crm.list_accounts", "zoho-crm.list_contacts", "zoho-crm.list_deals", "zoho-crm.list_leads"]);
  assert.ok(toolsFor(["zoho-crm"]).every((t) => t.kind === "read"));
});

test("D-172: tokens are sealed; list_accounts sends GET with the Zoho header and saves a CSV with gstin and pan picked by code", async () => {
  const z = fakeZoho();
  const s = await setup(z);
  const row = s.store.rows.get("zoho-crm")!;
  assert.ok(!row.tokenCiphertext.includes(OLD) && !row.tokenCiphertext.includes(REFRESH), "no token as plain text");
  const r = await s.run("list_accounts", {});
  assert.ok(r.ok);
  for (const q of z.reqs) {
    assert.equal(q.method, "GET");
    assert.equal(q.url.host, "www.zohoapis.in");
    assert.equal(q.auth, `Zoho-oauthtoken ${OLD}`);
  }
  const list = z.reqs.find((q) => q.url.pathname === "/crm/v8/Accounts")!;
  assert.equal(list.url.searchParams.get("fields"), "Account_Name,Industry,Phone,Website,Billing_City,Billing_State,GSTIN_No", "only plain tax field names are asked");
  const f = s.files.get("file.zoho_crm_accounts")!;
  assert.equal(f.mime, "text/csv");
  const lines = f.text.replace(/^\uFEFF/, "").trim().split("\r\n");
  assert.equal(lines[0], "account_name,industry,phone,website,billing_city,billing_state,gstin,pan");
  assert.ok(lines[1]!.endsWith(",27AAACA1234A1Z5,AAACA1234A"));
  assert.ok(lines[2]!.startsWith(`"Zenith Mills, Surat"`));
  assert.equal(r.summary, "2 accounts saved as file.zoho_crm_accounts (CSV, 8 columns).");
  noLeak(s.outs);
});

test("D-172: contacts, deals and leads go to their own CSV files; lookups show their name; a next page is offered", async () => {
  const z = fakeZoho({ more: true });
  const s = await setup(z);
  const c = await s.run("list_contacts", { max: 50, page: 2 });
  assert.ok(c.ok);
  const q = z.reqs.at(-1)!.url.searchParams;
  assert.equal(q.get("page"), "2");
  assert.equal(q.get("per_page"), "50");
  assert.equal(q.get("fields"), "First_Name,Last_Name,Account_Name,Email,Phone,Title");
  assert.ok(s.files.get("file.zoho_crm_contacts")!.text.includes("Kiran,Rao,Acme Traders Pvt,kiran@acme.example"));
  assert.equal(c.summary, "1 contact saved as file.zoho_crm_contacts (CSV, 6 columns). More are in Zoho CRM: ask for page 3.");
  assert.ok((await s.run("list_deals", {})).ok);
  assert.ok(s.files.get("file.zoho_crm_deals")!.text.includes("Ledger audit FY26,Proposal,250000,2026-12-31,Acme Traders Pvt"));
  assert.ok((await s.run("list_leads", {})).ok);
  assert.ok(s.files.has("file.zoho_crm_leads"));
  noLeak(s.outs);
});

test("D-172: an empty module (HTTP 204) says none found and saves no file; bad inputs are refused before any call", async () => {
  const z = fakeZoho({ empty: true });
  const s = await setup(z);
  const r = await s.run("list_deals", {});
  assert.ok(r.ok);
  assert.equal(r.summary, "No deals found.");
  assert.equal(s.files.size, 0);
  const before = z.reqs.length;
  for (const input of [{ max: 500 }, { page: 11 }, { module: "Users" }, { fields: "Email" }]) {
    assert.equal((await s.run("list_deals", input)).ok, false, JSON.stringify(input));
  }
  assert.equal(z.reqs.length, before);
});

test("D-172: an old token is refreshed at accounts.zoho.in and the new one is used and sealed", async () => {
  const z = fakeZoho({ refresh: "ok" });
  const s = await setup(z, Date.now() - 1000);
  const r = await s.run("list_leads", {});
  assert.ok(r.ok);
  const t = z.reqs.find((q) => q.url.pathname === "/oauth/v2/token")!;
  assert.equal(t.method, "POST");
  assert.equal(new URLSearchParams(t.body).get("grant_type"), "refresh_token");
  assert.equal(z.reqs.at(-1)!.auth, `Zoho-oauthtoken ${NEW}`);
  const row = s.store.rows.get("zoho-crm")!;
  assert.equal((await openTokens(row)).access_token, NEW);
  assert.equal((await openTokens(row)).refresh_token, REFRESH, "Zoho sends no new refresh token: the old one is kept");
  noLeak(s.outs);
});

test("D-172: Zoho's dead grant (HTTP 200 + invalid_code) ends the link: the card then says connect again", async () => {
  const z = fakeZoho({ refresh: "dead" });
  const s = await setup(z, Date.now() - 1000);
  const r = await s.run("list_accounts", {});
  assert.equal(r.ok, false);
  assert.equal(s.store.rows.get("zoho-crm")!.status, "expired");
  assert.ok(!z.reqs.some((q) => q.url.host === "www.zohoapis.in"), "no API call without a token");
  noLeak(s.outs);
});

test("D-172: disconnect revokes the refresh token at accounts.zoho.in with the token in the query, then deletes the link", async () => {
  const z = fakeZoho();
  const s = await setup(z);
  assert.equal(await disconnectIn(s.store, "zoho-crm", { env: ENV, fetch: z.f }), true);
  const rv = z.reqs.find((q) => q.url.pathname === "/oauth/v2/token/revoke")!;
  assert.equal(rv.method, "POST");
  assert.equal(rv.url.searchParams.get("token"), REFRESH);
  assert.equal(rv.body, "", "no client secret is sent to revoke");
  assert.equal(s.store.rows.has("zoho-crm"), false);
});

test("review: one user's 100 Zoho calls in a minute do not make another user wait (the limit is per user, not one bucket for the server)", async () => {
  // The earlier tests here made calls as u1 in this minute; a fresh user still has its whole minute.
  const work = (async () => {
    const other = await setup(fakeZoho(), Date.now() + 3_600_000, "u-other");
    for (let i = 0; i < 100; i++) assert.ok((await other.run("list_contacts", {})).ok);
    const s = await setup(fakeZoho());
    return s.run("list_leads", {});
  })();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<"late">((res) => { timer = setTimeout(() => res("late"), 5000); timer.unref(); });
  const r = await Promise.race([work, late]);
  clearTimeout(timer);
  assert.notEqual(r, "late", "a user waited on another user's minute");
  assert.ok(r !== "late" && r.ok);
});

test("review: taxFields: only 'no such field' (400) is an empty list; a limit, a server error or an expired link is an error the user sees", async () => {
  const none = await setup(fakeZoho({ fieldsStatus: 400 }));
  const r400 = await none.run("list_accounts", {});
  assert.ok(r400.ok, "a missing module is no tax columns, still a list");
  assert.ok(!none.files.get("file.zoho_crm_accounts")!.text.includes("GSTIN_No"));
  for (const status of [429, 500, 503]) {
    const z = fakeZoho({ fieldsStatus: status });
    const s = await setup(z);
    const r = await s.run("list_accounts", {});
    assert.equal(r.ok, false, `status ${status} is an error`);
    assert.equal(s.files.size, 0, "no half list is saved");
    assert.ok(!z.reqs.some((q) => q.url.pathname === "/crm/v8/Accounts"), "the list is not read without the tax fields");
    if (status === 429) assert.equal(z.reqs.filter((q) => q.url.pathname === "/crm/v8/settings/fields").length, 2, "retried once per client.ts, then given up");
    noLeak(s.outs);
  }
  // An expired link (the token is refused twice) ends the link; it is not hidden as an empty field list.
  const dead = await setup(fakeZoho({ refresh: "dead" }), Date.now() - 1000);
  assert.equal((await dead.run("list_accounts", {})).ok, false);
  assert.equal(dead.store.rows.get("zoho-crm")!.status, "expired");
});

test("review: pages reads many pages in one file, past 2,000 records with the page token (shortcut 296)", async () => {
  const z = fakeZoho({ total: 2600 });
  const s = await setup(z);
  const r = await s.run("list_contacts", { pages: 14 });
  assert.ok(r.ok);
  assert.equal(r.summary, "2,600 contacts saved as file.zoho_crm_contacts (CSV, 6 columns).");
  const calls = z.reqs.filter((q) => q.url.pathname === "/crm/v8/Contacts");
  assert.equal(calls.length, 13);
  assert.equal(calls[0]!.url.searchParams.get("page"), "1");
  assert.equal(calls[0]!.url.searchParams.get("page_token"), null);
  assert.equal(calls[1]!.url.searchParams.get("page_token"), "t2", "the token of the last answer, not a page number");
  assert.equal(calls[1]!.url.searchParams.get("page"), null);
  assert.equal(calls[12]!.url.searchParams.get("page_token"), "t13");
  const lines = s.files.get("file.zoho_crm_contacts")!.text.replace(/^\uFEFF/, "").trim().split("\r\n");
  assert.equal(lines.length, 2601);
  assert.ok(lines.at(-1)!.includes("R2599"));
  // A page limit short of the end says more are there.
  const short = await (await setup(fakeZoho({ total: 2600 }))).run("list_contacts", { pages: 2 });
  assert.ok(short.ok);
  assert.match(short.summary, /400 contacts saved.* More are in Zoho CRM: ask for more pages\.$/);
  // pages is a count of its own: no max or page with it, at most 50.
  const before = z.reqs.length;
  for (const input of [{ pages: 2, page: 2 }, { pages: 2, max: 10 }, { pages: 51 }, { pages: 0 }]) assert.equal((await s.run("list_contacts", input)).ok, false, JSON.stringify(input));
  assert.equal(z.reqs.length, before);
  noLeak(s.outs);
});
