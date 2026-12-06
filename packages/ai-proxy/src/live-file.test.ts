// CORE2-6 (D-live1): prompt and schema files are read through readLive: dev re-reads after an edit, production once.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { readLive } from "./live-file.ts";

const dir = mkdtempSync(join(tmpdir(), "live-file-"));
after(() => rmSync(dir, { recursive: true, force: true }));

/** Writes the file and sets its mtime, so the test does not depend on the file system's mtime resolution. */
const put = (f: string, text: string, sec: number) => {
  writeFileSync(f, text);
  utimesSync(f, sec, sec);
};
// Parsers are module constants, as in prompts.ts: the cache key is path + parser.
const asText = (s: string) => s;
const asJson = (s: string) => JSON.parse(s) as unknown;

test("watch on (dev): a changed mtime re-reads the file; the same mtime keeps the parsed value", () => {
  const f = join(dir, "a.json");
  let parses = 0;
  const parse = (raw: string) => {
    parses++;
    return JSON.parse(raw) as { v: number };
  };
  put(f, '{"v":1}', 1_000_000);
  assert.equal(readLive(f, parse, { watch: true }).v, 1);
  assert.equal(readLive(f, parse, { watch: true }).v, 1);
  assert.equal(parses, 1, "no re-parse while the file is unchanged");
  put(f, '{"v":2}', 1_000_100);
  assert.equal(readLive(f, parse, { watch: true }).v, 2, "the edit is read without a restart");
  assert.equal(parses, 2);
});

test("watch on: a same-second edit that changes the size is read too", () => {
  const f = join(dir, "b.md");
  put(f, "one", 2_000_000);
  assert.equal(readLive(f, asText, { watch: true }), "one");
  put(f, "one two", 2_000_000);
  assert.equal(readLive(f, asText, { watch: true }), "one two");
});

test("watch off (production): the first read is kept", () => {
  const f = join(dir, "c.json");
  put(f, '"first"', 3_000_000);
  assert.equal(readLive(f, asJson, { watch: false }), "first");
  put(f, '"second"', 3_000_100);
  assert.equal(readLive(f, asJson, { watch: false }), "first");
});

test("a parse error is thrown and nothing is cached, so the fixed file loads next time", () => {
  const f = join(dir, "d.json");
  put(f, "{bad", 4_000_000);
  assert.throws(() => readLive(f, asJson, { watch: true }));
  put(f, '{"ok":true}', 4_000_100);
  assert.deepEqual(readLive(f, asJson, { watch: true }), { ok: true });
});

test("two parsers of the same file keep separate values", () => {
  const f = join(dir, "e.txt");
  put(f, "abc", 5_000_000);
  assert.equal(readLive(f, (s) => s.length, { watch: true }), 3);
  assert.equal(readLive(f, (s) => s.toUpperCase(), { watch: true }), "ABC");
});
