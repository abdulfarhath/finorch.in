/**
 * Connectors (owner, 6 Dec 2026, D-156; D-169): the app accounts FINORCH can link to, as in Claude: an account you
 * sign in to, and FINORCH reads its data through the app's own API. Websites are not connectors: FINORCH does them in
 * your tab through the extension. Partner APIs (GST, income tax, Account Aggregator, DigiLocker) wait in
 * docs/product/CONNECTORS.md "Later (partner APIs)". Screen words, plain English (ASD-STE100).
 *
 * state (what the code can do today; the page shows each card's control from the user's link, not from this):
 *   connected  the code for it is built
 *   soon       not built yet: the card says "not set up"
 *   local      an app on your own computer: press "connect", the extension asks for its permission and tests the link
 *              (C3a TallyPrime, D-157)
 */
import { z } from "zod";

/** Group ids stay as they were (mail, files, finance) so the connector lanes merge simply; the names are new (D-169). */
export const CONNECTOR_GROUPS = [
  { id: "mail", name: "Mail, calendar and contacts" },
  { id: "files", name: "Files" },
  { id: "finance", name: "Accounting" },
  { id: "crm", name: "CRM" },
  { id: "chat", name: "Team chat" },
  { id: "notes", name: "Notes" },
  { id: "any", name: "Custom" },
] as const;

export const zConnectorState = z.enum(["connected", "soon", "local"]);
export type ConnectorState = z.infer<typeof zConnectorState>;
export type ConnectorGroup = (typeof CONNECTOR_GROUPS)[number]["id"];

export const zConnectorId = z.string().regex(/^[a-z0-9-]{2,40}$/);

export const zConnector = z.strictObject({
  id: zConnectorId,
  name: z.string().min(2).max(40),
  group: z.enum(CONNECTOR_GROUPS.map((g) => g.id) as [ConnectorGroup, ...ConnectorGroup[]]),
  /** One short line: what it does for you. */
  how: z.string().min(4).max(90),
  state: zConnectorState,
});
export type Connector = z.infer<typeof zConnector>;

const c = (id: string, name: string, group: ConnectorGroup, state: ConnectorState, how: string): Connector => ({ id, name, group, state, how });

export const CONNECTORS: readonly Connector[] = [
  // Accounting
  c("tally", "TallyPrime", "finance", "local", "Read ledgers and vouchers from Tally on your computer. Read only."),
  c("zoho-books", "Zoho Books", "finance", "connected", "Read invoices, bills and contacts from Zoho Books (India). Read only."),
  c("quickbooks", "QuickBooks", "finance", "soon", "Invoices and reports from QuickBooks."),
  c("xero", "Xero", "finance", "soon", "Invoices and reports from Xero."),
  // Mail, calendar and contacts
  c("gmail", "Gmail", "mail", "connected", "Read mail and prepare replies. You check every send."),
  c("outlook", "Outlook", "mail", "connected", "Mail and calendar through Microsoft 365."),
  c("google-calendar", "Google Calendar", "mail", "connected", "See your meetings and add due dates to your own calendar."),
  c("google-contacts", "Google Contacts", "mail", "connected", "Find people and their mail addresses."),
  c("microsoft-contacts", "Microsoft Contacts", "mail", "connected", "Find people in Outlook and Microsoft 365."),
  // Files
  c("google-drive", "Google Drive", "files", "connected", "Read and save files, Sheets and Docs."),
  c("onedrive", "OneDrive and SharePoint", "files", "connected", "Read and save files and Excel 365."),
  c("dropbox", "Dropbox", "files", "soon", "Read and save files."),
  // CRM
  c("zoho-crm", "Zoho CRM", "crm", "connected", "Read clients, contacts, deals and leads (India). Read only."),
  c("hubspot", "HubSpot", "crm", "soon", "Read and update contacts and deals."),
  c("salesforce", "Salesforce", "crm", "soon", "Read and update accounts and cases."),
  // Team chat
  c("slack", "Slack", "chat", "soon", "Post updates to a channel."),
  c("teams", "Microsoft Teams", "chat", "connected", "Post updates to a chat or channel."),
  // Notes
  c("notion", "Notion", "notes", "soon", "Read and add pages and tasks."),
  // Custom
  c("mcp", "Custom MCP server", "any", "connected", "Paste the link of any MCP server to add its tools."),
];

/** Words of the /connectors page and the menu row. */
export const CONNECTOR_TERMS = {
  nav: "connectors",
  title: "connectors",
  lead: "Link the apps you use with your own account. FINORCH reads their data through each app's own link, and never sees your values. Websites need no connector: FINORCH works on them in your tab.",
  search: "search connectors",
  noMatch: "No connector matches.",
  /** D-169: the only state word on a card: the app is not set up on this server yet (no client id), or not built. */
  notSetUp: "not set up",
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
  /** D-169: the Custom MCP card when servers are added, and its button. */
  mcpCount: (n: number) => (n === 1 ? "1 server" : `${n} servers`),
  mcpManage: "manage",
  mcpManageLabel: "manage your MCP servers",
  saveFailed: "That did not save. Try again.",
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
