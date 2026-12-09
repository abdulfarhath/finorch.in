import type { Metadata } from "next";
import { SHELL_TERMS } from "@orchesh/shared";
import { listApiKeys } from "@/lib/api/keys";
import { listWebhooks } from "@/lib/api/webhooks";
import { withRequestUser } from "@/lib/session";
import { ApiPanel } from "./ApiPanel";

export const metadata: Metadata = { title: SHELL_TERMS.settings.sections.api };

/** #15: Settings › API: keys (name, scopes, last used, revoke) and webhooks. Never a key hash or a secret. */
export default async function SettingsApiPage() {
  const { keys, hooks } = await withRequestUser(async (tx) => ({ keys: await listApiKeys(tx), hooks: await listWebhooks(tx) }));
  return (
    <ApiPanel
      keys={keys.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, scopes: k.scopes, lastUsedAt: k.lastUsedAt?.toISOString() ?? null, revoked: !!k.revokedAt }))}
      hooks={hooks.map((h) => ({ id: h.id, url: h.url }))}
    />
  );
}
