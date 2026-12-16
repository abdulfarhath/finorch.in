// D-cloudrun6: "stay signed in" storage. Sealed with the vault key (a local test key); the blob store is an in-memory stand-in for
// S3 (no cloud call).
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { keyProviderFromEnv } from "@orchesh/vault";
import { sealedStateStore, siteOf } from "./storage-state";

process.env.LOCAL_MASTER_KEY ??= randomBytes(32).toString("base64");

function memBlobs() {
  const m = new Map<string, Buffer>();
  return {
    m,
    put: async (k: string, b: Buffer) => void m.set(k, b),
    get: async (k: string) => {
      const b = m.get(k);
      if (!b) throw new Error("NoSuchKey");
      return b;
    },
    delete: async (k: string) => void m.delete(k),
  };
}

test("site of: a clean public host from what the user typed", () => {
  assert.equal(siteOf("https://www.Portal.example/login?x=1"), "portal.example");
  assert.equal(siteOf("portal.example"), "portal.example");
  assert.equal(siteOf("sub.portal.example"), "sub.portal.example");
  assert.equal(siteOf("localhost"), null);
  assert.equal(siteOf("10.0.0.5"), null);
  assert.equal(siteOf("intranet.internal"), null);
  assert.equal(siteOf(""), null);
  assert.equal(siteOf("not a site"), null);
});

// state-sealed
test("state store: sealed at rest, opens only for the same user and site, keeps only that site's cookies; forget deletes it", async () => {
  const blobs = memBlobs();
  const st = sealedStateStore({ kp: keyProviderFromEnv(), blobs });
  await st.save("user-a", "portal.example", [
    { name: "sid", value: "secret-value-1", domain: ".portal.example", path: "/", secure: true },
    { name: "x", value: "other", domain: "tracker.example", path: "/" },
  ]);
  assert.equal(blobs.m.size, 1);
  const [key, body] = [...blobs.m.entries()][0]!;
  assert.ok(key.startsWith("browser-state/user-a/") && !key.includes("portal"), "the key names no site");
  assert.ok(!body.toString().includes("secret-value-1"), "no cookie value in clear at rest");
  assert.deepEqual((await st.load("user-a", ["portal.example"])).map((c) => c.name), ["sid"], "only the site's own cookie was kept");
  assert.deepEqual(await st.load("user-a", ["bank.example"]), [], "a site with nothing kept gives nothing");
  // The same blob under another user does not open (the user and the site are in the sealed data's additional data).
  blobs.m.set(key.replace("user-a", "user-b"), body);
  assert.deepEqual(await st.load("user-b", ["portal.example"]), []);
  await st.forget("user-a", "portal.example");
  assert.deepEqual(await st.load("user-a", ["portal.example"]), []);
  // Saving nothing (signed out) forgets the site too.
  await st.save("user-a", "portal.example", [{ name: "sid", value: "v", domain: "portal.example", path: "/" }]);
  await st.save("user-a", "portal.example", []);
  assert.equal([...blobs.m.keys()].filter((k) => k.startsWith("browser-state/user-a/")).length, 0);
});
