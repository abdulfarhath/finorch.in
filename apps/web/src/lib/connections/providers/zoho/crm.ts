// copied from vcfo-suite/src/lib/integrations/zoho/crm.ts (owner's own code, 2026-12-07); FINORCH changes marked D-172
/**
 * Zoho CRM reader (/crm/v8): the org, the Accounts count, and every Account with its GSTIN or PAN
 * when the firm keeps one in a field whose API name mentions GST or PAN.
 *
 * D-172 (FINORCH): each reader takes a ZohoClient on the CRM base URL (zoho-common.ts zohoClient) instead of vcfo's
 * connection row; `listAccounts` reads one page (the brain asks for the next one) and says if more exist; `listModule`
 * reads one page of any module with the fields asked; vcfo's `discoverCrm` (VCFO client matching) is not copied.
 */
import { ZohoApiError, type ZohoClient } from './client';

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

/** Zoho's answer for a module or a field list that does not exist: a 400 or 404 (not a limit, a dead link or the network). */
const noSuchField = (e: unknown): boolean => e instanceof ZohoApiError && (e.status === 400 || e.status === 404);

/**
 * API names of Account fields that may hold a GSTIN or PAN. D-rev-conn-fix: only "no such field" (400 / 404) is an
 * empty list; a 429 (after the client's retries), an expired link, a 5xx or a network error is thrown, so the user
 * sees "That app did not answer" and not a list that silently lacks the GSTIN and PAN columns.
 */
export async function taxFields(client: ZohoClient): Promise<string[]> {
  let body: { fields?: CrmField[] };
  try {
    body = await client.get<{ fields?: CrmField[] }>('/settings/fields', { module: 'Accounts' });
  } catch (e) {
    if (noSuchField(e)) return [];
    throw e;
  }
  // D-172: only plain API names (they go into the `fields` query); at most 5.
  return (body.fields ?? []).map((f) => f.api_name).filter((n) => typeof n === 'string' && /^[A-Za-z0-9_]{1,60}$/.test(n) && /gst|pan\b|pan_|_pan|tax/i.test(n)).slice(0, 5);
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

/**
 * D-rev-conn-fix (shortcut 296): up to `maxPages` pages of 200 in one read. Pages 1-10 may use `page`; past 2,000
 * records Zoho wants the `page_token` of the last answer (`info.next_page_token`), so each next call carries that
 * token when there is one. `more` is true when Zoho still has records after the last page read.
 */
export async function listModulePages<T = Record<string, unknown>>(
  client: ZohoClient,
  module: string,
  fields: readonly string[],
  maxPages: number,
): Promise<{ rows: T[]; more: boolean }> {
  const rows: T[] = [];
  let token: string | undefined;
  let more = false;
  for (let page = 1; page <= maxPages; page++) {
    const body = await client.get<{ data?: T[]; info?: { more_records?: boolean; next_page_token?: string | null } }>(`/${module}`, {
      fields: fields.join(','),
      per_page: 200,
      sort_by: 'Modified_Time',
      sort_order: 'desc',
      ...(token ? { page_token: token } : { page }),
    });
    const items = Array.isArray(body.data) ? body.data : [];
    rows.push(...items);
    more = body.info?.more_records === true && items.length > 0;
    if (!more) break;
    token = body.info?.next_page_token || undefined;
    if (!token && page >= 10) break; // past 2,000 records a page number is refused: without a token there is no next page
  }
  return { rows, more };
}
