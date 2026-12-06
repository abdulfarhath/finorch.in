/**
 * D-162: the Microsoft Contacts connector (Outlook contacts and the people the user works with, through Microsoft
 * Graph v1.0). New code: REUSE.md has no contacts code in firm-os or vcfo-suite. Same Entra app as Outlook.
 *
 * Tools (R2/R3: a contact is personal data, so it goes to the vault; the brain gets value NAMES and counts only):
 *   microsoft-contacts.search  read  people that match words (name, company) -> session.ms_contact_1 … (+ _email)
 *   microsoft-contacts.list    read  the user's Outlook contacts, A to Z -> session.ms_contact_1 … (+ _email)
 * A `session.ms_contact_N_email` value can go straight into outlook.prepare_mail `to`.
 */
import type { ConnectorTool, ToolCtx } from "@orchesh/shared";
import { z } from "zod";
import { registerProvider, registerTools } from "../registry";
import { cleanSearch } from "./graph-files";
import { graphJson, msProvider, plural } from "./microsoft";

export const CONTACTS_SCOPES = ["openid", "email", "offline_access", "User.Read", "Contacts.Read", "People.Read"] as const;

registerProvider(msProvider("microsoft-contacts", "Microsoft Contacts", CONTACTS_SCOPES));

/** One person, as both Graph answers give it (people: scoredEmailAddresses + phones; contacts: emailAddresses + phones). */
export type Person = { name: string; emails: string[]; phones: string[]; company: string; title: string };

type PeopleRow = {
  displayName?: string; companyName?: string | null; jobTitle?: string | null;
  scoredEmailAddresses?: { address?: string }[]; phones?: { number?: string }[];
};
type ContactRow = {
  displayName?: string; companyName?: string | null; jobTitle?: string | null;
  emailAddresses?: { address?: string }[]; businessPhones?: string[]; mobilePhone?: string | null; homePhones?: string[];
};

const strs = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()))];

export const fromPeople = (p: PeopleRow): Person => ({
  name: p.displayName ?? "", emails: strs((p.scoredEmailAddresses ?? []).map((e) => e.address)),
  phones: strs((p.phones ?? []).map((x) => x.number)), company: p.companyName ?? "", title: p.jobTitle ?? "",
});
export const fromContact = (c: ContactRow): Person => ({
  name: c.displayName ?? "", emails: strs((c.emailAddresses ?? []).map((e) => e.address)),
  phones: strs([c.mobilePhone, ...(c.businessPhones ?? []), ...(c.homePhones ?? [])]), company: c.companyName ?? "", title: c.jobTitle ?? "",
});

/** Saves each person as session.ms_contact_N (JSON) and their first address as session.ms_contact_N_email. */
async function savePeople(ctx: ToolCtx, people: readonly Person[]): Promise<number> {
  let n = 0;
  for (const p of people) {
    if (!p.name && !p.emails.length) continue;
    n++;
    await ctx.putValue(`ms_contact_${n}`, `Contact ${n} (Microsoft)`, JSON.stringify({ k: "ms_contact", ...p }));
    if (p.emails[0]) await ctx.putValue(`ms_contact_${n}_email`, `Mail address of contact ${n}`, p.emails[0]);
  }
  return n;
}

const search: ConnectorTool<{ query: string; max: number }> = {
  name: "microsoft-contacts.search",
  description: "Find people in the user's Microsoft 365 (contacts and the people they mail) by words like a name or a company, 2 to 120 characters. Max 1 to 20, default 10. Saves each as session.ms_contact_1 and its mail address as session.ms_contact_1_email.",
  kind: "read",
  input: z.strictObject({ query: z.string().max(120), max: z.number().int().min(1).max(20).default(10) }),
  async run(ctx, { query, max }) {
    const words = cleanSearch(query);
    if (!words) return { stored: [], summary: "Search with 2 to 120 characters, like a name or a company." };
    const params = new URLSearchParams({ $search: `"${words}"`, $top: String(max), $select: "displayName,scoredEmailAddresses,phones,companyName,jobTitle" });
    const j = await graphJson<{ value?: PeopleRow[] }>(ctx, `/me/people?${params.toString()}`);
    const n = await savePeople(ctx, (j.value ?? []).slice(0, max).map(fromPeople));
    return { stored: [], summary: n ? `Found ${plural(n, "person", "people")}.` : "No one matches." };
  },
};

const list: ConnectorTool<{ max: number }> = {
  name: "microsoft-contacts.list",
  description: "List the user's Outlook contacts, A to Z. Max 1 to 50, default 20. Saves each as session.ms_contact_1 and its mail address as session.ms_contact_1_email.",
  kind: "read",
  input: z.strictObject({ max: z.number().int().min(1).max(50).default(20) }),
  async run(ctx, { max }) {
    const params = new URLSearchParams({
      $top: String(max), $orderby: "displayName",
      $select: "displayName,emailAddresses,businessPhones,mobilePhone,homePhones,companyName,jobTitle",
    });
    // shortcut: one page of at most 50 contacts — upgrade: follow @odata.nextLink (graphNextLink) with a `page` input
    const j = await graphJson<{ value?: ContactRow[] }>(ctx, `/me/contacts?${params.toString()}`);
    const n = await savePeople(ctx, (j.value ?? []).slice(0, max).map(fromContact));
    return { stored: [], summary: n ? `Read ${plural(n, "contact", "contacts")}.` : "There are no contacts." };
  },
};

registerTools("microsoft-contacts", [search as ConnectorTool, list as ConnectorTool]);
