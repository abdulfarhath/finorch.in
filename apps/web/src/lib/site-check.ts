/**
 * Automatic site check from chat (B7.7 follow-up, A-88). A host is known from a link in the user's message or
 * from the recipe domains of the skill the request routes to. Code decides what happens (R4):
 * government portal → a text card, no fetch (R11); confirmed rule → nothing; open proposal → the stored proposal
 * as a rule_confirm card again (no AI call); no rule → find the terms page, then the same `checkSite` as the
 * Settings form. The user still confirms once on the card (R9); nothing here confirms a rule.
 *
 * `siteCards` runs inside sendMessage (fast: DB only). `autoCheckSite` does the slow part (fetches + one AI call)
 * from POST /api/site-check, so the chat input is free while it runs.
 */
import { isIP } from "node:net";
import { and, desc, eq, isNotNull, loadVerifiedSkill, messages, rules, skills, sql, type Tx } from "@orchesh/db";
import { HOST_RE } from "@/app/(app)/settings/rules/schema";
import type { TemplateCardValue } from "@/components/templates/parse";
import type { RuleConfirmData } from "@/components/templates/schemas";
import { isGovHost } from "./gov";
import { auditAs } from "./audit";
import { checkSite, discoverTermsUrl, unpackTermsHash } from "./legality";
import { appendCard, textCard } from "./orchestrator-chat";
import { errorCard } from "./orchestrator";
import { heldStart } from "./held-start";
export const MAX_HOSTS = 3;

