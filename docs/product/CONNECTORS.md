# Connectors (D-156, owner 6 Dec 2026; D-169 app accounts only)

A connector is an **app account** you sign in to, as in Claude: FINORCH reads the app's data through the app's own API.
Websites are not connectors: FINORCH does them in your tab through the browser extension. The `/connectors` page shows
the list from `packages/shared/src/connectors.ts`; keep the two in step.

Rule for every connector: **R2/R3 stay true.** Data a connector reads goes into the session vault; the AI sees value
names only (`session.gstin`), never the values. Send, submit and pay stay the user's or a "Click Submit?" Yes (R4, D-cc2).

## Where connectors can come from (research)
| Source | Licence | What we take | Verdict |
|---|---|---|---|
| **Activepieces "pieces"** | MIT (engine + every piece); 200–280+ pieces, TypeScript, each also an MCP server | Auth setup + actions per app (Gmail, Sheets, Drive, Slack, Notion, Zoho, WhatsApp…) | **Main source to copy** (header note + `THIRD_PARTY_NOTICES.md`, rule W8) |
| **MCP reference servers** (modelcontextprotocol/servers) | MIT (new code Apache-2.0) | Filesystem, Postgres, fetch patterns | Copy patterns |
| **MCP Registry / any remote MCP server** | each server its own | Let a user paste any MCP server URL (as Claude does) | Build one "custom MCP" connector: hundreds of apps at once |
| Composio | SDK MIT, platform closed | Ideas only (hosted OAuth is theirs) | Ideas |
| Nango | Elastic License 2.0 (source-available, not OSI) | Ideas for OAuth token refresh | Ideas only |
| n8n | Fair-code (Sustainable Use) | Ideas only | Ideas only |
| Airbyte | ELv2 platform; connectors mixed | Ideas for sync | Ideas only |
| Official APIs (India) | Government / vendor terms | GST via GSP, IRP e-invoice, e-way bill, IT ERI, Account Aggregator, DigiLocker, Tally, Zoho Books | Build ourselves; some need a licence or partner |

