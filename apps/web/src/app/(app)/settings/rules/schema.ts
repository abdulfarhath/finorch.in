/** "Check site terms" form (B7.7). Shared by the client form (field errors) and the server action (trust boundary). */
import { z } from "zod";

/** What a skill wants to do on the site (legality.md Inputs 1). `*` = every action, as in the seeded GST rule. */
export const RULE_ACTIONS = {
  "*": "Everything",
  read: "Read pages",
  fill_form: "Fill forms",
  upload: "Upload files",
  api_call: "API-style calls",
} as const;
export type RuleAction = keyof typeof RULE_ACTIONS;

export const HOST_RE = /^(?=.{4,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export const zCheckSiteForm = z.object({
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(HOST_RE, "Enter a site name like example.com, without https:// or a path."),
  action: z.enum(Object.keys(RULE_ACTIONS) as [RuleAction, ...RuleAction[]], "Pick an action."),
  termsUrl: z
    .string()
    .trim()
    .max(2000, "This link is too long.")
    .refine((u) => URL.canParse(u) && new URL(u).protocol === "https:", "Enter the full https:// link to the site's terms page."),
});
export type CheckSiteForm = z.infer<typeof zCheckSiteForm>;
