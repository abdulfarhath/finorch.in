/** #15 (d): the OpenAPI 3.1 document is generated from the zod contract and covers every /api/v1 route file. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { openApiDocument } from "./openapi";

const V1 = new URL("../../app/api/v1/", import.meta.url).pathname;

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? routeFiles(p) : n === "route.ts" ? [p] : [];
  });
}

test("openapi-3.1-from-zod: every route file has its operation, every $ref resolves", () => {
  const doc = openApiDocument();
  assert.equal(doc.openapi, "3.1.0");
  const paths = doc.paths as Record<string, Record<string, unknown>>;
  for (const f of routeFiles(V1)) {
    const rel = `/${relative(V1, f)}`.replace(/\/route\.ts$/, "").replace(/\[(\w+)\]/g, "{$1}");
    if (rel === "/openapi.json") continue;
    const src = readFileSync(f, "utf8");
    for (const m of ["GET", "POST"]) {
      if (new RegExp(`as ${m}\\b`).test(src)) assert.ok(paths[rel]?.[m.toLowerCase()], `${m} ${rel} is in the document`);
    }
  }
  const json = JSON.stringify(doc);
  for (const [, id] of json.matchAll(/"#\/components\/schemas\/(\w+)"/g)) assert.ok(id && (doc.components.schemas as Record<string, unknown>)[id], `$ref ${id} resolves`);
});

test("the document follows the contract: RunStart values, Run status enum, the error codes", () => {
  const s = openApiDocument().components.schemas as Record<string, { properties?: Record<string, { enum?: string[]; $ref?: string }> }>;
  assert.ok(s.RunStart?.properties?.values, "RunStart has values");
  assert.ok(s.RunStart?.properties?.skill_id && s.RunStart?.properties?.workflow_id);
  assert.deepEqual(s.Run?.properties?.status?.enum, ["queued", "running", "needs_owner", "paused", "done", "failed", "canceled"]);
  const err = JSON.stringify(s.Error);
  for (const c of ["forbidden_scope", "idempotency_key_reused", "rate_limited"]) assert.ok(err.includes(c), c);
});

test("the SDK mirrors the contract's run statuses and scopes", () => {
  const sdk = readFileSync(new URL("../../../../../packages/sdk/src/types.ts", import.meta.url), "utf8");
  for (const s of ["queued", "running", "needs_owner", "paused", "done", "failed", "canceled", "runs:read", "runs:write", "skills:read", "workflows:run", "files:read"]) {
    assert.ok(sdk.includes(`"${s}"`), `the SDK names ${s}`);
  }
});
