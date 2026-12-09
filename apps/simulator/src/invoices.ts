// Feature #7 test bed (D-ext1): a synthetic "invoices" list page with a paged table, for the extract bench rows.
//   /invoices?page=N   25 invoices, 10 per page, a "Next page" button (disabled on the last page)
// Variants (set by the test, not by the page): `layout: "v2"` renames "Amount" to "Invoice amount" and moves it to the
// first column (a site redesign: the saved map must be repaired from labels); `bad: true` puts a bad number and an
// impossible date in two cells (type validation). Synthetic only: never a real portal, never real data.
import { esc, layout } from "./pages.ts";

export interface InvoiceOptions {
  /**
   * v2: "Amount" renamed "Invoice amount" and moved first (needs an AI repair). v3: the Invoices table is gone; a
   * "Credit notes" table with the SAME headers is shown (code must not read it as the invoices). v4: the columns are
   * moved, no header renamed (code alone can fit it).
   */
  layout?: "v1" | "v2" | "v3" | "v4";
  bad?: boolean;
  /** A second table, "Credit notes" (other headers, 3 rows on every page), under the invoices: two sources on one page. */
  twoTables?: boolean;
  /** Rows on the page (default 25). */
  total?: number;
}

export const INVOICE_PAGE_SIZE = 10;

export interface Invoice { no: string; date: string; customer: string; amount: string; status: string }

const pad = (n: number, w: number) => String(n).padStart(w, "0");
/** Indian grouping (1,23,456.00): the reader must keep it as text and the validator must parse it. */
const inr = (n: number) => {
  const [i, f] = n.toFixed(2).split(".") as [string, string];
  const last3 = i.slice(-3);
  const rest = i.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest ? `${rest},` : ""}${last3}.${f}`;
};

/** The invoices, all pages (deterministic). */
export function invoices(o: InvoiceOptions = {}): Invoice[] {
  const out: Invoice[] = [];
  for (let i = 1; i <= (o.total ?? 25); i++) {
    out.push({
      no: `INV-${pad(i, 4)}`,
      date: `${pad(((i * 3) % 28) + 1, 2)}/${pad(((i - 1) % 12) + 1, 2)}/2026`,
      customer: `Demo Traders ${i}`,
      amount: inr(1000 + i * 1234.5),
      status: i % 4 === 0 ? "Unpaid" : "Paid",
    });
  }
  if (o.bad && out.length >= 7) {
    out[3] = { ...out[3]!, amount: "12,3a4.00" };
    out[6] = { ...out[6]!, date: "31/02/2026" };
  }
  return out;
}

/** One page of the invoice list. `page` is 1-based; out of range = the last page. */
export function invoicesPage(url: URL, o: InvoiceOptions = {}): { html: string; status: number } {
  if (url.pathname !== "/invoices") return { html: layout("Not found", "<p>This page does not exist.</p>"), status: 404 };
  const all = invoices(o);
  const pages = Math.max(1, Math.ceil(all.length / INVOICE_PAGE_SIZE));
  const want = Number(url.searchParams.get("page") ?? "1");
  const n = Number.isInteger(want) && want >= 1 ? Math.min(want, pages) : 1;
  const rows = all.slice((n - 1) * INVOICE_PAGE_SIZE, n * INVOICE_PAGE_SIZE);
  const lay = o.layout ?? "v1";
  const head = lay === "v2" ? ["Invoice amount", "Invoice No", "Date", "Customer", "Status"]
    : lay === "v4" ? ["Status", "Invoice No", "Customer", "Date", "Amount"] : ["Invoice No", "Date", "Customer", "Amount", "Status"];
  const cells = (r: Invoice) => (lay === "v2" ? [r.amount, r.no, r.date, r.customer, r.status]
    : lay === "v4" ? [r.status, r.no, r.customer, r.date, r.amount] : [r.no, r.date, r.customer, r.amount, r.status]);
  const title = lay === "v3" ? "Credit notes" : "Invoices";
  const table =
    `<table><caption>${title}</caption><thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>` +
    `<tbody>${rows.map((r) => `<tr>${cells(r).map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const prev = n > 1 ? `<button type="submit" name="page" value="${n - 1}">Previous page</button>` : `<button type="button" disabled>Previous page</button>`;
  const next = n < pages ? `<button type="submit" name="page" value="${n + 1}">Next page</button>` : `<button type="button" disabled>Next page</button>`;
  const nav = `<form method="get" action="/invoices" aria-label="Pages">${prev} <span>Page ${n} of ${pages}</span> ${next}</form>`;
  const notes = o.twoTables
    ? `<table><caption>Credit notes</caption><thead><tr>${["Note No", "Issued", "Reason", "Credit"].map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>` +
      `<tbody>${[1, 2, 3].map((i) => `<tr>${[`CN-${pad(i, 3)}`, `0${i}/02/2026`, `Return ${i}`, inr(200 * i)].map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`
    : "";
  return { html: layout("Invoices", `<h1>${title}</h1>${table}${notes}${nav}`), status: 200 };
}
