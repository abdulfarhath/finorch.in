/**
 * C3b (D-163): the Zoho Books connector (India). A fake Zoho API behind `deps.fetch` (no network): the OAuth start URL,
 * the token answer, every tool through `useConnector`, the 429 retry, read only (GET only), and a leak grep: no
 * customer name, amount, id or token reaches the brain's outcome.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConnectorTool } from "@orchesh/shared";
import { finishAuth, startAuth } from "../oauth";
import { providerById, providerReady, toolsFor } from "../registry";
import { useConnector, type AvailableTool, type ConnectorDeps, type ConnectorOutcome } from "../run-tool";
import type { ConnStore } from "../tokens";
import { csvCell, zohoTiming } from "./zoho-books";

const ENV = { ZOHO_CLIENT_ID: "1000.TESTCLIENT", ZOHO_CLIENT_SECRET: "zoho-test-secret" };
const TOKEN = "1000.access-token-for-tests";
const ORG_A = "60012345678";
const ORG_B = "60087654321";
const INV_ID = "2345000000123456";
const INVOICES = [
  { invoice_id: INV_ID, invoice_number: "INV-000101", date: "2026-11-02", due_date: "2026-12-02", customer_name: "Acme Traders Pvt", status: "overdue", currency_code: "INR", total: 118000, balance: 118000, reference_number: "=HYPERLINK(1)" },
  { invoice_id: "2345000000123457", invoice_number: "INV-000102", date: "2026-11-05", due_date: "2026-12-05", customer_name: "Zenith Mills, Pune", status: "paid", currency_code: "INR", total: 59000, balance: 0, reference_number: "" },
];
const SECRET_BITS = ["Acme Traders", "Zenith Mills", "118000", "59000", "INV-000101", ORG_A, ORG_B, INV_ID, "Bharat Ledger Works", "Kaveri Supplies", "27AAACA1234A1Z5", TOKEN];

zohoTiming.waitMs = () => 0;

type Req = { method: string; url: URL; auth: string | null };

function fakeZoho(o: { orgs?: { organization_id: string; name: string; is_default_org?: boolean }[]; tooMany?: number } = {}) {
  const reqs: Req[] = [];
  let tooMany = o.tooMany ?? 0;
  const orgs = o.orgs ?? [{ organization_id: ORG_A, name: "Bharat Ledger Works", is_default_org: true }];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    reqs.push({ method: init?.method ?? "GET", url, auth: new Headers(init?.headers).get("authorization") });
    const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
    if (url.host !== "www.zohoapis.in") return json(404, { code: 404 });
    if (tooMany > 0) {
      tooMany--;
      return new Response("{}", { status: 429, headers: { "retry-after": "0" } });
    }
    const p = url.pathname.replace("/books/v3", "");
    if (p === "/organizations") return json(200, { code: 0, organizations: orgs });
    if (url.searchParams.get("organization_id") !== ORG_A && url.searchParams.get("organization_id") !== ORG_B) return json(400, { code: 6041, message: "bad org" });
    if (p === "/invoices") {
      const no = url.searchParams.get("invoice_number");
      const list = no ? INVOICES.filter((i) => i.invoice_number === no) : INVOICES;
      return json(200, { code: 0, invoices: list, page_context: { page: 1, per_page: 200, has_more_page: !no } });
    }
    if (p === `/invoices/${INV_ID}`) {
      return json(200, { code: 0, invoice: { ...INVOICES[0], gst_no: "27AAACA1234A1Z5", place_of_supply: "MH", sub_total: 100000, tax_total: 18000, line_items: [
        { name: "Audit fee", description: "FY 2025-26", hsn_or_sac: "998221", quantity: 1, rate: 100000, tax_percentage: 18, item_total: 100000 },
      ] } });
    }
    if (p === "/bills") return json(200, { code: 0, bills: [{ bill_number: "B-1", vendor_name: "Kaveri Supplies", total: 59000, status: "open" }], page_context: { has_more_page: false } });
    if (p === "/contacts") {
      return json(200, { code: 0, contacts: [
        { contact_name: "Kaveri Supplies", contact_type: "vendor", status: "active" },
        { contact_name: "Acme Traders Pvt", contact_type: "customer", status: "active" },
      ], page_context: { has_more_page: false } });
    }
    return json(404, { code: 5, message: "not found" });
  }) as typeof fetch;
  return { f, reqs };
}

function setup(z: ReturnType<typeof fakeZoho>, vault: Record<string, string> = {}) {
  const values = new Map<string, { label: string; value: string }>();
  const files = new Map<string, { fileName: string; mime: string; text: string }>();
  const p = providerById("zoho-books")!;
  const found = toolsFor(["zoho-books"]).map((tool): AvailableTool => ({ tool, provider: "zoho-books", app: "Zoho Books", apiHosts: p.apiHosts ?? [] }));
  const conn = { touch: async () => undefined, setStatus: async () => undefined } as unknown as ConnStore;
  const deps: ConnectorDeps = {
    store: conn, userId: "u1", sessionId: "s1", chatId: "c1",
    available: async () => found,
    putValue: async (name, label, value) => { values.set(name, { label, value }); return name; },
    putFile: async (name, fileName, mime, bytes) => { files.set(name, { fileName, mime, text: bytes.toString("utf8") }); },
    getValue: async (n) => vault[n] ?? values.get(n)?.value ?? null,
    createCall: async () => "call-1",
    token: async () => TOKEN,
    fetch: z.f,
  };
  const outs: ConnectorOutcome[] = [];
  const run = async (tool: string, input: unknown) => {
    const r = await useConnector(deps, { tool: `zoho-books.${tool}`, input });
    outs.push(r);
    return r;
  };
  return { run, values, files, outs };
}

const noLeak = (outs: readonly ConnectorOutcome[]) => {
  const all = JSON.stringify(outs);
  for (const bit of SECRET_BITS) assert.ok(!all.includes(bit), `no "${bit}" in what the brain and the chat get`);
};

test("D-163: the provider is the Zoho India data centre: comma scopes, offline + consent, ready only with both env names", () => {
  const p = providerById("zoho-books")!;
  assert.ok(p);
  assert.equal(providerReady("zoho-books", {}), false, "no env: not set up");
  assert.equal(providerReady("zoho-books", { ZOHO_CLIENT_ID: "x" }), false);
  assert.equal(providerReady("zoho-books", ENV), true);
  const s = startAuth(p, { userId: "u1", appUrl: "http://localhost:3100", secret: "app-secret", env: ENV });
  assert.ok(s.ok);
  const u = new URL(s.location);
  assert.equal(`${u.origin}${u.pathname}`, "https://accounts.zoho.in/oauth/v2/auth");
  assert.equal(u.searchParams.get("scope"), "ZohoBooks.invoices.READ,ZohoBooks.bills.READ,ZohoBooks.contacts.READ,ZohoBooks.settings.READ");
  assert.equal(u.searchParams.get("access_type"), "offline");
  assert.equal(u.searchParams.get("prompt"), "consent");
  assert.equal(u.searchParams.get("redirect_uri"), "http://localhost:3100/api/connect/zoho-books/callback");
  assert.equal(u.searchParams.get("client_id"), ENV.ZOHO_CLIENT_ID);
  assert.ok(!/READ,?ZohoBooks\.[a-z]+\.(CREATE|UPDATE|DELETE|ALL)/.test(p.scopes.join(",")), "read scopes only");
  assert.ok(p.scopes.every((x) => x.endsWith(".READ")));
  assert.equal(p.tokenUrl, "https://accounts.zoho.in/oauth/v2/token");
  assert.equal(p.revokeUrl, "https://accounts.zoho.in/oauth/v2/token/revoke");
  assert.deepEqual(p.apiHosts, ["www.zohoapis.in"]);
});

test("D-163: the callback trades the code at accounts.zoho.in and keeps the refresh token (fake token server)", async () => {
  const p = providerById("zoho-books")!;
  const s = startAuth(p, { userId: "u1", appUrl: "http://localhost:3100", secret: "app-secret", env: ENV, now: 1_000_000 });
  assert.ok(s.ok);
  const state = new URL(s.location).searchParams.get("state")!;
  let sent: URLSearchParams | null = null;
  let to = "";
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    to = String(url);
    sent = new URLSearchParams(String(init?.body));
    return new Response(JSON.stringify({ access_token: TOKEN, refresh_token: "1000.refresh", api_domain: "https://www.zohoapis.in", token_type: "Bearer", expires_in: 3600 }), { status: 200 });
  }) as typeof fetch;
  const r = await finishAuth(p, {
    userId: "u1", appUrl: "http://localhost:3100", secret: "app-secret", env: ENV, now: 1_000_000, fetch: f,
    query: new URLSearchParams({ code: "1000.code", state }), cookie: s.cookie.value,
  });
  assert.ok(r.ok);
  assert.equal(to, "https://accounts.zoho.in/oauth/v2/token");
  assert.equal(sent!.get("grant_type"), "authorization_code");
  assert.equal(sent!.get("client_secret"), ENV.ZOHO_CLIENT_SECRET);
  assert.equal(r.tokens.refresh_token, "1000.refresh");
  assert.equal(r.tokens.expires_at, 1_000_000 + 3_600_000);
  assert.equal(r.accountLabel, null);

  // Zoho answers a bad code with HTTP 200 and {error}: that is a failed connect, not a token.
  const bad = (async () => new Response(JSON.stringify({ error: "invalid_code" }), { status: 200 })) as typeof fetch;
  const r2 = await finishAuth(p, {
    userId: "u1", appUrl: "http://localhost:3100", secret: "app-secret", env: ENV, now: 1_000_000, fetch: bad,
    query: new URLSearchParams({ code: "1000.code", state }), cookie: s.cookie.value,
  });
  assert.deepEqual(r2, { ok: false, why: "exchange_failed" });
});

test("D-163: read only: every tool is kind read, named zoho-books.<action>, and sends GET only", async () => {
  const tools = toolsFor(["zoho-books"]);
  assert.deepEqual(tools.map((t) => t.name).sort(), ["zoho-books.get_invoice", "zoho-books.list_bills", "zoho-books.list_contacts", "zoho-books.list_invoices", "zoho-books.list_orgs"]);
  assert.ok(tools.every((t: ConnectorTool) => t.kind === "read"));
  const z = fakeZoho();
  const s = setup(z);
  for (const [tool, input] of [["list_orgs", {}], ["list_invoices", {}], ["list_bills", {}], ["list_contacts", { type: "customer" }], ["get_invoice", { invoice: "INV-000101" }]] as const) {
    assert.ok((await s.run(tool, input)).ok, tool);
  }
  assert.ok(z.reqs.length >= 5);
  for (const r of z.reqs) {
    assert.equal(r.method, "GET", `${r.url.pathname} is a GET`);
    assert.equal(r.url.host, "www.zohoapis.in");
    assert.ok(r.url.pathname.startsWith("/books/v3/"));
    assert.equal(r.auth, `Bearer ${TOKEN}`);
  }
  noLeak(s.outs);
});

test("D-163: list_orgs saves ids and names as values; the summary holds names of values only", async () => {
  const s = setup(fakeZoho({ orgs: [{ organization_id: ORG_A, name: "Bharat Ledger Works" }, { organization_id: ORG_B, name: "Kaveri Supplies", is_default_org: true }] }));
  const r = await s.run("list_orgs", {});
  assert.ok(r.ok);
  assert.equal(s.values.get("session.zoho_org_a")!.value, ORG_A);
  assert.equal(s.values.get("session.zoho_org_b")!.value, ORG_B);
  assert.equal(s.values.get("session.zoho_org_b_name")!.value, "Kaveri Supplies");
  assert.equal(s.values.get("session.zoho_org_b")!.label, "Zoho Books organization B: id");
  assert.deepEqual(r.stored.map((x) => x.name), ["session.zoho_org_a", "session.zoho_org_a_name", "session.zoho_org_b", "session.zoho_org_b_name"]);
  assert.equal(r.summary, "2 organizations saved. The main one in Zoho is session.zoho_org_b.");
  assert.match(JSON.stringify(r.card), /Zoho Books organization A: id \[session\.zoho_org_a\]/, "the card lists the names code saved");
  noLeak(s.outs);
});

test("D-163: list_invoices saves a CSV file (formula guard), passes the filters, says when more pages exist", async () => {
  const z = fakeZoho();
  const s = setup(z);
  const r = await s.run("list_invoices", { status: "overdue", from: "2026-11-01", to: "2026-11-30", max: 50, page: 2 });
  assert.ok(r.ok);
  const call = z.reqs.find((x) => x.url.pathname === "/books/v3/invoices")!;
  assert.deepEqual(Object.fromEntries(call.url.searchParams), {
    organization_id: ORG_A, status: "overdue", date_start: "2026-11-01", date_end: "2026-11-30", per_page: "50", page: "2",
  });
  const f = s.files.get("file.zoho_invoices")!;
  assert.equal(f.mime, "text/csv");
  assert.match(f.fileName, /^zoho-invoices-\d{4}-\d{2}-\d{2}\.csv$/);
  const lines = f.text.replace(/^\uFEFF/, "").trim().split("\r\n");
  assert.equal(lines[0], "invoice_number,date,due_date,customer_name,status,currency_code,total,balance,reference_number");
  assert.equal(lines.length, 3);
  assert.ok(lines[1]!.endsWith(",'=HYPERLINK(1)"), "a formula cell gets a leading '");
  assert.ok(lines[2]!.includes(`"Zenith Mills, Pune"`));
  assert.deepEqual(r.stored, [{ name: "file.zoho_invoices", label: f.fileName }]);
  assert.match(r.summary, /^2 invoices saved as file\.zoho_invoices \(CSV, 9 columns\)\. More are in Zoho Books: ask for page 3\.$/);
  noLeak(s.outs);
});

test("D-163: more than one organization and no org: the tool asks for one; an org value picks it; a bad one is refused", async () => {
  const orgs = [{ organization_id: ORG_A, name: "Bharat Ledger Works" }, { organization_id: ORG_B, name: "Kaveri Supplies" }];
  const z = fakeZoho({ orgs });
  const s = setup(z, { "session.zoho_org_z": "not-a-number" });
  const ask = await s.run("list_bills", {});
  assert.ok(ask.ok);
  assert.match(ask.summary, /There are 2 organizations .*zoho-books\.list_orgs/);
  assert.equal(s.files.size, 0);

  await s.run("list_orgs", {});
  const r = await s.run("list_bills", { org: "session.zoho_org_b", status: "open" });
  assert.ok(r.ok);
  assert.equal(z.reqs.at(-1)!.url.searchParams.get("organization_id"), ORG_B);
  assert.ok(s.files.get("file.zoho_bills")!.text.includes("Kaveri Supplies"));
  assert.match(r.summary, /^1 bill saved as file\.zoho_bills/);

  assert.equal((await s.run("list_bills", { org: "session.zoho_org_z" })).ok, false, "a value that is not an org id is refused");
  assert.equal((await s.run("list_bills", { org: "session.pan" })).ok, false, "only a zoho_org value is an org ref");
  assert.equal((await s.run("list_bills", { org: "session.zoho_org_2" })).ok, false, "letters, not digits");
  noLeak(s.outs);
});

test("D-163: list_contacts asks Zoho for one type and keeps only that type in the file", async () => {
  const z = fakeZoho();
  const s = setup(z);
  const r = await s.run("list_contacts", { type: "vendor" });
  assert.ok(r.ok);
  assert.equal(z.reqs.at(-1)!.url.searchParams.get("contact_type"), "vendor");
  const text = s.files.get("file.zoho_vendors")!.text;
  assert.ok(text.includes("Kaveri Supplies"));
  assert.ok(!text.includes("Acme Traders"), "a customer the API gave back anyway is left out");
  assert.match(r.summary, /^1 vendor saved as file\.zoho_vendors/);
  noLeak(s.outs);
});

test("D-163: get_invoice by number (plain or a value name): fields as values, lines as a CSV file, summary value-blind", async () => {
  const z = fakeZoho();
  const s = setup(z, { "session.invoice_no": "INV-000101", "session.invoice_ref": INV_ID });
  const r = await s.run("get_invoice", { invoice: "session.invoice_no" });
  assert.ok(r.ok);
  assert.equal(z.reqs.find((x) => x.url.pathname === "/books/v3/invoices")!.url.searchParams.get("invoice_number"), "INV-000101");
  assert.ok(z.reqs.some((x) => x.url.pathname === `/books/v3/invoices/${INV_ID}`));
  assert.equal(s.values.get("session.zoho_invoice_total")!.value, "118000");
  assert.equal(s.values.get("session.zoho_invoice_customer")!.value, "Acme Traders Pvt");
  assert.equal(s.values.get("session.zoho_invoice_customer_gstin")!.value, "27AAACA1234A1Z5");
  assert.equal(s.values.get("session.zoho_invoice_tax_total")!.label, "Zoho invoice: tax");
  assert.ok(s.files.get("file.zoho_invoice_lines")!.text.includes("998221"));
  assert.match(r.summary, /^Read 1 invoice: 12 values saved as session\.zoho_invoice_\* .* 1 line saved as file\.zoho_invoice_lines\.$/);

  const none = await s.run("get_invoice", { invoice: "INV-999" });
  assert.ok(none.ok);
  assert.equal(none.summary, "No invoice has that number.");
  const before = z.reqs.length;
  const byId = await s.run("get_invoice", { invoice: "session.invoice_ref" });
  assert.ok(byId.ok, "a value that holds the long Zoho invoice id is read directly");
  assert.ok(z.reqs.slice(before).every((x) => x.url.pathname !== "/books/v3/invoices"), "no number search for an id");
  assert.equal((await s.run("get_invoice", { invoice: INV_ID })).ok, false, "a long number typed in the input looks like personal data: refused");
  noLeak(s.outs);
});

test("D-163: a 429 gets one more try; a second 429 is a plain error", async () => {
  const once = fakeZoho({ tooMany: 1 });
  const s1 = setup(once);
  assert.ok((await s1.run("list_orgs", {})).ok);
  assert.equal(once.reqs.length, 2);

  const twice = fakeZoho({ tooMany: 2 });
  const s2 = setup(twice);
  const r = await s2.run("list_orgs", {});
  assert.deepEqual(r, { ok: false, note: "(That app did not answer. Try again later.)" });
  assert.equal(twice.reqs.length, 2, "no third try");
});

test("D-163: inputs are ids and filters only: wrong shapes are refused before any call", async () => {
  const z = fakeZoho();
  const s = setup(z);
  const bad: [string, unknown][] = [
    ["list_invoices", { max: 500 }],
    ["list_invoices", { status: "draft" }],
    ["list_invoices", { from: "1 Nov 2026" }],
    ["list_invoices", { from: "2026-12-01", to: "2026-11-01" }],
    ["list_invoices", { customer: "Acme" }],
    ["list_contacts", {}],
    ["list_contacts", { type: "both" }],
    ["get_invoice", { invoice: "INV 1; drop" }],
    ["get_invoice", {}],
  ];
  for (const [tool, input] of bad) assert.equal((await s.run(tool, input)).ok, false, `${tool} ${JSON.stringify(input)}`);
  assert.equal(z.reqs.length, 0);
});

test("D-163: csvCell guards formulas and quotes commas, keeps plain numbers", () => {
  assert.equal(csvCell("=1+1"), "'=1+1");
  assert.equal(csvCell("-1200.50"), "-1200.50");
  assert.equal(csvCell("a,b"), `"a,b"`);
  assert.equal(csvCell(`say "hi"`), `"say ""hi"""`);
});
