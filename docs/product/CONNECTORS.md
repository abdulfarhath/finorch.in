# Connectors (D-156, owner 6 Dec 2026)

The apps FINORCH can link to, besides the browser extension (which works on any website). The `/connectors` page shows
this list from `packages/shared/src/connectors.ts`; keep the two in step.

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

## The list (every connector we can add)
Status key: **now** = works today · **A** = copy from Activepieces (MIT) · **API** = official API, we write it · **lic** = needs a licence or partner · **browser** = no API, the extension does it

### Finance and tax (India first)
| Connector | How | Status |
|---|---|---|
| GST portal (returns, GSTR-2B, ledger) | GSP partner API (Masters India, ClearTax, Cygnet, or Tally as GSP); today: browser | lic / browser |
| e-Invoice (IRP: IRN, QR) | IRP API via GSP | lic |
| e-Way Bill | NIC e-way bill API via GSP (same API user) | lic |
| Income tax e-filing (ITR, 26AS, AIS) | ERI API (your docs: `~/Documents/ERI`, Tier-1 brief) | lic (ERI registration) |
| TRACES (TDS, Form 16, 26AS) | no API | browser |
| MCA21 (company master data, filings) | no public API | browser |
| EPFO / ESIC | no API | browser |
| TallyPrime | XML/JSON over HTTP on the user's PC (`localhost:9000`); the extension can reach it | API (local) |
| Zoho Books (India) | REST v4, `zohoapis.in`, 100 calls/min | A + API |
| QuickBooks, Xero | REST + OAuth | A |
| Busy, Marg | no open API | browser / file export |
| Bank statements (all banks) | Account Aggregator (Sahamati spec v2) via Setu / Finvu, needs FIU licence | lic |
| Bank corporate APIs (ICICI, HDFC, Axis) | bank partner programs | lic |
| Razorpay, Cashfree, PayU | REST (read payments, settlements); no payouts by AI | A + API |
| DigiLocker (PAN, Aadhaar, certificates) | partner API, MeitY onboarding and agreement | lic |
| PAN / GSTIN verification | Protean / API Setu | lic |

### Mail, chat and calendar
| Connector | How | Status |
|---|---|---|
| Gmail | Google OAuth (restricted scope: Google security review) | A |
| Outlook mail + calendar | Microsoft Graph | A |
| Google Calendar | Google OAuth | A |
| WhatsApp Business (Cloud API) | Meta API; personal WhatsApp stays browser | A + browser |
| Slack, Microsoft Teams | OAuth | A |
| Telegram | Bot API | A |

### Files and documents
| Connector | How | Status |
|---|---|---|
| Uploads (PDF, Excel, images) | app sessions | **now** |
| Google Drive, Sheets, Docs | Google OAuth | A |
| OneDrive, SharePoint, Excel 365 | Microsoft Graph | A |
| Dropbox, Box | OAuth | A |
| Local folder on the PC | extension download folder (P5 downloads permission, open owner choice) | API (local) |

### Work tools and CRM
| Connector | How | Status |
|---|---|---|
| Notion, Airtable, Trello, Asana, ClickUp, Jira | OAuth | A |
| Zoho CRM, HubSpot, Salesforce | OAuth | A |
| Postgres, MySQL (read-only) | connection string | A / MCP patterns |

### Any other app
| Connector | How | Status |
|---|---|---|
| Browser extension (any website) | our extension | **now** |
| Custom MCP server (paste a URL) | MCP client in the app | API (we build it) |
| Webhook (in and out) | signed HTTP | API |

## Build order (each a lane in its own worktree, tests required)
| Step | What | Size |
|---|---|---|
| C0 | Menu item **connectors** (`nav.ts` NAV + icon + `terms.ts`), page `/connectors`: a catalog from one data file `packages/shared/src/connectors.ts` (id, name, group, how, status), cards grouped as above, search box, status chip (connected / ready to add / needs a partner / works in the browser). "Browser extension" and "Uploads" show connected (from the shell's extension state). Each other card: [notify me] saves interest (one table row, RLS). Matches TASTE (small, one main button). Tests: catalog schema, page render, nav | small |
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