const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi;
/** A value tag in a masked message: a value's name, never a host. */
const VALUE_TAG_RE = /\[(?:session|file|profile)\.[a-z0-9_]+\]/gi;
/** Bare names like example.com or www.shop.example.co.in; not part of an email (no @ before) or a longer word. */
const BARE_RE = /(?<![@\w.-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?![\w-]|\.[a-z0-9])/gi;
// shortcut: bare names are told apart from file names by a short list of file endings, not the public suffix list — upgrade: check the last label against the IANA TLD list
const FILE_ENDINGS = new Set(["pdf", "doc", "docx", "xls", "xlsx", "csv", "txt", "png", "jpg", "jpeg", "gif", "zip", "json", "xml", "html", "htm", "js", "ts", "md"]);

const appHost = () => {
  try {
    return new URL(process.env.APP_URL ?? process.env.BETTER_AUTH_URL ?? "").hostname.toLowerCase();
  } catch {
    return null;
  }
};

/** A clean public hostname, or null (localhost, IP literals, the app itself and anything HOST_RE refuses). */
export function cleanHost(h: string): string | null {
  const host = h.trim().toLowerCase().replace(/\.$/, "");
  if (!HOST_RE.test(host) || isIP(host) || host.endsWith(".localhost") || host === appHost()) return null;
  return host;
}

/** Hosts named in a chat message: http(s) links first, then bare names. Lowercase, deduped, at most MAX_HOSTS. */
export function extractHosts(message: string): string[] {
  // D-order8: a value tag of the masked order ("[session.email]", "[file.gst_cert]") is a name, never a site: ".email",
  // ".mobile" read as top-level domains, so "session.email" became "a new site" with its own rule card.
  message = message.replace(VALUE_TAG_RE, " ");
  const out = new Set<string>();
  const add = (h: string | null) => {
    if (h && out.size < MAX_HOSTS) out.add(h);
  };
  for (const m of message.match(URL_RE) ?? []) {
    const u = URL.canParse(m) ? new URL(m) : null;
    add(u ? cleanHost(u.hostname) : null);
  }
  for (const m of message.replace(URL_RE, " ").match(BARE_RE) ?? []) {
    if (!FILE_ENDINGS.has(m.slice(m.lastIndexOf(".") + 1).toLowerCase())) add(cleanHost(m));
  }
  return [...out];
}

/** Recipe domains of the subagent's latest signed skill, for the run the router starts (same verified read as applyRunMode). */
export async function savedSkillHosts(tx: Tx, subagentId: string): Promise<string[]> {
  try {
    return await tx.transaction(async (sp) => {
      const [s] = await sp.select({ id: skills.id }).from(skills)
        .where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved"), isNotNull(skills.kmsSignature)))
        .orderBy(desc(skills.version)).limit(1);
      if (!s) return [];
      const { recipe } = await loadVerifiedSkill(sp, s.id);
      return recipe.domains.map(cleanHost).filter((h): h is string => h !== null);
    });
  } catch {
    return []; // a skill that does not verify gets no site check; the run refuses it anyway
  }
}

const govText = (host: string) =>
  `${host} is a government portal. Government portals are never fetched. Their rule stays “You do it” (R11): you do those steps yourself.`;

/** A rule row as a `rule_confirm` card (template 3.8). Only what the row holds: the first cited excerpt is the reason. */
function ruleConfirmCard(r: typeof rules.$inferSelect, runId?: string, held?: boolean): TemplateCardValue {
  const first = r.excerpts[0];
  const cut = first ? first.lastIndexOf(" — ") : -1;
  const reason = first ? (cut > 0 ? first.slice(0, cut) : first) : "No clear text in the terms. You decide.";
  const url = unpackTermsHash(r.termsHash)?.url;
  const data: RuleConfirmData = {
    domain: r.domain,
    action: r.action.slice(0, 60),
    proposal: r.verdict,
    reason: reason.slice(0, 200),
    sources: url && URL.canParse(url) && /^https?:/.test(url) ? [{ title: "terms of use", url: url.slice(0, 2000) }] : [],
    ...(runId ? { runId } : {}),
    ...((held ?? heldStart(r.userId, r.domain) !== null) ? { held: true } : {}),
  };
  return { t: "rule_confirm", v: 1, data };
}

/**
 * D-118: an open proposal as its card again, with the reason its first card gave. The rules row keeps no summary
 * (only excerpts), so the reason comes from the newest rule_confirm card for this site and action that is not
 * older than the row (a newer check of the site posts its own card). No such card: the row's own reason.
 */
// shortcut: the reason of a re-posted rule card is read from the earlier card in the chat, not from the rules row — upgrade: a `summary` column on rules, written by checkSite
export async function ruleCardAgain(tx: Tx, r: typeof rules.$inferSelect, runId?: string, held?: boolean): Promise<TemplateCardValue> {
  const card = ruleConfirmCard(r, runId, held);
  const [m] = await tx.select({ reason: sql<string | null>`${messages.card}->'data'->>'reason'` }).from(messages)
    .where(and(
      sql`${messages.card}->>'t' = 'rule_confirm'`, sql`${messages.card}->'data'->>'domain' = ${r.domain}`,
      sql`${messages.card}->'data'->>'action' = ${r.action.slice(0, 60)}`, sql`${messages.createdAt} >= (select ${rules.updatedAt} from ${rules} where ${rules.id} = ${r.id})`,
    ))
    .orderBy(desc(messages.createdAt)).limit(1);
  if (m?.reason) (card.data as RuleConfirmData).reason = m.reason.slice(0, 200);
  return card;
}

type Lookup = { kind: "confirmed" } | { kind: "proposal"; row: typeof rules.$inferSelect } | { kind: "none" };

/** The user's rules for `host` (any action, RLS: own rows). Any confirmed one wins: it is never re-checked. */
async function lookup(tx: Tx, host: string): Promise<Lookup> {
  const rows = await tx.select().from(rules).where(eq(rules.domain, host));
  if (rows.some((r) => r.approvedAt !== null)) return { kind: "confirmed" };
  const open = rows.find((r) => r.action === "*") ?? rows[0];
  return open ? { kind: "proposal", row: open } : { kind: "none" };
}

/**
 * Fast part, inside sendMessage's tx: appends the cards that need no network and returns the hosts that need a
 * terms check. `linked` hosts came from the message (a government one gets the text card); skill hosts that are
 * government portals are skipped quietly (the run is Prepare + check there anyway).
 */
export async function siteCards(
  tx: Tx, userId: string, hosts: { host: string; linked: boolean }[], chatId?: string, o: { ask?: boolean } = {},
): Promise<string[]> {
  const toCheck: string[] = [];
  for (const { host, linked } of hosts) {
    if (isGovHost(host)) {
      if (linked) await appendCard(tx, userId, "assistant", textCard(govText(host)), { chatId });
      continue;
    }
    // A1: a host named in an order that gets a teach card is asked about after "start training", once.
    if (linked && o.ask === false) continue;
    const found = await lookup(tx, host);
    if (found.kind === "proposal") await appendCard(tx, userId, "assistant", await ruleCardAgain(tx, found.row), { chatId });
    if (found.kind === "none") toCheck.push(host);
  }
  return toCheck;
}

/** A failed site check: RULE_STOP gives the error card its "open site rules" button (Settings → Site rules). */
const formCard = (_host: string, message: string, _label: string): TemplateCardValue => errorCard("RULE_STOP", message);

/**
 * Slow part, one host, in its own withUser tx: discover the terms page, then checkSite (one AI call, its own
 * audit + ai_usage rows, the rule_confirm card). Idempotent: a transaction-scoped advisory lock per
 * (user, host) lets one check run at a time, and the rule lookup is repeated under it, so a second message
 * naming the same host never makes a second AI call. `keepConfirmed` keeps a rule confirmed meanwhile untouched.
 */
export async function autoCheckSite(tx: Tx, user: { id: string }, host: string, chatId?: string): Promise<void> {
  const where = chatId ? { chatId } : {}; // M8: the chat the order came from (checked by the route); else the newest
  if (isGovHost(host)) return; // no fetch of any kind (R11); sendMessage already showed the text card
  const { rows: [lock] } = await tx.execute<{ ok: boolean }>(
    sql`select pg_try_advisory_xact_lock(hashtext('orchesh.site_check'), hashtext(${`${user.id} ${host}`})) as ok`,
  );
  if (!lock?.ok) return; // the same check is already running; it appends the card
  if ((await lookup(tx, host)).kind !== "none") return;
  const termsUrl = await discoverTermsUrl(host);
  if (!termsUrl) return decideYourself(tx, user, host, `Could not read the terms of ${host}.`, chatId);
  const res = await checkSite(tx, user, { domain: host, action: "*", termsUrl }, { keepConfirmed: true, chatId });
  // The tx still commits, so checkSite's ai_usage row stays (R14). The owner can still decide on the card.
  if (!res.ok) {
    if ((await lookup(tx, host)).kind === "none") return decideYourself(tx, user, host, `Could not read the terms of ${host} (${res.error.slice(0, 80)}).`, chatId);
    await appendCard(tx, user.id, "assistant", formCard(host, `Site check of ${host}: ${res.error}`, "Check site terms"), where);
  }
}

/** Words on a rule card whose proposal has no terms text behind it (D-98). */
const NO_TERMS_TEXT = "decided by the owner without a terms text";

/**
 * D-98: no terms text could be read. Instead of a dead end, an unconfirmed `human` proposal with no excerpts and no
 * terms hash, shown as the normal rule_confirm card: the owner pastes the terms link (Settings → Site rules) or
 * picks allow / you do it / stop right on the card. Nothing is quoted or invented; confirming records
 * "decided by the owner without a terms text" (lib/rules.ts).
 */
async function decideYourself(tx: Tx, user: { id: string }, host: string, why: string, chatId?: string): Promise<void> {
  const [row] = await tx.insert(rules)
    .values({ userId: user.id, domain: host, action: "*", verdict: "human", excerpts: [], termsHash: null, approvedAt: null, approvedBy: null, reviewNeeded: false })
    .onConflictDoNothing().returning();
  if (!row) return; // a rule appeared meanwhile: its own card covers it
  await auditAs(tx, { userId: user.id, actor: "user" }, "rule.propose", row.id, `${host} · * · human · no terms text`);
  const card = ruleConfirmCard(row);
  const data = card.data as RuleConfirmData;
  data.reason = `${why} Paste the terms link in Settings → Site rules, or decide yourself here: your choice is saved as ${NO_TERMS_TEXT}.`.slice(0, 200);
  await appendCard(tx, user.id, "assistant", card, chatId ? { chatId } : {});
}

/** Rule state of a host for opening it: confirmed allow / human / stop, an open proposal, or nothing yet. */
export async function hostState(tx: Tx, host: string): Promise<"allow" | "human" | "stop" | "proposal" | "none"> {
  const rows = await tx.select().from(rules).where(eq(rules.domain, host));
  const ok = rows.filter((r) => r.approvedAt && !r.reviewNeeded);
  if (ok.some((r) => r.verdict === "stop" && r.action === "*")) return "stop";
  if (ok.some((r) => r.verdict === "allow")) return "allow";
  if (ok.length) return "human";
  return rows.length ? "proposal" : "none";
}

/**
 * The site check for a host a run wants to open (training loop): an open proposal is shown again as its card (no
 * AI call); no rule yet runs the automatic check (terms discovery + one AI call, or the decide-yourself card).
 */
export async function askForSiteRule(tx: Tx, user: { id: string }, host: string, runId?: string): Promise<void> {
  if (isGovHost(host)) return;
  const found = await lookup(tx, host);
  if (found.kind === "proposal") return appendCard(tx, user.id, "assistant", await ruleCardAgain(tx, found.row, runId));
  if (found.kind === "none") return autoCheckSite(tx, user, host);
}
