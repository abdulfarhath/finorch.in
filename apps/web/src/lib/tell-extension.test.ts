// A4: the app's extension status dot reads the extension's `status` reply: a reply without a protocol (a build from
// before A4) or with another protocol is "outdated" (red, the out-of-date line); the app's own protocol is fine.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { EXT_OUTDATED_LINE, PROTOCOL_VERSION } from "@orchesh/shared";
import { ensurePaired, EXT_LINK_TERMS } from "./tell-extension";

const reply = (r: unknown) => {
  (globalThis as Record<string, unknown>).chrome = { runtime: { sendMessage: async () => r } };
};
afterEach(() => {
  delete (globalThis as Record<string, unknown>).chrome;
});

test("extension status: no protocol is out of date", async () => {
  reply({ paired: true, version: "0.1.0" });
  const r = await ensurePaired("abc", true);
  assert.deepEqual(r, { paired: false, tried: false, said: EXT_OUTDATED_LINE });
  assert.equal(EXT_LINK_TERMS.outdated, EXT_OUTDATED_LINE);
});

test("extension status: another protocol is out of date", async () => {
  reply({ paired: true, version: "0.1.0", protocol: PROTOCOL_VERSION + 1 });
  assert.equal((await ensurePaired("abc", true)).said, EXT_OUTDATED_LINE);
});

test("extension status: the app's protocol is connected", async () => {
  reply({ paired: true, version: "0.1.0", protocol: PROTOCOL_VERSION });
  assert.deepEqual(await ensurePaired("abc", true), { paired: true, tried: false, said: EXT_LINK_TERMS.connected });
});
