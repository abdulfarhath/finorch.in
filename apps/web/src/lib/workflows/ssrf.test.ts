import assert from "node:assert/strict";
import { test } from "node:test";
import { checkUrl, isBlockedIp } from "./ssrf";

test("blocked addresses: IPv4 ranges", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1", "192.0.2.1"]) {
    assert.equal(isBlockedIp(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.63.0.1", "93.184.216.34"]) assert.equal(isBlockedIp(ip), false, ip);
});

test("blocked addresses: IPv6, every spelling of mapped / embedded IPv4", () => {
  for (const ip of ["::1", "::", "::ffff:127.0.0.1", "::ffff:7f00:1", "0:0:0:0:0:ffff:7f00:1", "::ffff:10.0.0.1", "::ffff:a9fe:a9fe", "fe80::1", "fc00::1", "fd00:ec2::254",
    "ff02::1", "64:ff9b::7f00:1", "2002:7f00:1::1", "2001:db8::1", "fec0::1", "::127.0.0.1"]) {
    assert.equal(isBlockedIp(ip), true, ip);
  }
  for (const ip of ["2606:4700:4700::1111", "2001:4860:4860::8888", "::ffff:8.8.8.8", "64:ff9b::808:808"]) assert.equal(isBlockedIp(ip), false, ip);
  assert.equal(isBlockedIp("not an ip"), true);
});

test("blocked addresses: IPv4-translated (::ffff:0:a.b.c.d) and the NAT64 local-use prefix 64:ff9b:1::/48 (L4)", () => {
  for (const ip of ["::ffff:0:127.0.0.1", "::ffff:0:7f00:1", "0:0:0:0:ffff:0:a00:1", "64:ff9b:1::1", "64:ff9b:1:2:3:4:5:6", "64:ff9b:1::7f00:1", "64:ff9b:0:1::1"]) {
    assert.equal(isBlockedIp(ip), true, ip);
  }
  assert.equal(isBlockedIp("::ffff:0:8.8.8.8"), false, "a public IPv4 inside stays reachable");
});

const pub = async () => ["93.184.216.34"];

test("checkUrl: allowed public host is pinned to its address", async () => {
  const r = await checkUrl("https://hooks.example.com/a/b?x=1", { allowedHosts: ["hooks.example.com"], resolve: pub });
  assert.deepEqual(r.ok && r.ip, "93.184.216.34");
});

test("checkUrl: refusals", async () => {
  const o = { allowedHosts: ["hooks.example.com", "127.0.0.1", "10.0.0.5", "[::1]", "::1", "evil.example.com", "h.example.com:8443"], resolve: pub };
  const why = async (u: string, opt: Parameters<typeof checkUrl>[1] = o) => { const r = await checkUrl(u, opt); return r.ok ? "ok" : r.why; };
  assert.equal(await why("http://hooks.example.com/"), "not_https");
  assert.equal(await why("https://u:p@hooks.example.com/"), "credentials");
  assert.equal(await why("not a url"), "bad_url");
  assert.equal(await why("https://other.example.com/"), "not_allowed");
  assert.equal(await why("https://hooks.example.com:8443/"), "not_allowed", "a port the entry does not name");
  assert.equal(await why("https://h.example.com:8443/"), "ok", "a port the entry names");
  assert.equal(await why("https://127.0.0.1/"), "private");
  assert.equal(await why("https://10.0.0.5/"), "private");
  assert.equal(await why("https://[::1]/"), "private");
  assert.equal(await why("https://evil.example.com/", { ...o, resolve: async () => ["93.184.216.34", "10.0.0.1"] }), "private", "any private answer refuses");
  assert.equal(await why("https://evil.example.com/", { ...o, resolve: async () => ["::ffff:127.0.0.1"] }), "private");
  assert.equal(await why("https://evil.example.com/", { ...o, resolve: async () => ["169.254.169.254"] }), "private");
  assert.equal(await why("https://evil.example.com/", { ...o, resolve: async () => { throw new Error("nxdomain"); } }), "no_address");
  assert.equal(await why("https://evil.example.com/", { ...o, resolve: async () => [] }), "no_address");
  assert.equal(await why("https://localhost/", { allowedHosts: ["localhost"], resolve: pub }), "private");
  assert.equal(await why("https://0x7f.1/", { allowedHosts: ["127.0.0.1"], resolve: pub }), "private", "the URL parser reads 0x7f.1 as 127.0.0.1");
});
