/**
 * "Which site is this order about?" for a training start whose order has no URL and names no site that already has
 * a confirmed rule ("send email on gmail" -> https://mail.google.com/).
 *
 * ONE small-model call (`prompts/system/order-site.md`, purpose `route`, code-built forced tool, one ai_usage row).
 * Input: the order text only (PII-scanned when it entered the chat). Output: `{url, site_name}` or nulls.
 * The URL is only a PROPOSAL: code checks it here (https, a plain public host name: no IP, no port, no user info,
 * not the app, length cap) and the caller then runs the normal site check, so nothing is opened before the user
 * confirmed an allow rule for the host (chat startTraining holds the start; engine/api.ts checkStart re-checks).
 */
import { AiError, call, type CodeTool } from "@orchesh/ai-proxy";
import { zAiPurpose } from "@orchesh/shared";
import type { Tx } from "@orchesh/db";
import { z } from "zod";
import { cleanHost } from "./site-check";

const URL_MAX = 200;

const tool: CodeTool = {
  name: "order_site",
  description: "The https start page of the website the order is about, or null when the order names none.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["url", "site_name"],
    properties: {
      url: { type: ["string", "null"], maxLength: 300 },
      site_name: { type: ["string", "null"], maxLength: 60 },
    },
  },
};
const zOut = z.object({ url: z.string().max(300).nullable(), site_name: z.string().max(60).nullable() });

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

/** One call. null = the order names no site (or the answer did not pass the checks, or the AI call failed). */
export async function resolveOrderSite(
  tx: Tx, ctx: { userId: string; sessionId?: string; runId?: string; runTokenCap?: number }, order: string,
): Promise<{ url: string; host: string; siteName: string | null } | null> {
  const text = order.replace(/\s+/g, " ").trim().slice(0, 500);
  if (!text) return null;
  try {
    const { output } = await call(
      { purpose: zAiPurpose.enum.route, prompt: "order-site", schema: zOut, tool, vars: { order: text } },
      { tx, userId: ctx.userId, ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}), ...(ctx.runId ? { runId: ctx.runId } : {}), ...(ctx.runTokenCap ? { runTokenCap: ctx.runTokenCap } : {}) },
    );
    const ok = checkSiteUrl(output.url);
    return ok ? { ...ok, siteName: output.site_name?.trim().slice(0, 60) || null } : null;
  } catch (e) {
    if (e instanceof AiError) return null; // the ai_usage row stays in the caller's tx
    throw e;
  }
}
