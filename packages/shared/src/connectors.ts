/**
 * Connectors (owner, 6 Dec 2026, D-156): the apps FINORCH can link to, shown on the /connectors page. Today the
 * extension (any website) and file uploads work; the rest is the plan, each with how it will connect and what it
 * waits for. Research and sources: docs/product/CONNECTORS.md. Screen words, plain English (ASD-STE100).
 *
 * state:
 *   connected  works now
 *   soon       we can build it (open API; Activepieces MIT code or our own)
 *   partner    needs a licence or a partner first (GSP, ERI, Account Aggregator, DigiLocker)
 *   browser    no API: FINORCH does it in your browser tab today
 *   local      an app on your own computer: press "connect", the extension asks for its permission and tests the link
 *              (C3a TallyPrime, D-157)
 *   account    built (C1 OAuth): you sign in with your own account. [connect] shows once the owner set the app's client
 *              id and secret (providerReady); until then the card says "not set up yet" and keeps "notify me" (D-162)
 */
import { z } from "zod";

export const CONNECTOR_GROUPS = [
  { id: "finance", name: "Finance and tax" },
  { id: "mail", name: "Mail, chat and calendar" },
  { id: "files", name: "Files and documents" },
  { id: "work", name: "Work tools and CRM" },
  { id: "any", name: "Any other app" },
] as const;

export const zConnectorState = z.enum(["connected", "soon", "partner", "browser", "local", "account"]);
export type ConnectorState = z.infer<typeof zConnectorState>;
export type ConnectorGroup = (typeof CONNECTOR_GROUPS)[number]["id"];

export const zConnectorId = z.string().regex(/^[a-z0-9-]{2,40}$/);

export const zConnector = z.strictObject({
  id: zConnectorId,
  name: z.string().min(2).max(40),
  group: z.enum(CONNECTOR_GROUPS.map((g) => g.id) as [ConnectorGroup, ...ConnectorGroup[]]),
  /** One short line: what it does for you, or how it will connect. */
  how: z.string().min(4).max(90),
  state: zConnectorState,
});
export type Connector = z.infer<typeof zConnector>;

const c = (id: string, name: string, group: ConnectorGroup, state: ConnectorState, how: string): Connector => ({ id, name, group, state, how });

