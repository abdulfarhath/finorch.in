// copied from vcfo-suite/src/lib/integrations/zoho/crm.ts (owner's own code, 2026-12-07); FINORCH changes marked D-172
/**
 * Zoho CRM reader (/crm/v8): the org, the Accounts count, and every Account with its GSTIN or PAN
 * when the firm keeps one in a field whose API name mentions GST or PAN.
 *
 * D-172 (FINORCH): each reader takes a ZohoClient on the CRM base URL (zoho-common.ts zohoClient) instead of vcfo's
 * connection row; `listAccounts` reads one page (the brain asks for the next one) and says if more exist; `listModule`
 * reads one page of any module with the fields asked; vcfo's `discoverCrm` (VCFO client matching) is not copied.
 */
import type { ZohoClient } from './client';

export interface CrmOrg {
  id: string;
  company_name?: string;
  [k: string]: unknown;
}

export interface CrmField {
  api_name: string;
  field_label?: string;
  data_type?: string;
}

export interface CrmAccount {
  id: string;
  Account_Name: string;
  [k: string]: unknown;
}

export async function getCrmOrg(client: ZohoClient): Promise<CrmOrg | null> {
  const body = await client.get<{ org?: CrmOrg[] }>('/org');
  return body.org?.[0] ?? null;
}

export async function countAccounts(client: ZohoClient): Promise<number> {
  const body = await client.get<{ count?: number }>('/Accounts/actions/count');
  return Number(body.count ?? 0);
}

/** API names of Account fields that may hold a GSTIN or PAN. */
export async function taxFields(client: ZohoClient): Promise<string[]> {
  try {
    const body = await client.get<{ fields?: CrmField[] }>('/settings/fields', { module: 'Accounts' });
    // D-172: only plain API names (they go into the `fields` query); at most 5.
    return (body.fields ?? []).map((f) => f.api_name).filter((n) => typeof n === 'string' && /^[A-Za-z0-9_]{1,60}$/.test(n) && /gst|pan\b|pan_|_pan|tax/i.test(n)).slice(0, 5);
  } catch {
    return [];
  }
}

/** D-172: one page of a module (CRM v8 wants `fields`); an empty module answers 204 (the client reads `{}`). */
export async function listModule<T = Record<string, unknown>>(
  client: ZohoClient,
  module: string,
  fields: readonly string[],
  page = 1,
  perPage = 200,
): Promise<{ rows: T[]; more: boolean }> {
  const body = await client.get<{ data?: T[]; info?: { more_records?: boolean } }>(`/${module}`, {
    fields: fields.join(','),
    page,
    per_page: perPage,
    sort_by: 'Modified_Time',
    sort_order: 'desc',
  });
  return { rows: Array.isArray(body.data) ? body.data : [], more: body.info?.more_records === true };
}

export async function listAccounts(client: ZohoClient, extraFields: string[] = [], page = 1, perPage = 200): Promise<{ rows: CrmAccount[]; more: boolean }> {
  return listModule<CrmAccount>(client, 'Accounts', ['Account_Name', ...extraFields], page, perPage);
}
