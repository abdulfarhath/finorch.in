/**
 * D-161: the Google Contacts connector. Own fetch calls to the official People API v1 (people.googleapis.com/v1);
 * no third-party code. Scopes: openid email contacts.readonly (read only: FINORCH never changes a contact).
 *
 * Value-blind (R2/R3): the brain names people by number (`session.contact_2_email`); code keeps the real name, mail
 * address and phone in the session vault and returns counts and names only. The search text may be a value name
 * (`session.client_name`): code reads it, the brain never sees it.
 *
 * People API "searchContacts": send a warmup request with an empty query first, so Google's cache is fresh (People
 * API docs, people.searchContacts). pageSize is at most 30.
 */
import { type ConnectorTool, type ToolCtx } from "@orchesh/shared";
import { z } from "zod";
import { registerProvider, registerTools } from "../registry";
import { googleProvider, isValueName, okJson, plural, putOrClear } from "./google";

export const PEOPLE_API = "https://people.googleapis.com/v1";
export const CONTACTS_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/contacts.readonly"] as const;

registerProvider(googleProvider({ id: "google-contacts", name: "Google Contacts", scopes: CONTACTS_SCOPES, apiHosts: ["people.googleapis.com"] }));

const READ_MASK = "names,emailAddresses,phoneNumbers";
const oneLine = (s: string) => s.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim();

type Person = {
  resourceName?: string;
  names?: { displayName?: string; metadata?: { primary?: boolean } }[];
  emailAddresses?: { value?: string; metadata?: { primary?: boolean } }[];
  phoneNumbers?: { value?: string; canonicalForm?: string; metadata?: { primary?: boolean } }[];
};

/** The primary entry of a list (else the first). */
const primary = <T extends { metadata?: { primary?: boolean } }>(xs: T[] | undefined): T | undefined =>
  xs?.find((x) => x.metadata?.primary) ?? xs?.[0];

/**
 * Saves one person as contact_<n>_name / _email / _phone (the fields it has; a field it lacks clears the value an
 * earlier search left under the same number). Returns how many fields it has.
 */
async function savePerson(ctx: Pick<ToolCtx, "putValue" | "getValue">, n: number, p: Person): Promise<number> {
  const fields: [string, string, string][] = [
    ["name", `contact ${n} name`, oneLine(primary(p.names)?.displayName ?? "")],
    ["email", `contact ${n} mail address`, oneLine(primary(p.emailAddresses)?.value ?? "")],
    ["phone", `contact ${n} phone`, oneLine(primary(p.phoneNumbers)?.canonicalForm ?? primary(p.phoneNumbers)?.value ?? "")],
  ];
  let k = 0;
  for (const [f, label, v] of fields) {
    await putOrClear(ctx, `contact_${n}_${f}`, label, v.slice(0, 300));
    if (v) k++;
  }
  return k;
}

const hasAny = (p: Person) => !!(primary(p.names)?.displayName || primary(p.emailAddresses)?.value || primary(p.phoneNumbers)?.value);

const search: ConnectorTool<{ name: string; max?: number }> = {
  name: "google-contacts.search",
  description: "Find people in the user's Google Contacts (name: the start of a name, mail address or phone, or a value name session.x; max 1-30, default 10). Saves name, mail address and phone of each as session.contact_<n>_name, _email, _phone.",
  kind: "read",
  input: z.strictObject({
    name: z.string().min(1).max(100).refine((s) => !/\p{Cc}/u.test(s), "no control characters"),
    max: z.number().int().min(1).max(30).optional(),
  }),
  async run(ctx, input) {
    const max = input.max ?? 10;
    // A value name is read by code; any other "session.x" (a secret name) is neither read nor sent as words.
    const named = input.name.startsWith("session.");
    const query = !named ? oneLine(input.name) : isValueName(input.name) ? oneLine((await ctx.getValue?.(input.name)) ?? "").slice(0, 100) : "";
    if (!query) return { stored: [], summary: `There is no value ${input.name}.` };
    // Warmup (People API docs): an empty query refreshes Google's search cache.
    await okJson<unknown>(await ctx.authFetch(`${PEOPLE_API}/people:searchContacts?${new URLSearchParams({ query: "", readMask: READ_MASK })}`), "contacts warmup");
    const q = new URLSearchParams({ query, pageSize: String(max), readMask: READ_MASK });
    const r = await okJson<{ results?: { person?: Person }[] }>(await ctx.authFetch(`${PEOPLE_API}/people:searchContacts?${q}`), "contacts search");
    const people = (r.results ?? []).map((x) => x.person).filter((p): p is Person => !!p && hasAny(p)).slice(0, max);
    if (!people.length) return { stored: [], summary: "No contact matches." };
    let n = 0;
    for (const p of people) await savePerson(ctx, ++n, p);
    const names = n === 1 ? "session.contact_1" : `session.contact_1 to session.contact_${n}`;
    return { stored: [], summary: `${plural(n, "contact")} found, saved as ${names} (name, mail address and phone of each, when the contact has it).` };
  },
};

const list: ConnectorTool<{ max?: number }> = {
  name: "google-contacts.list",
  description: "List the user's Google Contacts, A to Z by first name (max 1-100, default 30). Saves name, mail address and phone of each as session.contact_<n>_name, _email, _phone.",
  kind: "read",
  input: z.strictObject({ max: z.number().int().min(1).max(100).optional() }),
  async run(ctx, input) {
    const max = input.max ?? 30;
    const q = new URLSearchParams({ personFields: READ_MASK, pageSize: String(max), sortOrder: "FIRST_NAME_ASCENDING" });
    const r = await okJson<{ connections?: Person[] }>(await ctx.authFetch(`${PEOPLE_API}/people/me/connections?${q}`), "contacts list");
    const people = (r.connections ?? []).filter(hasAny).slice(0, max);
    if (!people.length) return { stored: [], summary: "There are no contacts." };
    let n = 0;
    for (const p of people) await savePerson(ctx, ++n, p);
    const names = n === 1 ? "session.contact_1" : `session.contact_1 to session.contact_${n}`;
    return { stored: [], summary: `${plural(n, "contact")} saved as ${names} (name, mail address and phone of each, when the contact has it).` };
  },
};

export const CONTACTS_TOOLS = [search, list] as unknown as ConnectorTool[];
registerTools("google-contacts", CONTACTS_TOOLS);
