/** U11 (D-170): next.config.ts turns the voice engine on only when the package is in apps/web/node_modules. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { VOICE_PACKAGE, voiceEngineInstalled } from "./installed";

test("installed only when the package's package.json is there", () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-"));
  try {
    assert.equal(voiceEngineInstalled(dir), false);
    mkdirSync(join(dir, "node_modules", "@huggingface", "transformers"), { recursive: true });
    assert.equal(voiceEngineInstalled(dir), false, "an empty folder is not a package");
    writeFileSync(join(dir, "node_modules", "@huggingface", "transformers", "package.json"), "{}");
    assert.equal(voiceEngineInstalled(dir), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(VOICE_PACKAGE, "@huggingface/transformers");
});

