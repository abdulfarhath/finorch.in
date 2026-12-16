/**
 * D-srv / D-cloudrun1 (G5): the short-lived viewer token for the live browser's stream. A random token (32 bytes) whose
 * sha256 is kept in `browser_viewer_tokens` with its user, run and a 60 s expiry: "this user may watch this run once in the
 * next 60 seconds". Spending it is ONE database update (unused, unexpired, of the signed-in user), so it works with two
 * web processes and a refused try (another user) spends nothing. It replaced an HMAC token whose used-id set was in memory.
 */
import { claimViewerToken, createViewerToken, VIEWER_TOKEN_TTL_MS } from "@orchesh/db";
import type { AsUser } from "./registry";

export { VIEWER_TOKEN_TTL_MS };

export interface ViewerTokens {
  issue(userId: string, runId: string): Promise<string>;
  /** `userId` is the signed-in user of the request (never read from the token). Returns the run, or null. */
  claim(token: string, userId: string): Promise<{ runId: string } | null>;
}

export function viewerTokensOn(asUser: AsUser): ViewerTokens {
  return {
    issue: async (userId, runId) => (await asUser(userId, (tx) => createViewerToken(tx, { userId, runId }))).token,
    claim: (token, userId) => asUser(userId, (tx) => claimViewerToken(tx, { token, userId })).catch(() => null),
  };
}

export const viewerTokens: ViewerTokens = viewerTokensOn(async (userId, fn) => {
  const [{ withUser }, { appDb }] = await Promise.all([import("@orchesh/db"), import("../db")]);
  return withUser(appDb(), userId, fn);
});
