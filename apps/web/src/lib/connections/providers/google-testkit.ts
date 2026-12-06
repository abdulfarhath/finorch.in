/**
 * Tests only (D-161): a fake chat session for one Google connector, driven by the copied firm-os `stubFetch`
 * (../fake-fetch.ts). Values and files live in maps; the token is fixed; send calls wait in `madeCalls` until
 * `approve`. `blind(bits)` checks that nothing the brain sees holds one of `bits` (R2/R3).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { stubFetch, type Route } from "../fake-fetch";
import { providerById, toolsFor } from "../registry";
import { runApproved, useConnector, type AvailableTool, type ConnectorDeps, type ConnectorOutcome } from "../run-tool";
import type { ConnStore } from "../tokens";
import "./index";

export const FAKE_TOKEN = "ya29.fake-access-token-Kp42";

/** A route that answers only calls carrying the fake token (others get 401, like Google). */
export const withToken = (route: Route): Route => (c) =>
  c.headers.get("authorization") === `Bearer ${FAKE_TOKEN}` ? route(c) : new Response("{}", { status: 401 });

export function googleSession(provider: string, ...routes: Route[]) {
  const g = stubFetch(...routes.map(withToken));
  const values = new Map<string, { label: string; value: string }>();
  const madeCalls: { tool: string; input: unknown; stamps: Record<string, string> }[] = [];
  const p = providerById(provider)!;
  const conn = { touch: async () => undefined, setStatus: async () => undefined } as unknown as ConnStore;
  const deps: ConnectorDeps = {
    store: conn, userId: "u1", sessionId: "s1", chatId: "c1",
    available: async (): Promise<AvailableTool[]> => toolsFor([provider]).map((tool) => ({ tool, provider, app: p.name!, apiHosts: p.apiHosts ?? [] })),
    putValue: async (name, label, value) => { values.set(name, { label, value }); return name; },
    getValue: async (name) => values.get(name)?.value ?? null,
    stamps: async (names) => new Map(names.filter((n) => values.has(n)).map((n) => [n, { label: values.get(n)!.label, stamp: createHash("sha256").update(values.get(n)!.value).digest("hex") }])),
    createCall: async (tool, input, stamps) => { madeCalls.push({ tool, input, stamps }); return `call-${madeCalls.length}`; },
    token: async () => FAKE_TOKEN,
    fetch: g.fetch,
  };
  const outs: ConnectorOutcome[] = [];
  const use = async (tool: string, input: unknown) => { const r = await useConnector(deps, { tool, input }); outs.push(r); return r; };
  const approve = async (i = madeCalls.length - 1) => { const r = await runApproved(deps, madeCalls[i]!); outs.push(r); return r; };
  const blind = (bits: readonly string[]) => {
    const brain = JSON.stringify(outs.map((o) => (o.ok ? { summary: o.summary, stored: o.stored, card: o.asked ? null : o.card } : o)));
    for (const bit of [...bits, FAKE_TOKEN]) assert.ok(!brain.includes(bit), `no "${bit}" in what the brain sees`);
  };
  return { calls: g.calls, values, madeCalls, deps, use, approve, blind };
}

export const summaryOf = (r: ConnectorOutcome) => (r.ok ? r.summary : r.note);
