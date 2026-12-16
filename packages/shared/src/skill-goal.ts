/**
 * Two-part skills (owner 16 Dec, D-goal1): `goal.json` beside recipe.json holds WHAT the task is, apart from HOW one site
 * does it. recipe.json stays the site way (pages, labels, selectors); goal.json holds the kind of task (the order action
 * words the router already uses), the value NAMES it takes (session.* names, never a value) and a short outline of the
 * steps in words that fit any site. A new site learns only the second part: its learning run gets the outline as a hint,
 * and the skill it saves carries the same goal `id`.
 *
 * Structure only, by construction: an outline line is lower-case words, a few marks and `{name}` slots; no digit, no dot
 * (so no host), no quote, no `@`, no capital after the first letter (a site's own label is usually Title Case or quoted).
 * `goalLeak` checks a goal against its own recipe (host words, multi-word labels, value names the recipe does not take).
 */
import { z } from "zod";
import type { Recipe } from "./schemas.ts";
import { zBindName } from "./skill-files.ts";

/**
 * The kinds of task: the router's order action words (apps/web route-skill-check.ts ROUTE_ACTIONS, kept in step by a
 * test there), so an order's action and a saved goal compare as words of one closed list.
 */
export const GOAL_KINDS = ["send_message", "send_email", "pay", "play", "search", "fill_form", "download", "extract", "other"] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];
export const zGoalKind = z.enum(GOAL_KINDS);

/** `{contact}` slots in an outline line: the value name `session.contact` of `params`. */
const SLOT_RE = /\{([a-z][a-z0-9_]{0,39})\}/g;
export const slotsIn = (line: string): string[] => [...new Set([...line.matchAll(SLOT_RE)].map((m) => m[1]!))];

/** The words of a line with its slots taken out: what the site-free rules read. */
const bare = (line: string) => line.replace(SLOT_RE, " ");

/**
 * Why a line is not site-free (null = fine). Rules, in order: lower-case letters, spaces and `, ; : ( ) ' -` only (one capital
 * as the first letter is allowed); so no digit (a number, a phone, a PAN, a form code such as "GSTR-1"), no dot (a host, a
 * link), no quote, no `@`, no other capital (a site's own label: "Add to Basket").
 */
export function lineProblem(line: string): string | null {
  const b = bare(line);
  if (/\d/.test(b)) return "a digit (a value or a site's own code)";
  if (/[./\\]/.test(b) || /:\/\//.test(line)) return "a dot or slash (a host or a link)";
  if (/["`“”‘’@]/.test(b)) return "a quote or @ (a label or an address)";
  if (/[A-Z]/.test(b.slice(1))) return "a capital letter after the first (a site's own label)";
  if (!/^[A-Za-z][a-z ,;:()'-]*$/.test(b.trimStart().replace(/\s+/g, " ") || "x")) return "a sign outside plain words";
  return null;
}

const zOutlineLine = z.string().trim().min(3).max(100).superRefine((line, ctx) => {
  const p = lineProblem(line);
  if (p) ctx.addIssue({ code: "custom", message: `outline line has ${p}` });
});

export const zSkillGoal = z.strictObject({
  v: z.literal(1),
  /** One goal, many site ways: every skill learned from this goal on another site carries the same id. */
  id: z.uuid(),
  kind: zGoalKind,
  /** The value names the task takes, in order of first use. Names only (R2). */
  params: z.array(zBindName).max(20),
  /** The steps in site-free words, in order; `{name}` = the value `session.name` of `params`. */
  outline: z.array(zOutlineLine).min(1).max(12),
}).superRefine((g, ctx) => {
  if (new Set(g.params).size !== g.params.length) ctx.addIssue({ code: "custom", path: ["params"], message: "a value name is listed twice" });
  g.outline.forEach((line, i) => {
    for (const s of slotsIn(line)) {
      if (!g.params.includes(`session.${s}`)) ctx.addIssue({ code: "custom", path: ["outline", i], message: `{${s}} is not a value name of the goal` });
    }
  });
});
export type SkillGoal = z.infer<typeof zSkillGoal>;

/** The words a user may say for a host: its labels without www / web / m / the public suffix ("chatapp" of web.chatapp.example). */
export function hostWords(host: string): string[] {
  const l = host.toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  const cut = l.length >= 3 && l[l.length - 1]!.length === 2 && l[l.length - 2]!.length <= 3 ? 2 : 1; // gov.in, co.uk
  return l.slice(0, Math.max(0, l.length - cut)).filter((w) => w.length >= 3 && !["www", "web"].includes(w));
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * A goal checked against the recipe it sits beside (null = fine; else why). Code's own backstop for the site-free rule:
 * - a param must be a value name the recipe takes (a step's `value`, or a `{slot}` of its params as `session.slot`);
 * - no line names one of the recipe's hosts (its words: "chatapp" of web.chatapp.example);
 * - no line holds one of the recipe's own labels of two words or more ("add to basket"), as whole words.
 */
export function goalLeak(goal: Pick<SkillGoal, "params" | "outline">, recipe: Pick<Recipe, "domains" | "steps" | "params">): string | null {
  const takes = new Set<string>([
    ...recipe.steps.map((s) => s.value).filter((v): v is string => !!v && v !== "UNBOUND"),
    ...(recipe.params ?? []).map((p) => `session.${p.name}`),
  ]);
  const extra = goal.params.find((p) => !takes.has(p));
  if (extra) return `${extra} is not a value the recipe takes`;
  const lines = goal.outline.map((l) => ` ${words(bare(l))} `);
  const host = [...new Set(recipe.domains.flatMap(hostWords))].find((w) => lines.some((l) => l.includes(` ${w} `)));
  if (host) return `the outline names the site (${host})`;
  const labels = new Set(recipe.steps.flatMap((s) => [...(s.target?.label ?? []), ...(s.to?.label ?? [])]).map(words).filter((w) => w.split(" ").length >= 2));
  for (const lab of labels) if (lines.some((l) => l.includes(` ${lab} `))) return "the outline holds a label of the site";
  return null;
}
