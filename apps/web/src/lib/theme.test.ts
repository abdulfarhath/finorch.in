import assert from "node:assert/strict";
import { test } from "node:test";
import { applyTheme, readTheme, THEME_KEY, THEMES, themeAttr, type ThemeStore } from "./theme";

function memStore(init: Record<string, string> = {}): ThemeStore & { data: Record<string, string> } {
  const data = { ...init };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
}

const throwing: ThemeStore = {
  getItem: () => { throw new Error("blocked"); },
  setItem: () => { throw new Error("blocked"); },
};

test("each choice maps to its own data-theme value", () => {
  assert.equal(themeAttr("light"), "light");
  assert.equal(themeAttr("dark"), "dark");
  assert.equal(themeAttr("system"), "system");
});

test("readTheme: stored choice, dark when none or unknown", () => {
  for (const t of THEMES) assert.equal(readTheme(memStore({ [THEME_KEY]: t })), t);
  assert.equal(readTheme(memStore()), "dark");
  assert.equal(readTheme(memStore({ [THEME_KEY]: "purple" })), "dark");
});

test("applyTheme stores the choice and sets the attribute", () => {
  const store = memStore();
  const attrs: Record<string, string> = {};
  const root = { setAttribute: (k: string, v: string) => { attrs[k] = v; } };
  assert.equal(applyTheme("light", store, root), true);
  assert.equal(store.data[THEME_KEY], "light");
  assert.equal(attrs["data-theme"], "light");
});

test("a throwing storage: read gives dark, apply still sets the attribute", () => {
  assert.equal(readTheme(throwing), "dark");
  assert.equal(readTheme(null), "dark");
  const attrs: Record<string, string> = {};
  const root = { setAttribute: (k: string, v: string) => { attrs[k] = v; } };
  assert.equal(applyTheme("system", throwing, root), false);
  assert.equal(attrs["data-theme"], "system");
});
