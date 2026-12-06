/**
 * U6 + U9 audit (D-166): /library and the /skills list are gone. Old links land on the Agents chart. The skill pages
 * (/skills/<id>, its history and export) stay, so only the exact /skills path redirects.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import config from "../next.config";

test("/library and /skills redirect to /agents (not permanent: the words may come back)", async () => {
  const list = (await config.redirects?.()) ?? [];
  const to = (src: string) => list.find((r) => r.source === src);
  assert.equal(to("/library")?.destination, "/agents");
  assert.equal(to("/skills")?.destination, "/agents");
  for (const r of list) assert.equal(r.permanent, false);
  assert.ok(!list.some((r) => r.source.startsWith("/skills/")), "the skill pages stay");
});
