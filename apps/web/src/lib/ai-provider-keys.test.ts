/** D-provider1: Settings › api key rules (one key per provider, Anthropic spare, active provider) and the form check. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { activeAfter, planAdd, spareToPromote } from "./ai-provider-keys";
import { zApiKeyForm } from "./settings";

const r = (id: string, provider: "anthropic" | "openai" | "gemini" | "openrouter" | "openai_compat", status: string) => ({ id, provider, status });

test("planAdd: Anthropic main then spare then full; other providers one key, a new one replaces it", () => {
  assert.deepEqual(planAdd([], "anthropic"), { kind: "insert", status: "active", role: "main" });
  assert.deepEqual(planAdd([r("a", "anthropic", "active")], "anthropic"), { kind: "insert", status: "spare", role: "spare" });
  assert.deepEqual(planAdd([r("a", "anthropic", "invalid"), r("b", "anthropic", "spare")], "anthropic"), { kind: "full" });
  assert.deepEqual(planAdd([r("a", "anthropic", "active"), r("b", "anthropic", "spare")], "openai"), { kind: "insert", status: "active", role: "main" });
  assert.deepEqual(planAdd([r("o", "openai", "invalid")], "openai"), { kind: "replace", id: "o" });
  assert.deepEqual(planAdd([r("o", "openai", "active")], "gemini"), { kind: "insert", status: "active", role: "main" });
});

test("activeAfter: keeps a usable choice, falls back to Anthropic, else the first usable, else the default", () => {
  assert.equal(activeAfter(undefined, [r("a", "anthropic", "active")]), undefined, "absent = Anthropic");
  assert.equal(activeAfter("openai", [r("a", "anthropic", "active"), r("o", "openai", "active")]), "openai");
  assert.equal(activeAfter("openai", [r("a", "anthropic", "active"), r("o", "openai", "invalid")]), undefined, "a refused key: back to Anthropic");
  assert.equal(activeAfter(undefined, [r("g", "gemini", "active")]), "gemini", "the first usable key becomes active");
  assert.equal(activeAfter(undefined, [r("a", "anthropic", "spare"), r("x", "openai_compat", "active"), r("g", "gemini", "active")]), "gemini", "list order");
  assert.equal(activeAfter("gemini", []), undefined);
});

test("spareToPromote: only Anthropic's spare, only when its main key went", () => {
  const rows = [r("s", "anthropic", "spare")];
  assert.equal(spareToPromote(rows, { provider: "anthropic", status: "active" }), "s");
  assert.equal(spareToPromote(rows, { provider: "anthropic", status: "spare" }), undefined);
  assert.equal(spareToPromote(rows, { provider: "openai", status: "active" }), undefined);
});

const KEY = `k${"x".repeat(30)}`;
test("zApiKeyForm: Anthropic keeps its sk-ant- rule and needs no models; others need model ids; compat needs a safe https URL", () => {
  assert.ok(zApiKeyForm.safeParse({ label: "a", apiKey: `sk-ant-${"x".repeat(30)}` }).success, "provider defaults to Anthropic");
  assert.ok(!zApiKeyForm.safeParse({ label: "a", apiKey: KEY }).success, "an Anthropic key starts with sk-ant-");
  const noModels = zApiKeyForm.safeParse({ provider: "openai", label: "o", apiKey: KEY });
  assert.ok(!noModels.success);
  assert.deepEqual(noModels.error.issues.map((i) => i.path.join(".")).sort(), ["modelLarge", "modelSmall"]);
  const ok = zApiKeyForm.safeParse({ provider: "gemini", label: "g", apiKey: KEY, modelSmall: " g-small ", modelLarge: "g-large", baseUrl: "https://ignored.example.com" });
  assert.ok(ok.success);
  assert.deepEqual(ok.data, { provider: "gemini", label: "g", apiKey: KEY, baseUrl: null, modelSmall: "g-small", modelLarge: "g-large" });
  const compat = (baseUrl?: string) => zApiKeyForm.safeParse({ provider: "openai_compat", label: "c", apiKey: "short-ok", modelSmall: "m", modelLarge: "m", baseUrl });
  assert.equal(compat("https://llm.example.com/v1/").data?.baseUrl, "https://llm.example.com/v1");
  for (const bad of [undefined, "http://llm.example.com/v1", "https://localhost:11434/v1", "https://192.168.1.4/v1"]) {
    assert.deepEqual(compat(bad).error?.issues.map((i) => i.path.join(".")), ["baseUrl"], String(bad));
  }
  assert.ok(!zApiKeyForm.safeParse({ provider: "mistery", label: "x", apiKey: KEY }).success, "unknown provider");
  assert.ok(!zApiKeyForm.safeParse({ provider: "openai", label: "x", apiKey: "has space in it xxxxxxxxxx", modelSmall: "m", modelLarge: "m" }).success);
});
