/**
 * Tests only (C1/C4): an in-memory ConnStore that seals tokens with the real vault code. The DB store itself is
 * tested in packages/db/src/connections.test.ts.
 */
import { sealTokens, type ConnectionInfo, type ConnectionRow } from "@orchesh/db";
import type { ConnectionStatus, TokenSet } from "@orchesh/shared";
import type { ConnStore } from "./tokens";

export function memStore(): ConnStore & { rows: Map<string, ConnectionRow> } {
  const rows = new Map<string, ConnectionRow>();
  let ids = 0;
  let lock: Promise<unknown> = Promise.resolve();
  const store: Omit<ConnStore, "locked"> & { rows: Map<string, ConnectionRow> } = {
    rows,
    get: async (p) => rows.get(p) ?? null,
    list: async (): Promise<ConnectionInfo[]> => [...rows.values()].map(({ tokenCiphertext: _t, ...r }) => ({ ...r })),
    saveTokens: async (p, t: TokenSet, m) => {
      const old = rows.get(p);
      const id = old?.id ?? `0190a000-0000-7000-8000-${String(++ids).padStart(12, "0")}`;
      rows.set(p, {
        id, provider: p, status: "connected", scopes: [...m.scopes], accountLabel: m.accountLabel,
        config: m.config ?? old?.config ?? null, lastUsedAt: null, tokenCiphertext: await sealTokens(id, t),
      });
      return id;
    },
    replaceTokens: async (r, t) => {
      const row = [...rows.values()].find((x) => x.id === r.id)!;
      row.tokenCiphertext = await sealTokens(r.id, t);
      row.status = "connected";
    },
    setStatus: async (p, s: ConnectionStatus) => { rows.get(p)!.status = s; },
    remove: async (p) => rows.delete(p),
    touch: async (p) => { const r = rows.get(p); if (r) r.lastUsedAt = new Date(); },
    setConfig: async (p, c) => { const r = rows.get(p); if (r) r.config = JSON.parse(JSON.stringify(c)) as Record<string, unknown>; },
  };
  return {
    ...store,
    // D-rev13: like SELECT … FOR UPDATE: one locked section at a time.
    locked: (_p, fn) => {
      const next = lock.then(() => fn(store));
      lock = next.catch(() => undefined);
      return next;
    },
  };
}
