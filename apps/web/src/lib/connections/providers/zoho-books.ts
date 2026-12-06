/**
 * C3b (D-163): Zoho Books, India data centre (accounts.zoho.in, www.zohoapis.in/books/v3). READ ONLY: every tool is
 * kind "read" and sends GET only; nothing is ever created, changed or deleted in Zoho. Own fetch calls to the official
 * API (W8: no third-party code).
 *
 * R2/R3: a tool input holds ids and filters only (an organization value name, a status, dates, a page). Lists go to
 * the work session as CSV files (`ctx.putFile`), one invoice as session values (`ctx.putValue`). The brain and the
 * chat get the names, counts and plain labels only.
 *
 * Organizations: `zoho-books.list_orgs` saves each organization id as `session.zoho_org_<letter>` (a, b, c...; its
 * name as `session.zoho_org_<letter>_name`, for the user). The other tools take `org: "session.zoho_org_<letter>"`;
 * with only one organization they need no `org`. Letters, not digits: code's secret check reads a name with a digit
 * as a token and refuses it.
 *
 * Limits: Zoho allows 100 requests a minute per organization. A 429 gets one more try after a short wait (Retry-After,
 * at most 10 s); a second 429 is a plain error ("That app did not answer").
 */
import { type ConnectorTool, type ToolCtx } from "@orchesh/shared";
import { z } from "zod";
import { registerProvider, registerTools } from "../registry";

export const ZOHO_ACCOUNTS = "https://accounts.zoho.in";
export const ZOHO_API = "https://www.zohoapis.in/books/v3";
const PROVIDER = "zoho-books";
const APP = "Zoho Books";
const RETRY_MAX_MS = 10_000;
const ORG_ID_RE = /^\d{1,25}$/;
const INVOICE_ID_RE = /^\d{10,25}$/;

registerProvider({
  id: PROVIDER,
  name: APP,
  authorizeUrl: `${ZOHO_ACCOUNTS}/oauth/v2/auth`,
  tokenUrl: `${ZOHO_ACCOUNTS}/oauth/v2/token`,
  // shortcut: the core's revoke sends the token in the form body; Zoho's docs show it as a query parameter, so a
  // disconnect may leave the Zoho grant alive (the link is still deleted here) — upgrade: optional provider field
  // `revokeIn: "query"` in OAuthProvider + oauth.ts revokeToken (SHORTCUTS 274)
  revokeUrl: `${ZOHO_ACCOUNTS}/oauth/v2/token/revoke`,
  scopes: ["ZohoBooks.invoices.READ", "ZohoBooks.bills.READ", "ZohoBooks.contacts.READ", "ZohoBooks.settings.READ"],
  scopeSeparator: ",",
  clientIdEnv: "ZOHO_CLIENT_ID",
  clientSecretEnv: "ZOHO_CLIENT_SECRET",
  // A server-based Zoho client has a secret; state + the httpOnly cookie guard the callback.
  pkce: false,
  // offline: Zoho gives a refresh token; consent: it gives one on every connect, not only the first.
  extraAuthorizeParams: { access_type: "offline", prompt: "consent" },
  apiHosts: [new URL(ZOHO_API).host],
  // Zoho's token answer names no account; the card says "connected".
  accountLabel: () => null,
  // shortcut: Zoho answers a dead refresh token with HTTP 200 + {error}; tokens.ts reads that as "the app did not
  // answer" (link stays connected) instead of "connect again" — upgrade: optional `deadGrant(json)` in OAuthProvider,
  // checked in oauth.ts tokenRequest (SHORTCUTS 275)
});

// ── API calls ───────────────────────────────────────────────────────────────

