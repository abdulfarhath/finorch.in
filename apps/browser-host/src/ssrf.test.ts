import assert from "node:assert/strict";
import { test } from "node:test";
import { blockedUrl, isBlockedIp } from "./ssrf.ts";

// ssrf-block-list
test("ssrf: private, loopback, link-local and metadata addresses are blocked; public ones are not", async () => {
  for (const ip of ["10.0.0.5", "10.255.255.255", "172.16.0.1", "172.31.255.255", "192.168.1.1", "127.0.0.1", "127.8.8.8", "169.254.169.254", "169.254.170.2", "0.0.0.0", "100.64.0.1", "224.0.0.1", "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "ff02::1", "not-an-ip",
    "::7f00:1", "::127.0.0.1", "::10.0.0.1", "::8.8.8.8", "0:0:0:0:0:0:0:2", "64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe", "64:ff9b:1::1", "2002:7f00:1::", "2002:808:808::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "::ffff:0:7f00:1", "::ffff:0:10.0.0.1", "::ffff:a9fe:a9fe", "0:0:0:0:0:ffff:7f00:1", "fe80::1%eth0"]) {
    assert.equal(isBlockedIp(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "172.15.0.1", "172.32.0.1", "192.169.0.1", "1.1.1.1", "2606:4700::1111", "100.63.0.1", "::ffff:8.8.8.8", "::ffff:0808:0808", "::ffff:0:8.8.8.8", "2a00:1450::1"]) assert.equal(isBlockedIp(ip), false, ip);
});

test("ssrf: URLs. Literal IPs in every spelling, local names, odd schemes and names that RESOLVE private are blocked", async () => {
  const dns = async (h: string) => (h === "rebind.example" ? ["10.1.2.3"] : h === "mixed.example" ? ["8.8.8.8", "169.254.169.254"] : h === "gone.example" ? Promise.reject(new Error("ENOTFOUND")) : ["93.184.216.34"]);
  const b = (u: string) => blockedUrl(u, dns);
  for (const u of ["http://127.0.0.1:3100/", "http://localhost/", "http://a.localhost/", "http://2130706433/", "http://0x7f.1/", "http://0177.0.0.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://169.254.169.254/latest/meta-data", "http://10.0.0.1/", "http://metadata.google.internal/", "file:///etc/passwd", "ftp://x/", "chrome://settings", "http://rebind.example/", "http://mixed.example/", "ws://192.168.0.1/", "not a url"]) assert.equal(await b(u), true, u);
  for (const u of ["https://example.com/", "http://8.8.8.8/", "wss://portal.example/x", "data:text/plain,hi", "about:blank", "blob:https://example.com/x", "http://gone.example/"]) assert.equal(await b(u), false, u);
});
