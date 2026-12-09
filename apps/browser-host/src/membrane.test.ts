import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import vm from "node:vm";
import { membraneContext } from "./membrane.ts";

const run = (ctx: vm.Context, code: string): unknown => vm.runInContext(code, ctx);

// vm-no-process-escape
test("membrane: nothing in the worker context reaches `process` through .constructor.constructor", async () => {
  const srv = createServer((_q, r) => r.end('{"a":1}'));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`;
  const chrome = { runtime: { id: "x", getManifest: () => ({ version: "1" }) }, storage: { get: async () => ({ k: [1, 2] }) } };
  const ctx = membraneContext({ fetch: (u: string) => fetch(u), setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), URL, chrome, console: { log() {} }, TextEncoder, crypto: globalThis.crypto, AbortController });
  const probe = "x.constructor.constructor('return typeof process')()";
  try {
    assert.equal(run(ctx, `fetch.constructor.constructor("return typeof process")()`), "undefined", "the task's probe");
    for (const x of ["fetch", "setTimeout", "URL", "chrome", "chrome.runtime", "chrome.runtime.getManifest", "console", "console.log", "new URL('http://a')", "new TextEncoder()", "crypto", "new AbortController().signal"]) {
      assert.equal(run(ctx, probe.replace("x", x)), "undefined", x);
    }
    // what the host hands back is behind the membrane too: a Response, a Headers, a reader, a promise, an error
    ctx.__done = undefined;
    const out = await vm.runInContext(
      `(async () => { const r = await fetch(${JSON.stringify(url)}); const j = await r.json(); const r2 = await fetch(${JSON.stringify(url)}); const n = [r, r.headers, r2.body, r2.body.getReader(), Promise.resolve(1), await fetch(${JSON.stringify(url)})].map((o) => o.constructor.constructor("return typeof process")()); let e; try { await chrome.storage.nope(); } catch (x) { e = x.constructor.constructor("return typeof process")(); } return { j, n, e, ok: r.ok, st: r.status, ct: r.headers.get("content-type") }; })()`,
      ctx,
    ) as { j: { a: number }; n: string[]; e: string; ok: boolean; st: number; ct: string | null };
    assert.equal(out.j.a, 1);
    assert.deepEqual([...out.n], Array(6).fill("undefined"));
    assert.equal(out.e, "undefined");
    assert.equal(out.ok, true);
    assert.equal(out.st, 200);
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});

test("membrane: the worker's normal use still works (calls, callbacks, promises, arrays, bytes, statics, classes)", async () => {
  const seen: unknown[] = [];
  const ctx = membraneContext({
    chrome: { storage: { get: async () => ({ k: [1, 2] }), set: async (o: unknown) => void seen.push(o) }, listen: (f: (m: unknown, r: (v: unknown) => void) => void) => f({ t: "hi" }, (v) => void seen.push(v)) },
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    URL,
    TextEncoder,
    crypto: globalThis.crypto,
    atob,
  });
  const r = (await vm.runInContext(
    `(async () => {
      const g = await chrome.storage.get("k");
      await chrome.storage.set({ a: [1, { b: 2 }], u: new Uint8Array([1, 2]) });
      chrome.listen((m, respond) => respond({ got: m.t }));
      await new Promise((res) => setTimeout(res, 5));
      const u = new URL("https://a.b/c?d=1");
      return { k: g.k.length, canParse: URL.canParse("https://x"), host: u.host, q: u.searchParams.get("d"), bytes: new TextEncoder().encode("hé").length, uuid: crypto.randomUUID().length, a64: atob("aGk="), isArr: Array.isArray(g.k), inst: g.k instanceof Array };
    })()`,
    ctx,
  )) as Record<string, unknown>;
  assert.deepEqual(JSON.parse(JSON.stringify(r)), { k: 2, canParse: true, host: "a.b", q: "1", bytes: 3, uuid: 36, a64: "hi", isArr: true, inst: true });
  assert.deepEqual(JSON.parse(JSON.stringify((seen[0] as { a: unknown }).a)), [1, { b: 2 }]);
  assert.deepEqual(JSON.parse(JSON.stringify(seen[1])), { got: "hi" });
});

test("membrane: a callback keeps its identity and its source when it crosses (removeListener, executeScript func.toString)", async () => {
  const ls = new Set<unknown>();
  let src = "";
  const ctx = membraneContext({
    ev: { add: (f: unknown) => void ls.add(f), remove: (f: unknown) => void ls.delete(f) },
    run: (o: { func: () => unknown }) => void (src = o.func.toString()),
  });
  vm.runInContext(`const f = () => 41 + 1; ev.add(f); ev.add(f); run({ func: f }); globalThis.f = f;`, ctx);
  assert.equal(ls.size, 1, "added twice, one listener");
  vm.runInContext(`ev.remove(f)`, ctx);
  assert.equal(ls.size, 0, "removed");
  assert.match(src, /41 \+ 1/);
});

// escape-probes
const PROBES = [
  `globalThis.constructor.constructor("return typeof process")()`,
  `this.constructor.constructor("return typeof process")()`,
  `(function () { return this; })().constructor.constructor("return typeof process")()`,
  `fetch.constructor.constructor("return typeof process")()`,
  `fetch.__proto__.constructor("return typeof process")()`,
  `Object.getPrototypeOf(fetch).constructor("return typeof process")()`,
  `Object.getOwnPropertyDescriptor(fetch, "constructor").value("return typeof process")()`,
  `Reflect.get(fetch, "constructor")("return typeof process")()`,
  `Object.getPrototypeOf(chrome.runtime.getManifest()).constructor.constructor("return typeof process")()`,
  `Object.getPrototypeOf(new URL("http://a")).constructor.constructor("return typeof process")()`,
  `new URL("http://a").searchParams.constructor.constructor("return typeof process")()`,
  `Object.getPrototypeOf(chrome.later).constructor.constructor("return typeof process")()`,
  `Promise.resolve().then.constructor("return typeof process")()`,
  `(() => { const p = fetch("http://127.0.0.1:1/"); p.catch(() => undefined); return p.constructor.constructor("return typeof process")(); })()`,
  `Object.getPrototypeOf(async function () {}).constructor("return typeof process")().then((x) => x)`,
  `(() => { const S = Promise[Symbol.species]; return S.constructor("return typeof process")(); })()`,
  `new (Promise.resolve().constructor)(() => {}).constructor.constructor("return typeof process")()`,
  `(() => { try { chrome.throws(); } catch (e) { return e.constructor.constructor("return typeof process")(); } })()`,
  `(() => { let r; Error.prepareStackTrace = (e, s) => s; chrome.callback(() => { r = new Error().stack; }); Error.prepareStackTrace = undefined; return r.map((c) => { const f = c.getFunction && c.getFunction(); const t = c.getThis && c.getThis(); return [f, t].filter(Boolean).map((x) => x.constructor.constructor("return typeof process")()).join(","); }).join("|"); })()`,
];
const world = (skip?: "ctor" | "F" | "both") =>
  membraneContext(
    {
      fetch: (u: string) => fetch(u),
      URL,
      chrome: { runtime: { getManifest: () => ({ version: "1" }) }, later: () => 1, throws: () => { throw new TypeError("x"); }, callback: (f: () => void) => f() },
    },
    skip ? { skip } : {},
  );
const escapes = async (ctx: vm.Context): Promise<string[]> => {
  const out: string[] = [];
  for (const p of PROBES) {
    try {
      const r = await vm.runInContext(`(async () => { try { return String(await ${p}); } catch (e) { return "threw"; } })()`, ctx);
      if (/(^|,)(object|function)(,|$)/.test(String(r).replace(/\|/g, ","))) out.push(`${p} -> ${r}`);
    } catch {
      /* a probe that cannot even run is not an escape */
    }
  }
  return out;
};

test("membrane: a list of escape probes (constructor chains, prototype walks, Reflect, species, stack-trace hooks) finds no way to `process`", async () => {
  assert.deepEqual(await escapes(world()), []);
});

test("membrane: with ONE layer removed there is still no escape; with BOTH removed the probes do find one (the test can fail)", async () => {
  assert.deepEqual(await escapes(world("ctor")), [], "layer 1 removed: the host Function is never a proxy");
  assert.deepEqual(await escapes(world("F")), [], "layer 2 removed: .constructor answers with the inner Function");
  assert.ok((await escapes(world("both"))).length > 0, "both removed: an escape exists, so the probes are real");
});
