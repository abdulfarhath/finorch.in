"use server";
/**
 * #15: Settings › API server actions. Every action runs as the signed-in user under RLS (withRequestUser): an id of
 * another user's key or webhook is simply not found. A new key and a new webhook secret are returned once, never
 * stored in plain text and never logged.
 */
import { z } from "zod";
import { API_TERMS as T } from "@orchesh/shared";
import { ApiKeyError, createApiKey, revokeApiKey, type ApiKeyInfo } from "@/lib/api/keys";
import { WebhookError, createWebhook, removeWebhook } from "@/lib/api/webhooks";
import { revalidate } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";

export type ApiActionResult = { ok: true; key?: string; info?: ApiKeyInfo; secret?: string } | { ok: false; message: string };

const zId = z.uuid();

async function guard(fn: () => Promise<ApiActionResult>, known: (e: unknown) => string | null): Promise<ApiActionResult> {
  try {
    const r = await fn();
    revalidate("/settings/api");
    return r;
  } catch (e) {
    const m = known(e);
    if (m) return { ok: false, message: m };
    throw e;
  }
}

export async function createKeyAction(input: { name: string; scopes: string[] }): Promise<ApiActionResult> {
  return guard(() => withRequestUser(async (tx, user) => {
    const r = await createApiKey(tx, user.id, input);
    return { ok: true, key: r.key, info: r.info };
  }), (e) => (e instanceof ApiKeyError ? e.message : null));
}

export async function revokeKeyAction(id: string): Promise<ApiActionResult> {
  const p = zId.safeParse(id);
  if (!p.success) return { ok: false, message: T.failed };
  return guard(() => withRequestUser(async (tx, user) => ((await revokeApiKey(tx, user.id, p.data)) ? { ok: true } : { ok: false, message: T.failed })), () => null);
}

export async function addWebhookAction(url: string): Promise<ApiActionResult> {
  if (typeof url !== "string" || url.length > 2048) return { ok: false, message: T.failed };
  return guard(() => withRequestUser(async (tx, user) => ({ ok: true, secret: (await createWebhook(tx, user.id, url)).secret })),
    (e) => (e instanceof WebhookError ? e.message : null));
}

export async function removeWebhookAction(id: string): Promise<ApiActionResult> {
  const p = zId.safeParse(id);
  if (!p.success) return { ok: false, message: T.failed };
  return guard(() => withRequestUser(async (tx, user) => ((await removeWebhook(tx, user.id, p.data)) ? { ok: true } : { ok: false, message: T.failed })), () => null);
}