## The list (D-169: app accounts only)
Status key: **A** = copy from Activepieces (MIT) · **API** = official API, we write it · **now** = built.
A card on the page shows ONE control: [connect] (the provider's client id and secret are set), "connected as X" +
[disconnect], TallyPrime's local [connect], or a muted "not set up".

| Group | Connector (id) | How | Status |
|---|---|---|---|
| Mail, calendar and contacts | Gmail (`gmail`) | Google OAuth (restricted scope: Google security review) | **built** (D-161) |
| | Outlook mail + calendar (`outlook`) | Microsoft Graph | **now** (D-162) |
| | Google Calendar (`google-calendar`) | Google OAuth | **built** (D-161) |
| | Google Contacts (`google-contacts`) | Google People API, OAuth | **built** (D-161) |
| | Microsoft Contacts (`microsoft-contacts`) | Microsoft Graph contacts / people | **now** (D-162) |
| Files | Google Drive, Sheets, Docs (`google-drive`) | Google OAuth | **built** (D-161) |
| | OneDrive, SharePoint, Excel 365 (`onedrive`) | Microsoft Graph | **now** (D-162) |
| | Dropbox (`dropbox`) | OAuth | A |
| Accounting | TallyPrime (`tally`) | XML/JSON over HTTP on the user's PC (`localhost:9000`) through the extension (C3a, D-157) | **now** (local) |
| | Zoho Books India (`zoho-books`) | REST v3, `zohoapis.in`, 100 calls/min; read only: orgs, invoices, bills, contacts (D-163, D-172) | **built** (C1 OAuth) |
| | QuickBooks (`quickbooks`), Xero (`xero`) | REST + OAuth | A |
| CRM | Zoho CRM India (`zoho-crm`) | REST v8, `zohoapis.in`; read only: accounts (with GSTIN / PAN), contacts, deals, leads (D-172) | **built** (C1 OAuth) |
| | HubSpot (`hubspot`), Salesforce (`salesforce`) | OAuth | A |
| Team chat | Slack (`slack`) | OAuth | A |
| | Microsoft Teams (`teams`) | Microsoft Graph (work or school accounts) | **now** (D-162) |
| Notes | Notion (`notion`) | OAuth | A |
| Custom | Custom MCP server (`mcp`) | Paste a link; our MCP client (C4, D-conn4) | **now** |

Not connectors (D-169): websites and portals with no API (TRACES, MCA21, EPFO and ESIC, Busy and Marg, the GST portal
screens) are done by the extension in your tab. File uploads are part of the chat. Payment apps, bank APIs, Telegram,
Box, Airtable, Trello, Asana, ClickUp, Jira, Postgres / MySQL, webhooks, WhatsApp Business and a local folder are off
the list until the owner asks for them.

## Later (partner APIs)
Not on the page. Each needs a licence or a partner agreement first (step C5).

| API | How | Needs |
|---|---|---|
| GST (returns, GSTR-2B, ledger) | GSP partner API (Masters India, ClearTax, Cygnet, or Tally as GSP) | GSP partner |
| e-Invoice (IRP: IRN, QR) | IRP API via GSP | GSP partner |
| e-Way Bill | NIC e-way bill API via GSP (same API user) | GSP partner |
| Income tax e-filing (ITR, 26AS, AIS) | ERI API (owner's docs: `~/Documents/ERI`, Tier-1 brief) | ERI registration |
| Bank statements (all banks) | Account Aggregator (Sahamati spec v2) via Setu / Finvu | FIU licence |
| Bank corporate APIs (ICICI, HDFC, Axis) | bank partner programs | each bank's approval |
| DigiLocker (PAN, Aadhaar, certificates) | partner API, MeitY onboarding | partner agreement |
| PAN / GSTIN check | Protean / API Setu | API Setu partner |

## Build order (each a lane in its own worktree, tests required)
| Step | What | Size |
|---|---|---|
| C0 | Menu item **connectors** (`nav.ts` NAV + icon + `terms.ts`), page `/connectors`: a catalog from one data file `packages/shared/src/connectors.ts` (id, name, group, how, status), cards grouped as above, search box. (D-169 removed the status chips, the website cards and [notify me]; the `connector_interest` table stays unused.) Tests: catalog schema, page render, nav | small |
| C1 | Connection core: `connections` table (user_id, connector, encrypted token in the vault, scopes, status; RLS), OAuth start/callback routes, token refresh, disconnect. Brain gets connector actions as tools that return value NAMES only (R2/R3) | medium |
| C2 | First 3 from Activepieces (MIT): Google Drive/Sheets, Gmail (read + draft only; send = gate), Microsoft 365 (Outlook, OneDrive, Excel) | medium |
| C3 | Local: TallyPrime via the extension (`localhost:9000`, host permission), Zoho Books India | medium |
| C4 | Custom MCP server connector (paste URL, OAuth if asked) | medium |
| C5 | Licensed India APIs, each after the partner or licence exists: GSP (GST, e-invoice, e-way bill), ERI, Account Aggregator, DigiLocker | per partner |

Records: decision row in `docs/log/DECISIONS_LOG.md` (connectors move from v2 into the plan; Activepieces MIT as source; R2/R3 for connector data); `THIRD_PARTY_NOTICES.md` rows when code is copied; `loop/fix_plan.json` items C0–C5.

## Needs you (outside code)
| Item | Why |
|---|---|
| Google Cloud OAuth app + security review (Gmail is a restricted scope) | C2 |
| Microsoft Entra app registration | C2 |
| Choose a GSP partner; ERI registration (in progress per `~/Documents/ERI`) | C5 |
| FIU licence path (Setu/Finvu) for bank data; DigiLocker partner agreement | C5 |

## Sources (researched 6 Dec 2026)

- Activepieces (MIT; 200–280+ pieces, each also an MCP server): https://github.com/activepieces/activepieces
- MCP reference servers: https://github.com/modelcontextprotocol/servers
- Claude connectors directory (the model for this page): https://claude.com/connectors
- Open-source integration platforms compared (licences: Nango ELv2, n8n fair-code, Composio SDK MIT): https://nango.dev/blog/best-open-source-api-integration-platforms-for-ai-agents
- TallyPrime XML/JSON over HTTP (port 9000): https://help.tallysolutions.com/xml-integration/
- Zoho Books API v4 (India data centre `zohoapis.in`): https://www.zoho.com/books/api/v4/introduction/
- e-Invoice IRP flow: https://dev.to/buildbyravirai/gst-e-invoicing-in-india-2026-how-irn-the-irp-api-and-qr-codes-actually-work-a-developers-5gcg
- Account Aggregator (Setu FIU, Sahamati API spec v2): https://docs.setu.co/data/account-aggregator/overview
- DigiLocker partner APIs (API Setu): https://apisetu.gov.in/digilocker
- Income tax ERI: the owner's documents in `~/Documents/ERI`