export const CONNECTORS: readonly Connector[] = [
  // Finance and tax (India first)
  c("gst", "GST portal", "finance", "browser", "Returns, GSTR-2B and ledgers in your tab. Direct link needs a GSP partner."),
  c("e-invoice", "e-Invoice (IRP)", "finance", "partner", "Make the IRN and QR for an invoice. Needs a GSP partner."),
  c("e-way-bill", "e-Way Bill", "finance", "partner", "Make and cancel e-way bills. Needs a GSP partner."),
  c("income-tax", "Income tax e-filing", "finance", "partner", "ITR, 26AS and AIS through the ERI link. Needs ERI approval."),
  c("traces", "TRACES", "finance", "browser", "TDS returns, Form 16 and 26AS in your tab."),
  c("mca", "MCA21", "finance", "browser", "Company master data and filings in your tab."),
  c("epfo", "EPFO and ESIC", "finance", "browser", "PF and ESI work in your tab."),
  c("tally", "TallyPrime", "finance", "local", "Read ledgers and vouchers from Tally on your computer. Read only."),
  c("zoho-books", "Zoho Books", "finance", "soon", "Invoices, bills and contacts from Zoho Books (India)."),
  c("quickbooks", "QuickBooks", "finance", "soon", "Invoices and reports from QuickBooks."),
  c("xero", "Xero", "finance", "soon", "Invoices and reports from Xero."),
  c("busy-marg", "Busy and Marg", "finance", "browser", "No open link: FINORCH uses their screens or file exports."),
  c("bank-statements", "Bank statements", "finance", "partner", "Statements from any bank with your consent. Needs an Account Aggregator partner."),
  c("bank-api", "Bank corporate API", "finance", "partner", "ICICI, HDFC and Axis business APIs. Needs each bank's approval."),
  c("razorpay", "Razorpay", "finance", "soon", "Payments and settlements, read only. FINORCH never pays."),
  c("cashfree", "Cashfree", "finance", "soon", "Payments and settlements, read only. FINORCH never pays."),
  c("digilocker", "DigiLocker", "finance", "partner", "PAN, certificates and documents with your consent. Needs a partner agreement."),
  c("pan-gstin-check", "PAN and GSTIN check", "finance", "partner", "Check that a PAN or GSTIN is valid. Needs an API Setu partner."),
  // Mail, chat and calendar
  c("gmail", "Gmail", "mail", "soon", "Read mail and prepare replies. You check every send."),
  c("outlook", "Outlook", "mail", "account", "Read mail and prepare replies (Microsoft 365). You check every send."),
  c("google-calendar", "Google Calendar", "mail", "soon", "See and add due dates and meetings."),
  c("whatsapp-business", "WhatsApp Business", "mail", "soon", "Send updates from a business number. Personal WhatsApp works in your tab."),
  c("slack", "Slack", "mail", "soon", "Post updates to a channel."),
  c("teams", "Microsoft Teams", "mail", "soon", "Post updates to a chat or channel."),
  c("telegram", "Telegram", "mail", "soon", "Send updates through a bot."),
  // Files and documents
  c("uploads", "File uploads", "files", "connected", "Attach PDF, Excel and images in the chat."),
  c("google-drive", "Google Drive", "files", "soon", "Read and save files, Sheets and Docs."),
  c("onedrive", "OneDrive", "files", "account", "Read and save files, and read Excel 365 ranges."),
  c("dropbox", "Dropbox", "files", "soon", "Read and save files."),
  c("box", "Box", "files", "soon", "Read and save files."),
  c("local-folder", "Folder on your computer", "files", "soon", "Save downloads to one folder you pick."),
  // Work tools and CRM
  c("notion", "Notion", "work", "soon", "Read and add pages and tasks."),
  c("airtable", "Airtable", "work", "soon", "Read and add records."),
  c("trello", "Trello", "work", "soon", "Make and move cards."),
  c("asana", "Asana", "work", "soon", "Make and update tasks."),
  c("clickup", "ClickUp", "work", "soon", "Make and update tasks."),
  c("jira", "Jira", "work", "soon", "Make and update issues."),
  c("zoho-crm", "Zoho CRM", "work", "soon", "Read and update clients and deals."),
  c("hubspot", "HubSpot", "work", "soon", "Read and update contacts and deals."),
  c("salesforce", "Salesforce", "work", "soon", "Read and update accounts and cases."),
  c("database", "Postgres and MySQL", "work", "soon", "Read your own database, read only."),
  // Any other app
  c("browser", "Browser extension", "any", "connected", "FINORCH works on any website in your own tab."),
  c("mcp", "Custom MCP server", "any", "soon", "Paste the link of any MCP server to add its tools."),
  c("webhook", "Webhook", "any", "soon", "Start a task from another app, or tell it when a task ends."),
];

