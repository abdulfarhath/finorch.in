/**
 * Site legality (B7.7, R9, docs/11 §4). The user asks for a site check; code fetches the site's terms page,
 * strips it to text, hashes it, and asks the `legality` prompt for a proposal. The proposal is stored as an
 * unconfirmed rule (approved_at null, so the allowlist ignores it) and shown as a `rule_confirm` card; the user
 * confirms once (confirmRule). Unsure or nothing cited → `human`.
 *
 * Fetch rules: only on a user request or the weekly terms watch (B9.1); https only; never a government portal
 * (R11, B7); never a private or loopback address; timeout, size cap, text only.
 */
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { AiError, call, scanPii } from "@orchesh/ai-proxy";
import { rules, sql, type Tx } from "@orchesh/db";
import { zCard, zLegality, zRuleVerdict, type Legality, type RuleVerdict } from "@orchesh/shared";
import type { CheckSiteForm } from "../app/(app)/settings/rules/schema";
import { auditAs } from "./audit";
import { isGovHost } from "./gov";
import { appendCard } from "./orchestrator-chat";

export class LegalityError extends Error {
  /** true = the site could not be reached right now (DNS, timeout, 429, 5xx); the terms watch tries again later. */
  constructor(message: string, readonly transient = false) {
    super(message);
  }
}

const FETCH_TIMEOUT_MS = 10_000;
const MAX_BYTES = 1_000_000;
const MAX_REDIRECTS = 3;
/** About 10k tokens of terms text per proposal. */
const MAX_CHARS = 40_000;
/** Less text than this is not a terms page (legality.md policy 4 would say `human` anyway). */
const MIN_CHARS = 200;

// ── Fetch ──────────────────────────────────────────────────────────────────

/** Addresses a terms fetch may never reach (SSRF: loopback, private, link-local incl. cloud metadata, CGNAT, multicast). */
const BLOCKED = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) BLOCKED.addSubnet(net, bits, "ipv4");
// No ::ffff:0:0/96 entry: Node's BlockList reads an IPv4 address as IPv4-mapped IPv6, so that subnet refused every
// site with an IPv4 address. Mapped addresses (::ffff:10.0.0.1) are still caught by the IPv4 rules above.
for (const [net, bits] of [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const) BLOCKED.addSubnet(net, bits, "ipv6");

/** The terms page must sit on the rule's site, a subdomain of it, or its parent domain. */
const sameSite = (host: string, domain: string) =>
  host === domain || host.endsWith(`.${domain}`) || (domain.endsWith(`.${host}`) && host.includes("."));

/** Throws unless `url` is a public https page on the rule's site (and not a government portal). */
async function checkTarget(url: URL, domain: string) {
  if (url.protocol !== "https:") throw new LegalityError("Only https:// terms pages are fetched.");
  if (url.username || url.password || (url.port && url.port !== "443")) throw new LegalityError("This link is not allowed.");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (isGovHost(host) || isGovHost(domain)) {
    throw new LegalityError("Government portals are never fetched. Their rule stays “You do it” (R11).");
  }
  if (isIP(host.replace(/^\[|\]$/g, ""))) throw new LegalityError("Use the site's name, not an IP address.");
  if (!sameSite(host, domain)) throw new LegalityError(`The terms link must be on ${domain}.`);
  let addrs: { address: string; family: number }[];
  try {
    addrs = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new LegalityError(`Could not find ${host}.`, true);
  }
  // shortcut: the address is checked before the fetch, not pinned for it (DNS rebinding window) — upgrade: fetch through an undici Agent whose connect.lookup re-checks the address
  if (addrs.length === 0 || addrs.some((a) => BLOCKED.check(a.address, a.family === 6 ? "ipv6" : "ipv4"))) {
    throw new LegalityError("This site points to a private network address.");
  }
}

/** Body as text, at most MAX_BYTES. */
async function readCapped(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new LegalityError("The terms page is too large (over 1 MB).");
    }
    chunks.push(value);
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", copy: "©", reg: "®" };
const codePoint = (n: number) => (n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : " ");
const decodeEntities = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
  e[0] === "#" ? codePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? m));

