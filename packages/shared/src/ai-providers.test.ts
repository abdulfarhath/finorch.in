import assert from "node:assert/strict";
import { test } from "node:test";
import { AI_PROVIDERS, checkBaseUrl, needsBaseUrl, needsModels, zModelId } from "./ai-providers.ts";

test("checkBaseUrl: https public hosts only; no local, private, credentials, query or fragment", () => {
  assert.equal(checkBaseUrl("https://api.example.com/v1/"), "https://api.example.com/v1");
  assert.equal(checkBaseUrl(" https://llm.example.org/openai/v1 "), "https://llm.example.org/openai/v1");
  for (const bad of [
    "http://api.example.com/v1", "https://localhost:8000/v1", "https://ollama/v1", "https://box.local/v1", "https://x.internal/v1",
    "https://127.0.0.1/v1", "https://10.1.2.3/v1", "https://192.168.0.5/v1", "https://172.20.0.1/v1", "https://169.254.169.254/latest",
    "https://[::1]/v1", "https://[fd00::1]/v1", "https://user:pw@api.example.com/v1", "https://api.example.com/v1?x=1",
    "https://api.example.com/v1#a", "not a url", "",
  ]) assert.equal(checkBaseUrl(bad), null, bad);
});

test("providers: Anthropic needs no model ids or base URL; the OpenAI-compatible choice needs both", () => {
  assert.deepEqual(AI_PROVIDERS.filter(needsModels), ["openai", "gemini", "openrouter", "openai_compat"]);
  assert.deepEqual(AI_PROVIDERS.filter(needsBaseUrl), ["openai_compat"]);
});

test("zModelId: ids as providers write them; no spaces or empty", () => {
  for (const ok of ["gpt-x", "models/gemini-x", "vendor/model-name:free", "org/model@v2"]) assert.ok(zModelId.safeParse(ok).success, ok);
  for (const bad of ["", " ", "has space", "-lead"]) assert.ok(!zModelId.safeParse(bad).success, bad);
});
