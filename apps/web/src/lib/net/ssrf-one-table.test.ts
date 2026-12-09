/** followups-lows (integ LOW 5): the three outbound guards share ONE range table (lib/net/ssrf.ts), so they cannot drift. */
import test from "node:test";
import assert from "node:assert/strict";
import { isBlockedIp as net } from "./ssrf";
import { isBlockedIp as workflows } from "../workflows/ssrf";
import { privateAddress as mcp } from "../connections/mcp";

const PUBLIC = ["8.8.8.8", "1.1.1.1", "2606:4700::1111"];
// the one deliberate difference: the HTTP block reads the IPv4 inside a mapped address; the others refuse the whole form
const MAPPED_PUBLIC = "::ffff:8.8.8.8";
const BLOCKED = [
  "10.0.0.1", "127.0.0.1", "169.254.169.254", "100.64.0.1", "192.0.0.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
  "::1", "::", "::ffff:7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:db8::1", "fd00:ec2::254",
  "fe80::1", "ff02::1", "100::1", "2001::1", "192.88.99.1", "198.51.100.1", "fec0::1", "not-an-ip",
];

for (const [name, fn] of [["net", net], ["workflows", workflows], ["mcp", mcp]] as const) {
  test(`one range table: ${name} refuses every private / reserved address`, () => {
    for (const a of BLOCKED) assert.equal(fn(a), true, `${name} must refuse ${a}`);
  });
  test(`one range table: ${name} lets public addresses through`, () => {
    for (const a of PUBLIC) assert.equal(fn(a), false, `${name} must allow ${a}`);
  });
}

test("one range table: a public NAT64 address is read by its IPv4 inside, except in the MCP guard (refused whole)", () => {
  assert.equal(net("64:ff9b::808:808"), false);
  assert.equal(workflows("64:ff9b::808:808"), false);
  assert.equal(mcp("64:ff9b::808:808"), true);
  assert.equal(net("64:ff9b:0:1::1"), true);
});

test("one range table: only the HTTP block reads the IPv4 inside a mapped address", () => {
  assert.equal(workflows(MAPPED_PUBLIC), false);
  assert.equal(net(MAPPED_PUBLIC), true);
  assert.equal(mcp(MAPPED_PUBLIC), true);
});