/** HTML → plain text lines: scripts, styles and tags removed, whitespace collapsed, no empty lines. */
export function pageText(body: string, html: boolean): string {
  let t = body;
  if (html) {
    t = t
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|noscript|template|svg|head|iframe|object)\b[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<\/?(p|div|br|li|ul|ol|h[1-6]|tr|td|th|section|article|header|footer|nav|main|table|blockquote|pre|dd|dt|hr)\b[^>]*>/gi, "\n")
      .replace(/<[^>]*>/g, " ");
    t = decodeEntities(t);
  }
  // No angle brackets survive, so the text cannot close the prompt's <terms> wrapper (P6).
  return t.replace(/[<>]/g, " ").split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

export type TermsFetch = { text: string; hash: string };

/**
 * GET the terms page and return its text and sha256 (of the full text, before contact lines are removed).
 * Redirects are followed by hand so every hop gets the same checks.
 */
// shortcut: only the one terms page is fetched, not robots.txt or an API policy (legality.md Inputs 2) — upgrade: also fetch https://<domain>/robots.txt and append it to {{terms}}
export async function fetchTerms(termsUrl: string, domain: string): Promise<TermsFetch> {
  let url: URL;
  try {
    url = new URL(termsUrl);
  } catch {
    throw new LegalityError("This is not a valid link.");
  }
  for (let hop = 0; ; hop++) {
    await checkTarget(url, domain);
    let res: Response;
    try {
      res = await fetch(url, {
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { accept: "text/html, text/plain;q=0.9", "user-agent": "Orchesh terms check" },
      });
    } catch {
      throw new LegalityError("Could not load the terms page (no answer within 10 seconds).", true);
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      const to = res.headers.get("location");
      if (!to || hop >= MAX_REDIRECTS) throw new LegalityError("The terms page redirects too often.");
      url = new URL(to, url);
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new LegalityError(`The terms page answered ${res.status}.`, res.status === 429 || res.status >= 500);
    }
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    const html = type.includes("html");
    if (!html && !type.startsWith("text/plain")) {
      await res.body?.cancel();
      throw new LegalityError("The terms link is not a web page or text file.");
    }
    const text = pageText(await readCapped(res), html);
    return { text, hash: createHash("sha256").update(text).digest("hex") };
  }
}

/**
 * Drops every line the ai-proxy PII scan would block (emails, phone numbers, long digit runs …), so a contact
 * block in the terms does not fail the whole call (A-20). The proxy still scans the request (fail closed).
 */
export const stripContactLines = (text: string) => text.split("\n").filter((l) => scanPii([l]).length === 0).join("\n");

// shortcut: rules has no terms_url column, so terms_hash stores "<sha256 hex> <terms url>" — upgrade: add rules.terms_url in a migration and store the bare hash
export const packTermsHash = (hash: string, url: string) => `${hash} ${url}`;
export const unpackTermsHash = (v: string | null): { hash: string; url: string } | null => {
  const m = v ? /^([0-9a-f]{64}) (https:\/\/\S+)$/.exec(v) : null;
  return m ? { hash: m[1]!, url: m[2]! } : null;
};

// ── Proposal ───────────────────────────────────────────────────────────────

