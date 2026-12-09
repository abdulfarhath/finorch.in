/**
 * "Which site is this order about?" for a training start whose order has no URL and names no site that already has
 * a confirmed rule ("send email on gmail" -> https://mail.google.com/).
 *
 * ONE small-model call (`prompts/system/order-site.md` v2, purpose `route`, code-built forced tool, one ai_usage
 * row). Input: the order text (PII-scanned when it entered the chat) and the user's allowed hosts (host names only).
 * Output: up to 3 candidates `{name, url, why, confidence}`; code checks each URL and decides (`sureSite`).
 * The URL is only a PROPOSAL: code checks it here (https, a plain public host name: no IP, no port, no user info,
 * not the app, length cap) and the caller then runs the normal site check, so nothing is opened before the user
 * confirmed an allow rule for the host (chat startTraining holds the start; engine/api.ts checkStart re-checks).
 */
import { AiError, call, type CodeTool } from "@orchesh/ai-proxy";
import { zAiPurpose } from "@orchesh/shared";
import type { Tx } from "@orchesh/db";
import { z } from "zod";
import { cleanHost } from "./site-check";
import { modelOpt } from "./ai/models";

const URL_MAX = 200;

const tool: CodeTool = {
  name: "order_site",
  description: "Up to 3 websites where the order can be done, best first; an empty list when none fits.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["candidates"],
    properties: {
      candidates: {
        type: "array",
        maxItems: 3,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "url", "why", "confidence"],
          properties: {
            name: { type: "string", maxLength: 60 },
            url: { type: "string", maxLength: 300 },
            why: { type: "string", maxLength: 80 },
            confidence: { type: "string", enum: ["high", "medium", "low"] },
          },
        },
      },
    },
  },
};
const zOut = z.object({
  candidates: z.array(z.object({
    name: z.string().max(60), url: z.string().max(300), why: z.string().max(80), confidence: z.enum(["high", "medium", "low"]),
  })).max(3),
});

export type SiteCandidate = { name: string; url: string; host: string; why: string; confidence: "high" | "medium" | "low"; allowed: boolean };

/** The checked start page for a proposed URL, or null: https, plain public host, no port / user info, ≤ 200 chars. */
export function checkSiteUrl(raw: string | null | undefined): { url: string; host: string } | null {
  const s = (raw ?? "").trim();
  if (!s || s.length > URL_MAX || !URL.canParse(s)) return null;
  const u = new URL(s);
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  const host = cleanHost(u.hostname);
  if (!host) return null;
  // Path kept (a site's app page, e.g. /mail/), query and fragment dropped: nothing from the AI beyond host + path.
  const url = `https://${host}${u.pathname}`;
  return url.length <= URL_MAX ? { url, host } : { url: `https://${host}/`, host };
}

/**
 * One call: up to 3 checked candidates for `order` (an invalid URL is dropped, one per host), the hosts in `allowed`
 * (the user's confirmed allow rules) marked and listed first. [] = none fits, the checks dropped all, or the AI failed.
 */
export async function siteCandidates(
  tx: Tx, ctx: { userId: string; sessionId?: string; runId?: string; runTokenCap?: number }, order: string, allowed: readonly string[],
): Promise<SiteCandidate[]> {
  const text = order.replace(/\s+/g, " ").trim().slice(0, 500);
  if (!text) return [];
  const ok = new Set(allowed.map((h) => h.toLowerCase()));
  try {
    const { output } = await call(
      { purpose: zAiPurpose.enum.route, prompt: "order-site", schema: zOut, tool, ...modelOpt("route"), vars: { order: text, allowed: [...ok].slice(0, 40).join(", ") || "(none)" } },
      { tx, userId: ctx.userId, ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}), ...(ctx.runId ? { runId: ctx.runId } : {}), ...(ctx.runTokenCap ? { runTokenCap: ctx.runTokenCap } : {}) },
    );
    const out: SiteCandidate[] = [];
    for (const c of output.candidates) {
      const site = checkSiteUrl(c.url);
      if (!site || out.some((o) => o.host === site.host)) continue;
      const bare = site.host.replace(/^www\./, "");
      out.push({
        name: c.name.trim().slice(0, 60) || site.host, ...site, why: c.why.trim().slice(0, 60), confidence: c.confidence,
        allowed: ok.has(site.host) || ok.has(bare) || ok.has(`www.${bare}`),
      });
    }
    return [...out.filter((c) => c.allowed), ...out.filter((c) => !c.allowed)];
  } catch (e) {
    if (e instanceof AiError) return []; // the ai_usage row stays in the caller's tx
    throw e;
  }
}

/**
 * The one site to open without asking, or null: exactly one candidate; or one `high` and the rest `low`; or exactly
 * one site the user already allowed that is not a `low` guess.
 */
export function sureSite(c: readonly SiteCandidate[]): SiteCandidate | null {
  if (c.length === 1 && c[0]!.confidence !== "low") return c[0]!;
  const high = c.filter((x) => x.confidence === "high");
  if (high.length === 1 && c.every((x) => x === high[0] || x.confidence === "low")) return high[0]!;
  const mine = c.filter((x) => x.allowed && x.confidence !== "low");
  return mine.length === 1 ? mine[0]! : null;
}

/** One call, the sure site only (the engine's "no page yet" flow, D-101). */
export async function resolveOrderSite(
  tx: Tx, ctx: { userId: string; sessionId?: string; runId?: string; runTokenCap?: number }, order: string, allowed: readonly string[] = [],
): Promise<{ url: string; host: string; siteName: string | null } | null> {
  const sure = sureSite(await siteCandidates(tx, ctx, order, allowed));
  return sure ? { url: sure.url, host: sure.host, siteName: sure.name } : null;
}
