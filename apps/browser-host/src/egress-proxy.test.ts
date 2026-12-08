import assert from "node:assert/strict";
import { createServer } from "node:http";
import { type Socket, connect } from "node:net";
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

// egress-crash-paths
test("egress proxy: a malformed request line, a header flood and half-open CONNECTs never crash it; it keeps answering", async () => {
  const p = await startEgressProxy({ allowPrivate: true, resolve: async () => ["127.0.0.1"], headerMs: 150, maxHeaderBytes: 2048, connectMs: 200 });
  const port = Number(new URL(p.url).port);
  const alive = async () => assert.match(await raw(port, "CONNECT example.com:9 HTTP/1.1\r\nHost: x\r\n\r\n"), /^HTTP\/1.1 403/, "still answering");
  const crashes: unknown[] = [];
  const onCrash = (e: unknown) => void crashes.push(e);
  process.on("uncaughtException", onCrash);
  try {
    for (const bad of ["\x00\x01\x02garbage\r\n\r\n", "CONNECT\r\n\r\n", "GET\r\n\r\n", "CONNECT :::: HTTP/1.1\r\n\r\n", "CONNECT [::1 HTTP/1.1\r\n\r\n", "GET http://[bad/ HTTP/1.1\r\nHost: x\r\n\r\n", "\r\n\r\n\r\n", "CONNECT a:443 HTTP/9.9\r\n\r\n"]) {
      await raw(port, bad);
      await alive();
    }
    // header flood: far more than maxHeaderBytes is refused (4xx or closed), never buffered without bound
    const flood = await raw(port, `GET http://example.com/ HTTP/1.1\r\nHost: x\r\nX-Pad: ${"a".repeat(100_000)}\r\n\r\n`);
    assert.ok(flood === "" || /^HTTP\/1.1 4\d\d/.test(flood), `flood refused, got ${flood.slice(0, 20)}`);
    const many = Array.from({ length: 500 }, (_, i) => `X-${i}: ${"b".repeat(20)}`).join("\r\n");
    const flood2 = await raw(port, `GET http://example.com/ HTTP/1.1\r\n${many}\r\n\r\n`);
    assert.ok(flood2 === "" || /^HTTP\/1.1 4\d\d/.test(flood2), "many headers refused");
    await alive();
    // half-open: a client that sends part of a request line / headers and then nothing is dropped by the header timeout
    for (const part of ["CONNECT example.com:443 HTTP/1.1\r\nHost: x\r\n", "CONNECT exam", "GET http://example.com/ HTTP/1.1\r\n"]) {
      const closed = await new Promise<boolean>((res) => {
        const c = connect(port, "127.0.0.1", () => c.write(part));
        const t = setTimeout(() => (c.destroy(), res(false)), 3000);
        c.on("close", () => (clearTimeout(t), res(true)));
        c.on("error", () => undefined);
        c.on("data", () => undefined);
      });
      assert.equal(closed, true, `half-open "${part.slice(0, 12)}" is closed by the proxy`);
    }
    // a client that vanishes right after CONNECT (before the upstream answers) and one that resets mid-tunnel
    const hang = createServer(); // accepts and never answers
    await new Promise<void>((r) => hang.listen(0, "127.0.0.1", r));
    const hp = (hang.address() as { port: number }).port;
    const p2 = await startEgressProxy({ allowPrivate: true, resolve: async () => ["127.0.0.1"], extraPorts: [hp], idleMs: 100 });
    try {
      const c = connect(Number(new URL(p2.url).port), "127.0.0.1", () => c.write(`CONNECT 127.0.0.1:${hp} HTTP/1.1\r\nHost: x\r\n\r\n`));
      c.on("error", () => undefined);
      c.on("data", () => c.resetAndDestroy());
      await new Promise((r) => setTimeout(r, 300));
      assert.match(await raw(Number(new URL(p2.url).port), "CONNECT example.com:9 HTTP/1.1\r\nHost: x\r\n\r\n"), /^HTTP\/1.1 403/);
    } finally {
      await p2.close();
      hang.closeAllConnections();
      hang.close();
    }
    // a DNS lookup that never returns gives 403 after the connect time, not a hang
    const slow = await startEgressProxy({ resolve: () => new Promise<string[]>(() => undefined), connectMs: 150 });
    try {
      assert.match(await raw(Number(new URL(slow.url).port), "CONNECT hang.example:443 HTTP/1.1\r\nHost: x\r\n\r\n"), /^HTTP\/1.1 403/);
    } finally {
      await slow.close();
    }
    await alive();
  } finally {
    process.off("uncaughtException", onCrash);
    await p.close();
  }
  assert.deepEqual(crashes, [], "no uncaught exception");
});

// egress-half-open-slots
test("egress proxy: half-open peers cannot hold the connection slots; refusals close for good and a later client is still answered", async () => {
  const p = await startEgressProxy({ allowPrivate: true, resolve: async () => ["127.0.0.1"], maxConns: 3, connectMs: 300, headerMs: 30_000 });
  const port = Number(new URL(p.url).port);
  const peers: Socket[] = [];
  try {
    // three allowHalfOpen peers: a refused CONNECT, a bad CONNECT line, a broken request. They never close their side.
    for (const req of ["CONNECT example.com:9 HTTP/1.1\r\nHost: x\r\n\r\n", "CONNECT :::: HTTP/1.1\r\n\r\n", "\x00\x01garbage\r\n\r\n"]) {
      const c = connect({ port, host: "127.0.0.1", allowHalfOpen: true }, () => c.write(req));
      c.on("error", () => undefined);
      c.on("data", () => undefined);
      peers.push(c);
    }
    await new Promise((r) => setTimeout(r, 1500));
    assert.ok(peers.every((c) => c.destroyed || c.readableEnded), "the proxy closed every refused peer");
    assert.match(await raw(port, "CONNECT example.com:9 HTTP/1.1\r\nHost: x\r\n\r\n"), /^HTTP\/1.1 403/, "a later valid client still gets its answer");
  } finally {
    for (const c of peers) c.destroy();
    await p.close();
  }
});

// egress-header-option
test("egress proxy: maxHeaderBytes is OUR option (a 4 KiB header passes the default 16 KiB, is refused at 2 KiB)", async () => {
  const req = `GET http://example.com:9/ HTTP/1.1\r\nHost: x\r\nX-Pad: ${"a".repeat(4000)}\r\n\r\n`;
  const big = await startEgressProxy({ allowPrivate: true, resolve: async () => ["127.0.0.1"] });
  const small = await startEgressProxy({ allowPrivate: true, resolve: async () => ["127.0.0.1"], maxHeaderBytes: 2048 });
  try {
    assert.match(await raw(Number(new URL(big.url).port), req), /^HTTP\/1.1 403/, "default limit: parsed and refused for its port");
    const r = await raw(Number(new URL(small.url).port), req);
    assert.ok(r === "" || /^HTTP\/1.1 431/.test(r), `small limit: ${r.slice(0, 20)}`);
  } finally {
    await big.close();
    await small.close();
  }
});