const norm = (s: string) => s.toLowerCase().replace(/[“”"‘’'`]/g, "").replace(/\s+/g, " ").trim();
const H = zRuleVerdict.enum.human;
const LOW = zLegality.shape.confidence.enum.low;

/** Keeps only excerpts that really are in the terms text (R5: code checks the AI). */
const citedExcerpts = (p: Legality, terms: string) => {
  const hay = norm(terms);
  return p.excerpts
    .filter((e) => norm(e.text).length >= 8 && hay.includes(norm(e.text)))
    .map((e) => ({ text: e.text.trim(), location: e.location.trim().slice(0, 120) || undefined }));
};

/** Strictest first. */
const STRICT: RuleVerdict[] = [zRuleVerdict.enum.stop, H, zRuleVerdict.enum.allow];
const actionKey = (k: string) => k.toLowerCase().replace(/[^a-z*]+/g, "_").replace(/^_|_$/g, "");

/**
 * The AI's verdict for the asked action (keys normalised: "Fill form" = fill_form). For `*` (every action), or when
 * only a `*`/`all` key is given, the strictest verdict of all keys wins. Undefined = no usable verdict.
 */
const verdictFor = (p: Legality, action: string): RuleVerdict | undefined => {
  const entries = Object.entries(p.verdicts).map(([k, v]) => [actionKey(k), v] as const);
  const exact = action === "*" ? undefined : entries.find(([k]) => k === action)?.[1];
  if (exact) return exact;
  const pool = action === "*" ? entries : entries.filter(([k]) => k === "*" || k === "all");
  return STRICT.find((v) => pool.some(([, x]) => x === v));
};

const AI_ERROR: Record<AiError["code"], string> = {
  pii_blocked: "The terms text still looked like personal data, so it was not sent to the AI. No rule was proposed.",
  no_key: "Add your Anthropic API key in Settings first.",
  cap_month: "The monthly AI token limit is reached. Raise it in Settings.",
  cap_run: "The AI token limit is reached.",
  cap_turns: "The AI turn limit is reached.",
  invalid_output: "The AI answer did not match the rule format. No rule was proposed. Try again.",
  api: "The AI service did not answer. Try again in a moment.",
};

export type CheckSiteResult = { ok: true; ruleId: string; proposed: RuleVerdict } | { ok: false; error: string };

/**
 * B7.7: fetch → strip → hash → legality prompt → unconfirmed rule (upsert per domain × action) → rule_confirm card.
 * Runs in the caller's withUser tx. AI errors are caught and returned, so the tx and its ai_usage rows commit (R14).
 * Re-checking a confirmed rule clears its approval until the user confirms again.
 */
export async function checkSite(tx: Tx, user: { id: string }, input: CheckSiteForm): Promise<CheckSiteResult> {
  const { domain, action, termsUrl } = input;
  if (isGovHost(domain)) return { ok: false, error: "Government portals are never fetched. Their rule stays “You do it” (R11)." };

  let fetched: TermsFetch;
  try {
    fetched = await fetchTerms(termsUrl, domain);
  } catch (e) {
    if (e instanceof LegalityError) return { ok: false, error: e.message };
    throw e;
  }
  const terms = stripContactLines(fetched.text).slice(0, MAX_CHARS);
  if (terms.length < MIN_CHARS) return { ok: false, error: "The page has too little text to be the site's terms." };

  let proposal: Legality;
  try {
    const { output } = await call(
      { purpose: "legality_proposal", prompt: "legality", schema: zLegality,
        vars: { request: `Domain: ${domain}\nActions: ${action === "*" ? "all (read, fill form, upload, API-style call)" : action}`, terms } },
      { tx, userId: user.id },
    );
    proposal = output;
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
    return { ok: false, error: AI_ERROR[e.code] };
  }

  const excerpts = citedExcerpts(proposal, terms);
  const aiVerdict = verdictFor(proposal, action);
  // R9: unsure (low confidence, nothing cited that we could find, or no verdict for this action) → human.
  const unsure = proposal.confidence === LOW || excerpts.length === 0 || !aiVerdict;
  const proposed: RuleVerdict = unsure ? H : aiVerdict;
  const apiCallAllowed = !unsure && proposal.api_call_allowed;

  const values = {
    verdict: proposed,
    apiCallAllowed,
    excerpts: excerpts.map((e) => (e.location ? `${e.text} — ${e.location}` : e.text)),
    termsHash: packTermsHash(fetched.hash, new URL(termsUrl).href),
    // A fresh proposal: not approved (so off the allowlist) and no longer waiting for review.
    approvedBy: null,
    approvedAt: null,
    reviewNeeded: false,
  };
  const [row] = await tx.insert(rules).values({ userId: user.id, domain, action, ...values })
    .onConflictDoUpdate({ target: [rules.userId, rules.domain, rules.action], set: { ...values, updatedAt: sql`now()` } })
    .returning({ id: rules.id });

  await appendCard(tx, user.id, "assistant", {
    card: zCard.enum.rule_confirm,
    rule_id: row!.id,
    domain,
    action,
    proposed,
    confidence: proposal.confidence,
    api_call_allowed: apiCallAllowed,
    summary: proposal.summary,
    excerpts,
  });
  await auditAs(tx, { userId: user.id, actor: "user" }, "rule.propose", row!.id, `${domain} · ${action} · ${proposed}`);
  return { ok: true, ruleId: row!.id, proposed };
}
