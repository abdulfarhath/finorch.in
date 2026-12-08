import assert from "node:assert/strict";
import { createServer } from "node:http";
import { connect } from "node:net";
import { test } from "node:test";
import { extraPortsFromEnv, startEgressProxy } from "./egress-proxy.ts";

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
  const strict = await startEgressProxy({ resolve, extraPorts: [tport] });
  const open = await startEgressProxy({ resolve, allowPrivate: true, extraPorts: [tport] });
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

// egress-bad-port
test("egress proxy: a bad port gives 400/403 and the process lives; port 25 is refused; 443 and 80 are allowed", async () => {
  const p = await startEgressProxy({ allowPrivate: true, resolve: async () => ["127.0.0.1"] });
  const port = Number(new URL(p.url).port);
  try {
    for (const bad of ["99999", "0", "65536", "-1", "abc", "1234567"]) {
      assert.match(await raw(port, `CONNECT example.com:${bad} HTTP/1.1\r\nHost: x\r\n\r\n`), /^HTTP\/1.1 (400|403)/, `CONNECT :${bad}`);
    }
    assert.match(await raw(port, "CONNECT example.com HTTP/1.1\r\nHost: x\r\n\r\n"), /^HTTP\/1.1 400/, "no port");
    assert.match(await raw(port, "CONNECT example.com:25 HTTP/1.1\r\nHost: x\r\n\r\n"), /^HTTP\/1.1 403/, "smtp");
    assert.match(await raw(port, "CONNECT example.com:5432 HTTP/1.1\r\nHost: x\r\n\r\n"), /^HTTP\/1.1 403/, "postgres");
    assert.match(await raw(port, "GET http://example.com:8080/ HTTP/1.1\r\nHost: x\r\n\r\n"), /^HTTP\/1.1 403/, "plain http on another port");
    assert.match(await raw(port, "GET http://example.com:99999/ HTTP/1.1\r\nHost: x\r\n\r\n"), /^HTTP\/1.1 (400|403)/, "plain http bad port");
    assert.match(await raw(port, "GET nonsense HTTP/1.1\r\nHost: x\r\n\r\n"), /^HTTP\/1.1 400/);
    // 443 is let through the port rule (nothing listens on 127.0.0.1:443 here, so the answer is 502, NOT 403)
    assert.match(await raw(port, "CONNECT example.com:443 HTTP/1.1\r\nHost: x\r\n\r\n"), /^HTTP\/1.1 502/, "443 passes the port rule");
    assert.match(await raw(port, "GET http://example.com:80/ HTTP/1.1\r\nHost: x\r\n\r\n"), /^HTTP\/1.1 502/, "80 passes the port rule");
    assert.match(await raw(port, "CONNECT example.com:9 HTTP/1.1\r\nHost: x\r\n\r\n"), /^HTTP\/1.1 403/, "this very process is still answering");
  } finally {
    await p.close();
  }
});

test("egress proxy: EGRESS_EXTRA_PORTS opens a port; the connection cap closes the extra socket; an idle tunnel is closed", async () => {
  assert.deepEqual(extraPortsFromEnv({ EGRESS_EXTRA_PORTS: "8443, 99999,x,25" }), [8443, 25]);
  assert.deepEqual(extraPortsFromEnv({}), []);
  const echo = createServer((_q, r) => r.end("x"));
  await new Promise<void>((r) => echo.listen(0, "127.0.0.1", r));
  const eport = (echo.address() as { port: number }).port;
  const p = await startEgressProxy({ allowPrivate: true, resolve: async () => ["127.0.0.1"], extraPorts: [eport], idleMs: 60, maxConns: 3 });
  const port = Number(new URL(p.url).port);
  try {
    assert.match(await raw(port, `CONNECT 127.0.0.1:${eport} HTTP/1.1\r\nHost: x\r\n\r\n`), /^HTTP\/1.1 200/);
    // idle: a tunnel with no traffic is closed by the proxy
    const closedAfterIdle = await new Promise<boolean>((res) => {
      const c = connect(port, "127.0.0.1", () => c.write(`CONNECT 127.0.0.1:${eport} HTTP/1.1\r\nHost: x\r\n\r\n`));
      const t = setTimeout(() => (c.destroy(), res(false)), 1500);
      c.on("close", () => (clearTimeout(t), res(true)));
      c.on("data", () => undefined);
    });
    assert.equal(closedAfterIdle, true, "idle tunnel closed");
    // cap: hold 3 sockets open, the 4th is dropped at once
    const held = await Promise.all([1, 2, 3].map(() => new Promise<import("node:net").Socket>((res) => { const c = connect(port, "127.0.0.1", () => res(c)); c.on("error", () => undefined); })));
    const fourth = await new Promise<string>((res) => {
      const c = connect(port, "127.0.0.1");
      c.on("close", () => res("closed"));
      c.on("error", () => res("closed"));
      setTimeout(() => (c.destroy(), res("open")), 800);
    });
    assert.equal(fourth, "closed", "over the cap");
    held.forEach((c) => c.destroy());
  } finally {
    await p.close();
    echo.closeAllConnections();
    echo.close();
  }
});
