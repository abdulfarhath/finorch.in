import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// shortcut: no database in the unit run, so this guards the shape of the call in the source — upgrade: a DB test that makes runRepeatCount throw a SQL error and checks the outer tx still works
const src = readFileSync(new URL("./load.ts", import.meta.url), "utf8");

test("L2: the brain loader reads the repeat count in a savepoint (a SQL error there must not abort the chat tx)", () => {
  assert.match(src, /tx\.transaction\(\(sp\) => runRepeatCount\(sp, runId\)\)\.catch\(/);
  assert.doesNotMatch(src, /runRepeatCount\(tx,/);
});

test("L2: the file header says truthfully that the repeat count decrypts a value in the server", () => {
  assert.match(src.slice(0, 900), /DECRYPTS/);
});