/** Words of the /connectors page and the menu row. */
export const CONNECTOR_TERMS = {
  nav: "connectors",
  title: "connectors",
  lead: "FINORCH works on any website through the extension. A connector is a direct link to an app, so a task needs fewer steps in your tab. FINORCH never sees your values in them.",
  search: "search connectors",
  noMatch: "No connector matches. Use the browser extension: it works on any website.",
  state: { connected: "connected", soon: "coming soon", partner: "needs a partner", browser: "works in your tab", local: "on your computer", account: "sign in with your account" } satisfies Record<ConnectorState, string>,
  notify: "notify me",
  notifyLabel: (name: string) => `notify me when ${name} is ready`,
  notified: "we tell you",
  notifiedLabel: (name: string) => `stop the note for ${name}`,
  notifyFailed: "That did not save. Try again.",
  // C1 (D-conn1): a connector you link with your own account.
  connect: "connect",
  connectLabel: (name: string) => `connect ${name}`,
  disconnect: "disconnect",
  disconnectLabel: (name: string) => `disconnect ${name}`,
  connectedAs: (label: string) => `connected as ${label}`,
  connectedNoLabel: "connected",
  expired: "the link ended: connect again",
  connectedNow: (name: string) => `${name} is connected.`,
  connectFailed: "That did not connect. Try again.",
  disconnectFailed: "That did not disconnect. Try again.",
  /** D-162: an "account" connector whose client id and secret are not set on this server yet. */
  notSetUp: "not set up yet",
  /** The approve card of a connector "send" tool (D-cc2): "Send the mail with Gmail?" */
  sendAsk: (what: string, app?: string) => `Send ${what} with ${app ?? "this app"}?`,
  sendYes: "Yes",
  sendNo: "No, do this instead",
  sendDeclined: "OK, I did not send it. Tell me what to do instead.",
  sendClosed: "This question is closed.",
  /** D-rev13: the approve card's lines: what goes (value labels, never a value) and to whom. */
  sendValues: (labels: string) => `It sends: ${labels}.`,
  sendTo: (who: string) => `To: ${who}`,
  sendStale: "This question is more than 30 minutes old. Ask again.",
  sendChanged: "The values changed after the question. Ask again.",
  toolFailed: "That app did not answer. Try again later.",
  notConnected: "That app is not connected. Connect it on the connectors page.",
  // C4 (D-conn4): a custom MCP server.
  mcpTitle: "Custom MCP server",
  mcpUrl: "server link (https)",
  mcpToken: "access token (optional)",
  mcpConnect: "connect",
  mcpTools: "tools",
  mcpAllow: "allow",
  mcpAsk: "ask me before it runs",
  mcpNoTools: "This server has no tools.",
  mcpBadUrl: "Use an https link to an MCP server.",
  mcpFailed: "The server did not answer as an MCP server.",
} as const;

export const connectorById = (id: string): Connector | undefined => CONNECTORS.find((x) => x.id === id);

/** Connectors with a [connect] button (an app on this computer, through the extension). */
export const canConnect = (x: Connector): boolean => x.state === "local";

/**
 * C3a (D-157): words of the TallyPrime [connect] button, its result line, the extension's permission window and the
 * export summary. Error keys = `zTallyError` (ext-protocol.ts) plus the app's own `no_extension`.
 */
export const TALLY_TERMS = {
  connect: "connect",
  connectLabel: "connect TallyPrime on this computer",
  testAgain: "test again",
  testAgainLabel: "test the link to TallyPrime again",
  working: "connecting…",
  wait: "If FINORCH opens a small window, press allow in it.",
  connected: "connected",
  ok: (n: number) => `Connected to TallyPrime. Open companies: ${n}.`,
  error: {
    no_extension: "The FINORCH extension did not answer. Install it or turn it on, then press connect again.",
    no_permission: "FINORCH has no permission to read Tally. Press connect, then press allow.",
    not_reachable: "Tally is not open, or the HTTP server is off in Tally. Open Tally, then go to F1 Help > Settings > Connectivity and set port 9000.",
    timeout: "Tally did not answer in time. Close the open screens in Tally and try again.",
    too_big: "The Tally data is too large. Use a shorter date range.",
    no_company: "Tally is open, but no company is open. Open a company in Tally.",
    bad_reply: "Tally sent an answer that FINORCH cannot read.",
    tally_error: "Tally did not accept the request. Open a company in Tally and try again.",
  },
  /** The extension's permission window (apps/extension/static/tally.html). */
  ask: {
    title: "Read TallyPrime",
    lead: "Let FINORCH read TallyPrime on this computer? FINORCH only reads companies, ledgers and the day book. It never changes your Tally data.",
    allow: "allow",
    allowed: "Allowed. You can close this window.",
    refused: "Not allowed. Close this window, or press allow again.",
  },
  /** What the AI and the chat may learn about an export: the file name, the rows and the columns. Never a value. */
  saved: (name: string, rows: number, columns: readonly string[]) => `Saved ${name}: ${rows} rows. Columns: ${columns.join(", ")}.`,
} as const;

/** Connectors that can take a "notify me" (not working yet). */
export const canNotify = (x: Connector): boolean => x.state === "soon" || x.state === "partner" || x.state === "account";

/** The catalog entry for an id from the browser, when it can take a "notify me"; else undefined (a trust boundary). */
export function notifiable(id: unknown): Connector | undefined {
  if (!zConnectorId.safeParse(id).success) return undefined;
  const x = connectorById(id as string);
  return x && canNotify(x) ? x : undefined;
}
