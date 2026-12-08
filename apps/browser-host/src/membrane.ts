// D-srv: a small membrane between the host (outer realm) and the extension worker's vm context (inner realm).
// Why: an outer-realm function or object put in a vm global lets code in the context walk `x.constructor.constructor`
// to the OUTER `Function`, and `Function("return process")()` is the host process (its env, its secret, its disk).
// Here every function and object the worker can reach is created INSIDE the context (a Proxy or a copy whose
// constructor chain stays inside); the outer value is kept only in closures. What comes back from the host is wrapped
// the same way, so `(await fetch(u)).constructor.constructor("return typeof process")()` is "undefined" too.
// Two layers keep `Function` of the host out (the `constructor` / `__proto__` answer, and the host's Function never becoming a proxy); `skip` is for the tests, which remove one layer at a time.
// shortcut: one vm per user in one process is NOT a security boundary (a worker bug or a V8 escape still reaches the host) — upgrade: one process or one task per user before real users (docs/log/SHORTCUTS.md)
import { types } from "node:util";
import vm from "node:vm";

const BOOT = `(function (H) {
  "use strict";
  const toInner = new WeakMap(); // outer object -> its proxy
  const toOuter = new WeakMap(); // proxy -> outer object
  const callbacks = new WeakMap(); // inner function -> the outer-callable function made for it
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const outerErr = (e) => { try { return H.isError(e); } catch { return false; } };

  function wrap(v) {
    if (v === null || (typeof v !== "object" && typeof v !== "function")) return v;
    if (toOuter.has(v)) return v; // already one of ours
    if (v === H.F && !H.skipF) return Function; // never a proxy of the host's Function
    const had = toInner.get(v);
    if (had) return had;
    if (H.isPromise(v)) return new Promise((res, rej) => v.then((x) => res(wrap(x)), (e) => rej(wrap(e))));
    if (H.isAB(v)) return new Uint8Array(new Uint8Array(v)).buffer; // a copy: its .buffer is an inner ArrayBuffer
    if (H.isView(v)) return H.isDV(v) ? new DataView(new Uint8Array(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).buffer) : new (viewCtor(v))(v);
    if (outerErr(v)) { const e = new Error(String(v.message)); e.name = String(v.name); return e; }
    if (Array.isArray(v)) return Array.from(v, wrap); // a copy (an array proxy needs a non-configurable length)
    const target = typeof v === "function" ? (function () {}).bind(null) : {}; // a bound function has no non-configurable own keys
    const p = new Proxy(target, {
      get: (_t, k) => (!H.skipCtor && (k === "constructor" || k === "__proto__") ? inner(v, k) : wrap(Reflect.get(v, k, v))),
      set: (_t, k, x) => { Reflect.set(v, k, unwrap(x), v); return true; },
      has: (_t, k) => Reflect.has(v, k),
      deleteProperty: (_t, k) => Reflect.deleteProperty(v, k),
      ownKeys: () => Reflect.ownKeys(v).filter((k) => typeof k === "string" || typeof k === "symbol"),
      getOwnPropertyDescriptor: (_t, k) => { const d = Reflect.getOwnPropertyDescriptor(v, k); return d && !H.skipCtor && (k === "constructor" || k === "__proto__") ? { value: inner(v, k), writable: false, enumerable: false, configurable: true } : d && own(d, "value") ? { value: wrap(d.value), writable: true, enumerable: d.enumerable, configurable: true } : d ? { value: wrap(Reflect.get(v, k, v)), writable: true, enumerable: d.enumerable, configurable: true } : undefined; },
      apply: (_t, self, args) => call(() => Reflect.apply(v, thisOf(self), args.map(unwrap))),
      construct: (_t, args) => call(() => wrap(Reflect.construct(v, args.map(unwrap)))),
    });
    toInner.set(v, p);
    toOuter.set(p, v);
    return p;
  }
  // The outer \`constructor\` / \`__proto__\` chain ends in the outer Function: answer with the inner one instead.
  const inner = (v, k) => (k === "__proto__" ? (typeof v === "function" ? Function.prototype : Object.prototype) : typeof v === "function" ? Function : Object);
  const G = globalThis;
  const thisOf = (s) => toOuter.get(s) ?? (s === G ? undefined : s);
  function call(f) {
    try { return wrap(f()); } catch (e) { throw wrap(e); }
  }
  function viewCtor(v) {
    return { Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array }[v[Symbol.toStringTag]] ?? Uint8Array;
  }
  // Inner -> outer: a proxy goes back to its outer object; an inner callback becomes an outer-callable function that
  // wraps what the host hands it; plain inner objects and arrays are copied with their members unwrapped.
  function unwrap(v, depth = 0) {
    if (v === null || (typeof v !== "object" && typeof v !== "function")) return v;
    const o = toOuter.get(v);
    if (o) return o;
    if (typeof v === "function") {
      // The same inner function is always the same outer function (removeListener / hasListener compare them), and its
      // source is the inner function's own (executeScript sends \`func.toString()\` to the page).
      let w = callbacks.get(v);
      if (!w) {
        w = function (...a) { return unwrap(v.apply(wrap(this), a.map(wrap)), depth); };
        w.toString = () => Function.prototype.toString.call(v);
        callbacks.set(v, w);
      }
      return w;
    }
    if (depth > 4 || ArrayBuffer.isView(v) || v instanceof ArrayBuffer || v instanceof Promise) return v;
    if (Array.isArray(v)) return v.map((x) => unwrap(x, depth + 1));
    const proto = Object.getPrototypeOf(v);
    if (proto === Object.prototype || proto === null) { const r = {}; for (const k of Object.keys(v)) r[k] = unwrap(v[k], depth + 1); return r; }
    return v;
  }
  return wrap;
})`;

const helpers = {
  isPromise: (v: unknown) => types.isPromise(v),
  isAB: (v: unknown) => types.isArrayBuffer(v) || types.isSharedArrayBuffer(v),
  isView: (v: unknown) => ArrayBuffer.isView(v),
  isDV: (v: unknown) => types.isDataView(v),
  isError: (v: unknown) => types.isNativeError(v),
  F: Function,
};

/** A fresh context whose globals are the given host values, each behind the membrane (nothing outer-realm is reachable by property walk). */
export function membraneContext(globals: Record<string, unknown>, o: { skip?: "ctor" | "F" | "both" } = {}): vm.Context {
  // A null-prototype sandbox: with `{}` the context's global inherits the HOST's Object.prototype, and `this.constructor.constructor("return process")()` escapes before any membrane matters.
  const ctx = vm.createContext(Object.create(null));
  const wrap = new vm.Script(BOOT, { filename: "membrane.js" }).runInContext(ctx)({ ...helpers, skipCtor: o.skip === "ctor" || o.skip === "both", skipF: o.skip === "F" || o.skip === "both" }) as (v: unknown) => unknown;
  const define = new vm.Script("(k, v) => { globalThis[k] = v; }", { filename: "membrane-define.js" }).runInContext(ctx) as (k: string, v: unknown) => void;
  for (const [k, v] of Object.entries(globals)) define(k, wrap(v));
  define("self", vm.runInContext("globalThis", ctx));
  return ctx;
}
