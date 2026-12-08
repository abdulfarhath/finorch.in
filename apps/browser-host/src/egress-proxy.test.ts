import assert from "node:assert/strict";
import { createServer } from "node:http";
import { connect } from "node:net";
import { test } from "node:test";
import { startEgressProxy } from "./egress-proxy.ts";

/** Send raw bytes to the proxy, return what comes back first. */
const raw = (port: number, data: string): Promise<string> =>
  new Promise((res) => {
    const c = connect(port, "127.0.0.1", () => c.write(data));
    let out = "";
    c.on("data", (d) => {
      out += d;
      if (out.includes("\r\n\r\n") || out.length > 100) c.destroy();
    });
    c.on("close", () => res(out));
    c.on("error", () => res(out));
  });

// egress-checks-connected-ip
test("egress proxy: CONNECT and plain http to a private address are refused, also when a NAME resolves to one (rebinding); public names go to the resolved address", async () => {
  const target = createServer((_q, r) => r.end("secret"));
  await new Promise<void>((r) => target.listen(0, "127.0.0.1", r));
  const tport = (target.address() as { port: number }).port;
  const resolve = async (h: string) => (h === "rebind.example" ? ["127.0.0.1"] : h === "mixed.example" ? ["93.184.216.34", "10.0.0.1"] : ["127.0.0.1"]); // "public" names resolve to the local target in this test
  const strict = await startEgressProxy({ resolve });
  const open = await startEgressProxy({ resolve, allowPrivate: true });
  const pport = (p: { url: string }) => Number(new URL(p.url).port);
  try {
    assert.match(await raw(pport(strict), `CONNECT 127.0.0.1:${tport} HTTP/1.1\r\nHost: x\r\n\r\n`), /^HTTP\/1.1 403/, "literal private IP");
    assert.match(await raw(pport(strict), `CONNECT [::1]:${tport} HTTP/1.1\r\nHost: x\r\n\r\n`), /^HTTP\/1.1 403/, "ipv6 loopback");
    assert.match(await raw(pport(strict), `CONNECT 169.254.169.254:80 HTTP/1.1\r\nHost: x\r\n\r\n`), /^HTTP\/1.1 403/, "metadata");
    assert.match(await raw(pport(strict), `CONNECT rebind.example:${tport} HTTP/1.1\r\nHost: x\r\n\r\n`), /^HTTP\/1.1 403/, "a name that resolves private (WebSocket / https path)");
    assert.match(await raw(pport(strict), `CONNECT mixed.example:${tport} HTTP/1.1\r\nHost: x\r\n\r\n`), /^HTTP\/1.1 403/, "one private answer refuses the name");
    assert.match(await raw(pport(strict), `GET http://rebind.example:${tport}/ HTTP/1.1\r\nHost: rebind.example\r\n\r\n`), /^HTTP\/1.1 403/, "plain http to a name that resolves private");
    assert.match(await raw(pport(strict), `GET http://127.0.0.1:${tport}/ HTTP/1.1\r\nHost: x\r\n\r\n`), /^HTTP\/1.1 403/, "plain http to a private literal");
    // with the dev flag the same name connects: it is the CHECK that refused above
    assert.match(await raw(pport(open), `CONNECT rebind.example:${tport} HTTP/1.1\r\nHost: x\r\n\r\n`), /^HTTP\/1.1 200/);
    const got = await raw(pport(open), `GET http://rebind.example:${tport}/ HTTP/1.1\r\nHost: rebind.example\r\nConnection: close\r\n\r\n`);
    assert.match(got, /^HTTP\/1.1 200/);
  } finally {
    await strict.close();
    await open.close();
    target.closeAllConnections();
    target.close();
  }
});