/** Wait before the one retry after a 429 (tests set it to 0). */
export const zohoTiming = { waitMs: (retryAfter: string | null) => Math.min(RETRY_MAX_MS, Math.max(0, Number(retryAfter) || 2) * 1000) };
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** GET <api>/<path>?<params>: one retry on 429, then a plain error. The answer must be Zoho's `code: 0`. */
export async function zohoGet(ctx: ToolCtx, path: string, params: Record<string, string | number | undefined>): Promise<Record<string, unknown>> {
  const url = new URL(`${ZOHO_API}${path}`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  const go = () => ctx.authFetch(url.toString(), { method: "GET", headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  let r = await go();
  if (r.status === 429) {
    await sleep(zohoTiming.waitMs(r.headers.get("retry-after")));
    r = await go();
    if (r.status === 429) throw new Error("zoho books: too many requests");
  }
  const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  // The error text names the status only: never an answer field (it can hold a value).
  if (!r.ok || !j || j.code !== 0) throw new Error(`zoho books api ${r.status}`);
  return j;
}

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : "");
const rowsOf = (j: Record<string, unknown>, key: string): Record<string, unknown>[] =>
  Array.isArray(j[key]) ? (j[key] as unknown[]).filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : [];
const morePages = (j: Record<string, unknown>) => (j.page_context as { has_more_page?: unknown } | undefined)?.has_more_page === true;

const NUMBER = /^-?\d+(\.\d+)?$/;
/** One CSV cell (RFC 4180); a text cell that starts with = + - @ gets a leading ' (no formula in a spreadsheet). */
export function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) && !NUMBER.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) || safe !== safe.trim() ? `"${safe.replaceAll('"', '""')}"` : safe;
}
/** UTF-8 BOM (Excel reads Indian names right), header row, CRLF line ends. */
export function toCsv(columns: readonly string[], rows: readonly Record<string, unknown>[]): string {
  return `﻿${[columns, ...rows.map((r) => columns.map((c) => str(r[c])))].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
const today = () => new Date().toISOString().slice(0, 10);

// ── organizations ───────────────────────────────────────────────────────────

const ORG_LETTERS = "abcdefghijklmnopqrstuvwxyz";
const zOrgRef = z.string().regex(/^session\.zoho_org_[a-z]$/);

/** The organization to use: the value `org` names, or the only one. `many`: the user has more than one (ask). */
async function orgOf(ctx: ToolCtx, org: string | undefined): Promise<{ id: string } | { none: true } | { many: number }> {
  if (org) {
    const id = (await ctx.valueOf?.(org))?.trim() ?? "";
    if (!ORG_ID_RE.test(id)) throw new Error("zoho books: that value is not an organization id");
    return { id };
  }
  const orgs = rowsOf(await zohoGet(ctx, "/organizations", {}), "organizations").filter((o) => ORG_ID_RE.test(str(o.organization_id)));
  if (orgs.length === 0) return { none: true };
  if (orgs.length > 1) return { many: orgs.length };
  return { id: str(orgs[0]!.organization_id) };
}
const orgAnswer = (o: { none: true } | { many: number }) => ({
  stored: [],
  summary: "none" in o
    ? "There is no organization in this Zoho Books account."
    : `There are ${o.many} organizations in Zoho Books. Run zoho-books.list_orgs, ask the user which one, then give org: "session.zoho_org_<letter>".`,
});

const listOrgs: ConnectorTool<Record<string, never>> = {
  name: `${PROVIDER}.list_orgs`,
  description: "Read the organizations in Zoho Books. Saves each id as session.zoho_org_a, session.zoho_org_b... (its name as session.zoho_org_<letter>_name). Input: {}.",
  kind: "read",
  input: z.strictObject({}),
  async run(ctx) {
    const orgs = rowsOf(await zohoGet(ctx, "/organizations", {}), "organizations").filter((o) => ORG_ID_RE.test(str(o.organization_id))).slice(0, ORG_LETTERS.length);
    if (!orgs.length) return { stored: [], summary: "There is no organization in this Zoho Books account." };
    let main = "";
    for (const [i, o] of orgs.entries()) {
      const l = ORG_LETTERS[i]!;
      await ctx.putValue(`session.zoho_org_${l}`, `Zoho Books organization ${l.toUpperCase()}: id`, str(o.organization_id));
      await ctx.putValue(`session.zoho_org_${l}_name`, `Zoho Books organization ${l.toUpperCase()}: name`, str(o.name));
      if (o.is_default_org === true) main = `session.zoho_org_${l}`;
    }
    const k = orgs.length;
    // The saved names reach the brain from code's own list (`stored`); the summary only counts.
    return {
      stored: [],
      summary: `${k} ${k === 1 ? "organization" : "organizations"} saved.${main && k > 1 ? ` The main one in Zoho is ${main}.` : ""}`,
    };
  },
};

// ── lists as CSV files ──────────────────────────────────────────────────────

const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const zMax = z.number().int().min(1).max(200).optional();
const zPage = z.number().int().min(1).max(500).optional();

async function saveList(ctx: ToolCtx, o: {
  path: string; key: string; params: Record<string, string | number | undefined>; columns: readonly string[];
  file: string; fileName: string; what: string; keep?: (r: Record<string, unknown>) => boolean;
}): Promise<{ stored: []; summary: string }> {
  const j = await zohoGet(ctx, o.path, o.params);
  const rows = rowsOf(j, o.key).filter(o.keep ?? (() => true));
  const more = morePages(j) ? ` More are in Zoho Books: ask for page ${Number(o.params.page ?? 1) + 1}.` : "";
  if (!rows.length) return { stored: [], summary: `No ${o.what}s found.${more}` };
  await ctx.putFile(o.file, o.fileName, "text/csv", new TextEncoder().encode(toCsv(o.columns, rows)));
  return { stored: [], summary: `${rows.length} ${o.what}${rows.length === 1 ? "" : "s"} saved as file.${o.file} (CSV, ${o.columns.length} columns).${more}` };
}

export const INVOICE_COLUMNS = ["invoice_number", "date", "due_date", "customer_name", "status", "currency_code", "total", "balance", "reference_number"] as const;
export const BILL_COLUMNS = ["bill_number", "date", "due_date", "vendor_name", "status", "currency_code", "total", "balance", "reference_number"] as const;
// No contact_type column: the file holds one type (and its word in a cell would make code hide the summary).
export const CONTACT_COLUMNS = ["contact_name", "company_name", "status", "email", "phone", "currency_code", "outstanding_receivable_amount", "outstanding_payable_amount"] as const;

type ListIn = { org?: string; status?: string; from?: string; to?: string; max?: number; page?: number };
const listShape = <S extends readonly [string, ...string[]]>(statuses: S) => z.strictObject({
  org: zOrgRef.optional(), status: z.enum(statuses).optional(), from: zDate.optional(), to: zDate.optional(), max: zMax, page: zPage,
}).refine((x) => !x.from || !x.to || x.from <= x.to, "from is after to");

const listInvoices: ConnectorTool<ListIn> = {
  name: `${PROVIDER}.list_invoices`,
  description: "Read sales invoices from Zoho Books into a CSV file (file.zoho_invoices). Input: {org?, status? (sent, overdue, paid, unpaid, partially_paid, void), from?, to? (YYYY-MM-DD), max? (1-200), page?}.",
  kind: "read",
  input: listShape(["sent", "overdue", "paid", "unpaid", "partially_paid", "void"]),
  async run(ctx, i) {
    const org = await orgOf(ctx, i.org);
    if (!("id" in org)) return orgAnswer(org);
    return saveList(ctx, {
      path: "/invoices", key: "invoices", columns: INVOICE_COLUMNS, file: "zoho_invoices", fileName: `zoho-invoices-${today()}.csv`, what: "invoice",
      params: { organization_id: org.id, status: i.status, date_start: i.from, date_end: i.to, per_page: i.max ?? 200, page: i.page ?? 1 },
    });
  },
};

const listBills: ConnectorTool<ListIn> = {
  name: `${PROVIDER}.list_bills`,
  description: "Read purchase bills from Zoho Books into a CSV file (file.zoho_bills). Input: {org?, status? (open, overdue, paid, partially_paid, void), from?, to? (YYYY-MM-DD), max? (1-200), page?}.",
  kind: "read",
  input: listShape(["open", "overdue", "paid", "partially_paid", "void"]),
  async run(ctx, i) {
    const org = await orgOf(ctx, i.org);
    if (!("id" in org)) return orgAnswer(org);
    return saveList(ctx, {
      path: "/bills", key: "bills", columns: BILL_COLUMNS, file: "zoho_bills", fileName: `zoho-bills-${today()}.csv`, what: "bill",
      params: { organization_id: org.id, status: i.status, date_start: i.from, date_end: i.to, per_page: i.max ?? 200, page: i.page ?? 1 },
    });
  },
};

type ContactsIn = { type: "customer" | "vendor"; org?: string; max?: number; page?: number };
const listContacts: ConnectorTool<ContactsIn> = {
  name: `${PROVIDER}.list_contacts`,
  description: "Read customers or vendors from Zoho Books into a CSV file (file.zoho_customers or file.zoho_vendors). Input: {type: customer|vendor, org?, max? (1-200), page?}.",
  kind: "read",
  input: z.strictObject({ type: z.enum(["customer", "vendor"]), org: zOrgRef.optional(), max: zMax, page: zPage }),
  async run(ctx, i) {
    const org = await orgOf(ctx, i.org);
    if (!("id" in org)) return orgAnswer(org);
    return saveList(ctx, {
      path: "/contacts", key: "contacts", columns: CONTACT_COLUMNS, file: `zoho_${i.type}s`, fileName: `zoho-${i.type}s-${today()}.csv`, what: i.type,
      params: { organization_id: org.id, contact_type: i.type, per_page: i.max ?? 200, page: i.page ?? 1 },
      // Checked again here: only the asked type goes in the file.
      keep: (r) => r.contact_type === undefined || r.contact_type === i.type,
    });
  },
};

// ── one invoice as values ───────────────────────────────────────────────────

/** The invoice fields saved as values: [field, name, label]. */
export const INVOICE_VALUES = [
  ["invoice_number", "zoho_invoice_number", "Zoho invoice: number"],
  ["date", "zoho_invoice_date", "Zoho invoice: date"],
  ["due_date", "zoho_invoice_due_date", "Zoho invoice: due date"],
  ["customer_name", "zoho_invoice_customer", "Zoho invoice: customer"],
  ["gst_no", "zoho_invoice_customer_gstin", "Zoho invoice: customer GSTIN"],
  ["place_of_supply", "zoho_invoice_place_of_supply", "Zoho invoice: place of supply"],
  ["status", "zoho_invoice_status", "Zoho invoice: status"],
  ["currency_code", "zoho_invoice_currency", "Zoho invoice: currency"],
  ["sub_total", "zoho_invoice_sub_total", "Zoho invoice: amount before tax"],
  ["tax_total", "zoho_invoice_tax_total", "Zoho invoice: tax"],
  ["total", "zoho_invoice_total", "Zoho invoice: total"],
  ["balance", "zoho_invoice_balance", "Zoho invoice: balance due"],
] as const;
export const LINE_COLUMNS = ["name", "description", "hsn_or_sac", "quantity", "unit", "rate", "tax_percentage", "item_total"] as const;
const zInvoiceRef = z.union([z.string().regex(/^session\.[a-z][a-z0-9_]{0,59}$/), z.string().regex(/^[A-Za-z0-9][A-Za-z0-9/_.-]{0,49}$/)]);

const getInvoice: ConnectorTool<{ invoice: string; org?: string }> = {
  name: `${PROVIDER}.get_invoice`,
  description: "Read one sales invoice from Zoho Books. Saves its fields as session.zoho_invoice_* values and its lines as file.zoho_invoice_lines. Input: {invoice: the invoice number or a value name that holds it, org?}.",
  kind: "read",
  input: z.strictObject({ invoice: zInvoiceRef, org: zOrgRef.optional() }),
  async run(ctx, i) {
    const org = await orgOf(ctx, i.org);
    if (!("id" in org)) return orgAnswer(org);
    const ref = i.invoice.startsWith("session.") ? (await ctx.valueOf?.(i.invoice))?.trim() ?? "" : i.invoice;
    if (!ref || ref.length > 50) return { stored: [], summary: "There is no invoice number in that value." };
    let id = INVOICE_ID_RE.test(ref) ? ref : "";
    if (!id) {
      const found = rowsOf(await zohoGet(ctx, "/invoices", { organization_id: org.id, invoice_number: ref, per_page: 10 }), "invoices")
        .filter((r) => str(r.invoice_number) === ref && /^\d{1,25}$/.test(str(r.invoice_id)));
      if (found.length !== 1) return { stored: [], summary: found.length ? "More than one invoice has that number." : "No invoice has that number." };
      id = str(found[0]!.invoice_id);
    }
    const inv = (await zohoGet(ctx, `/invoices/${id}`, { organization_id: org.id })).invoice as Record<string, unknown> | undefined;
    if (!inv || typeof inv !== "object") throw new Error("zoho books: no invoice in the answer");
    let n = 0;
    for (const [field, name, label] of INVOICE_VALUES) {
      const v = str(inv[field]).trim();
      if (!v) continue;
      await ctx.putValue(`session.${name}`, label, v);
      n++;
    }
    const lines = rowsOf(inv, "line_items");
    if (lines.length) await ctx.putFile("zoho_invoice_lines", `zoho-invoice-lines-${today()}.csv`, "text/csv", new TextEncoder().encode(toCsv(LINE_COLUMNS, lines)));
    return {
      stored: [],
      summary: `Read 1 invoice: ${n} values saved as session.zoho_invoice_* (number, dates, customer, amounts).${lines.length ? ` ${lines.length} ${lines.length === 1 ? "line" : "lines"} saved as file.zoho_invoice_lines.` : ""}`,
    };
  },
};

registerTools(PROVIDER, [listOrgs, listInvoices, listBills, listContacts, getInvoice] as ConnectorTool[]);
