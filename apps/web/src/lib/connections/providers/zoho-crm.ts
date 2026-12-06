/**
 * D-172: Zoho CRM, India data centre (accounts.zoho.in, www.zohoapis.in/crm/v8). READ ONLY: every tool is kind "read"
 * and sends GET only. The readers are copied from vcfo-suite (zoho/crm.ts, zoho/client.ts, zoho/ids.ts; owner's order
 * 2026-12-07); the tool shapes follow firm-os `adapters/zohoCrm.ts` (accounts, deals, leads) plus contacts.
 *
 * R2/R3: a tool input holds a page and a count only. Each list goes to the work session as one CSV file
 * (`ctx.putFile`); the brain and the chat get the file name, the row count and the column count. Accounts get two
 * more columns, `gstin` and `pan`, picked by code from the Account fields whose API name says GST, PAN or tax.
 *
 * Zoho Books and Zoho CRM share one Zoho API console client (ZOHO_CLIENT_ID / ZOHO_CLIENT_SECRET) but are two links:
 * each has its own consent, scopes and refresh token.
 */
import { type ConnectorTool, type ToolCtx } from "@orchesh/shared";
import { z } from "zod";
import { registerProvider, registerTools } from "../registry";
import { csvBytes, str, today, ZOHO_API, zohoClient, zohoProvider } from "./zoho-common";
import { listAccounts, listModule, taxFields } from "./zoho/crm";
import { appBaseUrl } from "./zoho/dc";
import { pickGstin, pickPan } from "./zoho/ids";

const PROVIDER = "zoho-crm";
const APP = "Zoho CRM";
export const ZOHO_CRM_API = appBaseUrl("crm", { apiDomain: ZOHO_API, dc: "in" });

/** Read scopes only (vcfo ZOHO_READ_SCOPES.crm + the modules of firm-os ZOHO_CRM_SCOPES + contacts). */
export const ZOHO_CRM_SCOPES = [
  "ZohoCRM.modules.accounts.READ",
  "ZohoCRM.modules.contacts.READ",
  "ZohoCRM.modules.deals.READ",
  "ZohoCRM.modules.leads.READ",
  "ZohoCRM.settings.fields.READ",
] as const;

registerProvider(zohoProvider(PROVIDER, APP, ZOHO_CRM_SCOPES));

type ListIn = { max?: number; page?: number };
const zList = z.strictObject({ max: z.number().int().min(1).max(200).optional(), page: z.number().int().min(1).max(10).optional() });

/** [CSV column, CRM API field]. */
type Cols = readonly (readonly [string, string])[];
export const ACCOUNT_COLUMNS = [["account_name", "Account_Name"], ["industry", "Industry"], ["phone", "Phone"], ["website", "Website"], ["billing_city", "Billing_City"], ["billing_state", "Billing_State"]] as const satisfies Cols;
export const CONTACT_COLUMNS = [["first_name", "First_Name"], ["last_name", "Last_Name"], ["account_name", "Account_Name"], ["email", "Email"], ["phone", "Phone"], ["title", "Title"]] as const satisfies Cols;
export const DEAL_COLUMNS = [["deal_name", "Deal_Name"], ["stage", "Stage"], ["amount", "Amount"], ["closing_date", "Closing_Date"], ["account_name", "Account_Name"], ["contact_name", "Contact_Name"]] as const satisfies Cols;
export const LEAD_COLUMNS = [["first_name", "First_Name"], ["last_name", "Last_Name"], ["company", "Company"], ["email", "Email"], ["phone", "Phone"], ["lead_status", "Lead_Status"], ["created", "Created_Time"]] as const satisfies Cols;

async function save(ctx: ToolCtx, o: { what: string; file: string; page: number; rows: Record<string, unknown>[]; more: boolean; columns: readonly string[] }) {
  const more = o.more ? ` More are in Zoho CRM: ask for page ${o.page + 1}.` : "";
  if (!o.rows.length) return { stored: [] as [], summary: `No ${o.what}s found.${more}` };
  await ctx.putFile(o.file, `${o.file.replaceAll("_", "-")}-${today()}.csv`, "text/csv", csvBytes(o.columns, o.rows));
  const n = o.rows.length;
  return { stored: [] as [], summary: `${n} ${o.what}${n === 1 ? "" : "s"} saved as file.${o.file} (CSV, ${o.columns.length} columns).${more}` };
}

const pick = (cols: Cols, r: Record<string, unknown>) => Object.fromEntries(cols.map(([col, api]) => [col, str(r[api])]));

function moduleTool(action: string, module: string, what: string, cols: Cols, description: string): ConnectorTool<ListIn> {
  return {
    name: `${PROVIDER}.${action}`,
    description,
    kind: "read",
    input: zList,
    async run(ctx, i) {
      const page = i.page ?? 1;
      const { rows, more } = await listModule(zohoClient(ctx, ZOHO_CRM_API), module, cols.map(([, api]) => api), page, i.max ?? 200);
      return save(ctx, { what, file: `zoho_crm_${what}s`, page, more, rows: rows.map((r) => pick(cols, r)), columns: cols.map(([c]) => c) });
    },
  };
}

const listAccountsTool: ConnectorTool<ListIn> = {
  name: `${PROVIDER}.list_accounts`,
  description: "Read client accounts (companies) from Zoho CRM into a CSV file (file.zoho_crm_accounts), with GSTIN and PAN when the CRM keeps them. Input: {max? (1-200), page? (1-10)}.",
  kind: "read",
  input: zList,
  async run(ctx, i) {
    const client = zohoClient(ctx, ZOHO_CRM_API);
    const page = i.page ?? 1;
    const tax = await taxFields(client);
    const { rows, more } = await listAccounts(client, [...ACCOUNT_COLUMNS.slice(1).map(([, api]) => api), ...tax], page, i.max ?? 200);
    const out = rows.map((r) => ({ ...pick(ACCOUNT_COLUMNS, r), gstin: pickGstin(r) ?? "", pan: pickPan(r) ?? "" }));
    return save(ctx, { what: "account", file: "zoho_crm_accounts", page, more, rows: out, columns: [...ACCOUNT_COLUMNS.map(([c]) => c), "gstin", "pan"] });
  },
};

const tools: ConnectorTool<ListIn>[] = [
  listAccountsTool,
  moduleTool("list_contacts", "Contacts", "contact", CONTACT_COLUMNS, "Read contacts (people) from Zoho CRM into a CSV file (file.zoho_crm_contacts). Input: {max? (1-200), page? (1-10)}."),
  moduleTool("list_deals", "Deals", "deal", DEAL_COLUMNS, "Read deals (stage, amount, closing date) from Zoho CRM into a CSV file (file.zoho_crm_deals). Input: {max? (1-200), page? (1-10)}."),
  moduleTool("list_leads", "Leads", "lead", LEAD_COLUMNS, "Read leads from Zoho CRM into a CSV file (file.zoho_crm_leads). Input: {max? (1-200), page? (1-10)}."),
];
registerTools(PROVIDER, tools as ConnectorTool[]);
