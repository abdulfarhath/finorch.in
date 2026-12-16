// D-cloudrun6: the account's "Where tasks run" replaces the browser key `finorch.where`, which moves in once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadDefaultWhereWith } from "./where";

function rig(account: { defaultWhere: string; chosen: boolean }, old: string | null) {
  const posts: unknown[] = [];
  const store = new Map<string, string>(old ? [["finorch.where", old]] : []);
  const fetchFn = (async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const b = JSON.parse(String(init.body)) as { where: string };
      posts.push(b);
      if (!account.chosen) Object.assign(account, { defaultWhere: b.where, chosen: true });
      return new Response(JSON.stringify({ defaultWhere: account.defaultWhere }));
    }
    return new Response(JSON.stringify(account));
  }) as typeof fetch;
  return { d: { fetch: fetchFn, storage: { getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => void store.delete(k) } }, posts, store };
}

test("where: the account's choice; ask by default", async () => {
  assert.equal(await loadDefaultWhereWith(rig({ defaultWhere: "ask", chosen: false }, null).d), "ask");
  assert.equal(await loadDefaultWhereWith(rig({ defaultWhere: "server", chosen: true }, null).d), "server");
});

test("where: the old browser key moves into an account that has not chosen, once, and is removed", async () => {
  const r = rig({ defaultWhere: "ask", chosen: false }, "server");
  assert.equal(await loadDefaultWhereWith(r.d), "server");
  assert.deepEqual(r.posts, [{ where: "server", from: "browser" }]);
  assert.equal(r.store.has("finorch.where"), false);
  assert.equal(await loadDefaultWhereWith(r.d), "server");
  assert.equal(r.posts.length, 1, "moved once");
});

test("where: a choice saved in Settings is never overwritten by the old key (which is dropped)", async () => {
  const r = rig({ defaultWhere: "local", chosen: true }, "server");
  assert.equal(await loadDefaultWhereWith(r.d), "local");
  assert.deepEqual(r.posts, []);
  assert.equal(r.store.has("finorch.where"), false);
});
