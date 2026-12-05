/**
 * POST /api/site-check body (A-88). Pure zod, so root `tsx --test` checks it. M8 (lane chat1 left it open): `chatId`
 * = the chat the order came from, so the rule card lands there and not in the newest chat. The route still checks
 * the chat is the caller's (RLS); an unknown id falls back to the newest chat.
 */
import { z } from "zod";

/** Same as lib/site-check.ts MAX_HOSTS (kept here so this file has no DB import). */
export const SITE_CHECK_MAX_HOSTS = 3;

export const zSiteCheckBody = z.strictObject({
  hosts: z.array(z.string().max(253)).min(1).max(SITE_CHECK_MAX_HOSTS),
  chatId: z.uuid().optional(),
});
