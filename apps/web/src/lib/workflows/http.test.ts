/** Refusals before any request (no database): the fake transport must see ZERO calls. The ask-once path: bench/scenarios/workflow-send.bench.ts. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Tx } from "@orchesh/db";
import type { WorkflowBlock } from "@orchesh/shared";
import { drizzle } from "drizzle-orm/pg-proxy";
import { makeHttpExecutor, normalizeAllowedHost, allowedHosts } from "./http";
import type { HttpTransport, WorkflowCtx, WorkflowScope } from "./types";

type HttpBlock = Extract<WorkflowBlock, { kind: "http" }>;
const tx = {} as Tx;
const ctx: WorkflowCtx = { userId: "u", workflowId: "w", workflowRunId: "r", sessionId: "s", chatId: null, free: true };
const scope: WorkflowScope = { async get(n) { return n === "session.pan" ? "ABCDE1234F" : null; }, async put() {}, async file() { return null; } };

function setup(hosts: string[], ips: string[] = ["93.184.216.34"]) {
  const calls: unknown[] = [];
  const transport: HttpTransport = { async request(o) { calls.push(o); return { status: 200 }; } };
  return { calls, ex: makeHttpExecutor({ transport, allowed: async () => hosts, resolve: async () => ips }) };
}
const block = (url: string, body: Record<string, string> = {}): HttpBlock => ({ id: "b1", label: "Ping", onFail: "stop", inputs: {}, kind: "http", url, method: "POST", body });

test("refused before any request: not allowed, http, private, credentials, missing value, secret", async () => {
  const cases: [string, string[], string[], Record<string, string>, RegExp][] = [
    ["https://hooks.example.com/x", [], ["93.184.216.34"], {}, /not on your allowed list/],
    ["http://hooks.example.com/x", ["hooks.example.com"], ["93.184.216.34"], {}, /https/],
    ["https://hooks.example.com/x", ["hooks.example.com"], ["10.0.0.9"], {}, /private network/],
    ["https://hooks.example.com/x", ["hooks.example.com"], ["::ffff:127.0.0.1"], {}, /private network/],
    ["https://169.254.169.254/latest", ["169.254.169.254"], [], {}, /private network/],
    ["https://u:p@hooks.example.com/x", ["hooks.example.com"], ["93.184.216.34"], {}, /user name or password/],
    ["https://hooks.example.com/x", ["hooks.example.com"], ["93.184.216.34"], { a: "session.nothing" }, /session\.nothing/],
    ["https://hooks.example.com/x", ["hooks.example.com"], ["93.184.216.34"], { a: "session.password_gst" }, /secret/],
  ];
  for (const [url, hosts, ips, body, want] of cases) {
    const { ex, calls } = setup(hosts, ips);
    const r = await ex.run(tx, ctx, block(url, body), scope);
    assert.equal(r.kind, "ended", url);
    assert.equal(r.kind === "ended" && r.outcome, "failed", url);
    assert.match(r.kind === "ended" ? (r.note ?? "") : "", want, url);
    assert.equal(calls.length, 0, `${url}: no request`);
  }
});

test("normalizeAllowedHost", () => {
  assert.equal(normalizeAllowedHost("Hooks.Example.com"), "hooks.example.com");
  assert.equal(normalizeAllowedHost("https://hooks.example.com:443/path"), "hooks.example.com");
  assert.equal(normalizeAllowedHost("hooks.example.com:8443"), "hooks.example.com:8443");
  for (const bad of ["127.0.0.1", "localhost", "a b", "", "hooks", "http://", "-x.example.com"]) assert.equal(normalizeAllowedHost(bad), null, bad);
});

test("allowedHosts asks for the caller's own rows by user id, not by RLS alone (L8)", async () => {
  const seen: string[] = [];
  const db = drizzle(async (sql, params) => { seen.push(`${sql} ${JSON.stringify(params)}`); return { rows: [] }; });
  await allowedHosts(db as unknown as Tx, "0190a000-0000-7000-8000-000000000001");
  assert.match(seen[0]!, /"user_id" = \$1/);
  assert.match(seen[0]!, /0190a000-0000-7000-8000-000000000001/);
});
