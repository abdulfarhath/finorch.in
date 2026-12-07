/**
 * EXT: startGateway runs the end-card catch-up at server start (`later(catchUpExtendCards)`). The bench calls
 * catchUpExtendCards by hand, so it could not see that line go. This starts the REAL gateway with a recording database
 * behind the jobs pool: the catch-up's query (done extend runs with a draft nobody decided on) must be sent.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";
import * as schema from "../../../../../packages/db/src/schema.ts";

process.env.JOBS_DATABASE_URL ??= "postgres://fake:fake@localhost:1/fake";
process.env.APP_DATABASE_URL ??= "postgres://fake:fake@localhost:1/fake";
const seen: string[] = [];
const fake = drizzle(async (q) => { seen.push(q); return { rows: [] }; }, { schema });
(globalThis as unknown as { orcheshPools: unknown }).orcheshPools = { JOBS_DATABASE_URL: fake, APP_DATABASE_URL: fake };

test("startGateway starts the extend end-card catch-up (lost cards after a restart)", async () => {
  const { startGateway } = await import("./gateway.ts");
  const { laterIdle } = await import("../later.ts");
  startGateway({ on() {}, handleUpgrade() {} } as never);
  await laterIdle();
  assert.ok(seen.some((q) => /'extend'/.test(q) && /'draft'/.test(q) && /'decided'/.test(q)), `the catch-up query was not sent (saw ${seen.length} statements)`);
});
