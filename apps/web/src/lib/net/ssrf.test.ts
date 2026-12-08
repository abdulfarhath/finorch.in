import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { checkOutboundUrl, isBlockedIp, pinnedLookup, safePost } from "./ssrf";

const pub = async () => ["93.184.216.34"];

test("webhook-ssrf-refused", async () => {
  const bad: [string, (h: string) => Promise<string[]>][] = [
    ["http://127.0.0.1", pub],
    ["http://169.254.169.254/latest", pub],
    ["https://10.0.0.5", pub],
    ["https://[::1]", pub],
    ["https://[::ffff:127.0.0.1]", pub],
    ["https://localhost", pub],
    ["https://x.internal", pub],
    ["https://hooks.example.com/x", async () => ["10.1.2.3"]],
    ["https://hooks.example.com/x", async () => ["93.184.216.34", "10.1.2.3"]],
    ["https://hooks.example.com/x", async () => { throw new Error("nxdomain"); }],
    ["https://hooks.example.com/x", async () => []],
    ["https://user:pw@example.com/x", pub],
    ["https://example.com:22/x", pub],
    ["http://example.com/x", pub],
    ["https://intranet/x", pub],
    ["https://[fec0::1]", pub],
    ["https://[2001::1]", pub],
    ["https://[2001:0:4136:e378:8000:63bf:3fff:fdd2]", pub],
    ["https://[::ffff:0:8.8.8.8]", pub],
    ["https://192.88.99.1", pub],
    ["https://0.1.2.3", pub],
    ["https://0x7f.1", pub],
    ["https://017700000001", pub],
    ["https://2130706433", pub],
    ["https://0x7f000001", pub],
    ["https://127.1", pub],
    ["https://0xdead.beef", pub],
    ["https://" + "a".repeat(2100) + ".com", pub],
  ];
  for (const [u, resolve] of bad) {
    const r = await checkOutboundUrl(u, { resolve });
    assert.equal(r.ok, false, u);
  }
  const ok = await checkOutboundUrl("https://example.com", { resolve: pub });
  assert.equal(ok.ok, true);
  assert.equal((await checkOutboundUrl("http://example.com:8080/x", { resolve: pub, allowHttp: true })).ok, true);
  // Review r2 LOW-7: names made only of hex letters on a letter top-level part are real names; numeric-looking hosts are not.
  for (const h of ["cafe.de", "ace.ca", "bad.cc"]) assert.equal((await checkOutboundUrl(`https://${h}/x`, { resolve: pub })).ok, true, h);
  for (const h of ["0x7f.example.com", "dead.beef.1"]) assert.equal((await checkOutboundUrl(`https://${h}/x`, { resolve: pub })).ok, false, h);
  // rebind between check and connect
  const lk = pinnedLookup(async () => ["127.0.0.1"]);
  const err = await new Promise<NodeJS.ErrnoException | null>((res) => lk("example.com", { all: true }, (e: NodeJS.ErrnoException | null) => res(e)));
  assert.equal(err?.code, "ESSRF");
  const good = await new Promise<unknown>((res) => pinnedLookup(pub)("example.com", {}, (e, a) => res(e ?? a)));
  assert.equal(good, "93.184.216.34");
});

test("isBlockedIp ranges", () => {
  for (const ip of [
    "0.0.0.0", "10.1.1.1", "127.0.0.1", "100.64.0.1", "169.254.169.254", "172.16.0.1", "192.168.1.1", "192.0.0.5",
    "192.0.2.1", "198.18.0.1", "198.51.100.7", "203.0.113.9", "224.0.0.1", "240.0.0.1", "255.255.255.255",
    "::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:8.8.8.8", "::10.0.0.1", "::8.8.8.8", "64:ff9b::a00:1",
    "64:ff9b::7f00:1", "2001:db8::1", "2002:a00:1::1", "2002:7f00:1::", "fc00::1", "fd12::1", "fe80::1", "ff02::1", "nope",
    "fec0::1", "feff::1", "192.88.99.1", "2001::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "::ffff:0:8.8.8.8", "::ffff:0:7f00:1",
    "0.1.2.3", "0x7f.1", "017700000001", "2130706433", "127.1", "08.8.8.8", "010.0.0.1", "1.2.3", "256.1.1.1",
  ]) assert.equal(isBlockedIp(ip), true, ip);
  for (const ip of ["8.8.8.8", "192.88.98.1", "2001:4860:4860::8888", "93.184.216.34", "172.32.0.1", "2606:2800:220:1:248:1893:25c8:1946", "64:ff9b::808:808", "2002:808:808::1"])
    assert.equal(isBlockedIp(ip), false, ip);
});

function fakeTransport(status: number, onOpts?: (o: unknown) => void, hang = false) {
  return ((opts: unknown, cb: (res: unknown) => void) => {
    onOpts?.(opts);
    const req = Object.assign(new EventEmitter(), {
      end() {
        if (hang) return;
        const res = Object.assign(new EventEmitter(), { statusCode: status, destroy() {} });
        cb(res);
        res.emit("data", Buffer.from("ok"));
        res.emit("end");
      },
      destroy() {},
    });
    return req;
  }) as never;
}

test("safePost: status, no redirect follow, refusal, timeout", async () => {
  let seen: { lookup?: unknown; method?: string } = {};
  const r = await safePost("https://example.com/h", { body: "{}", resolve: pub, transport: fakeTransport(204, (o) => (seen = o as never)) });
  assert.deepEqual(r, { status: 204 });
  assert.equal(seen.method, "POST");
  assert.equal(typeof seen.lookup, "function");
  assert.deepEqual(await safePost("https://example.com/h", { body: "{}", resolve: pub, transport: fakeTransport(302) }), { status: 302 });
  const refused = await safePost("https://127.0.0.1/h", { body: "{}", transport: fakeTransport(200) });
  assert.ok("error" in refused);
  const t = await safePost("https://example.com/h", { body: "{}", resolve: pub, timeoutMs: 20, transport: fakeTransport(200, undefined, true) });
  assert.deepEqual(t, { error: "timeout" });
});
