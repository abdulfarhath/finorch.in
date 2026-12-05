import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

// SPEC-2 §3.3 / §4.4: every colour token has a dark and a light value; listed pairs pass WCAG AA.
const root = resolve(import.meta.dirname, "../../../..");
const css = (p: string) => readFileSync(resolve(root, p), "utf8");
// globals.css no longer holds colour tokens of its own (the purple set was removed): it only maps Hallmark tokens.
const FILES = ["apps/web/src/app/hallmark.css", "apps/extension/static/hallmark.css"];

/** Custom properties of the first rule whose selector (or @media prelude + selector) matches. */
function block(src: string, selector: RegExp): Map<string, string> {
  const m = selector.exec(src);
  assert.ok(m, `no block ${selector}`);
  const body = src.slice(src.indexOf("{", m.index + m[0].length - 1) + 1);
  const end = body.indexOf("}");
  const vars = new Map<string, string>();
  for (const [, k, v] of body.slice(0, end).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars.set(k!, v!.trim());
  return vars;
}

const isColour = (v: string) => /oklch\(|#[0-9a-f]{3,8}\b|rgba?\(/i.test(v);
const DARK = /:root,\s*\[data-theme="dark"\]\s*\{/;
const LIGHT = /\n\[data-theme="light"\]\s*\{/;
const SYSTEM = /@media \(prefers-color-scheme: light\)\s*\{\s*\[data-theme="system"\]\s*\{/;

for (const file of FILES) {
  test(`${file}: every colour token has a dark and a light value; system light = light`, () => {
    const src = css(file);
    const dark = block(src, DARK);
    const light = block(src, LIGHT);
    const system = block(src, SYSTEM);
    const colours = [...dark].filter(([, v]) => isColour(v)).map(([k]) => k);
    assert.ok(colours.length > 0, "no colour tokens in the dark block");
    for (const k of colours) assert.ok(light.has(k), `${k} has no light value`);
    for (const k of light.keys()) assert.ok(dark.has(k), `${k} has no dark value`);
    assert.deepEqual([...system], [...light], "the system light block must equal the light block");
  });
}

test("no colour outside the theme blocks of the Hallmark files", () => {
  for (const file of FILES.slice(0, 2)) {
    const src = css(file).replace(/\/\*[\s\S]*?\*\//g, "");
    const rest = src.replace(/:root,\s*\[data-theme="dark"\]\s*\{[^}]*\}/, "")
      .replace(/\n\[data-theme="light"\]\s*\{[^}]*\}/, "")
      .replace(/@media \(prefers-color-scheme: light\)\s*\{\s*\[data-theme="system"\]\s*\{[^}]*\}\s*\}/, "");
    assert.ok(!isColour(rest), `${file}: a colour outside the theme blocks`);
  }
});

// oklch -> linear sRGB -> relative luminance (CSS Color 4).
function luminance(v: string): number {
  const m = /oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)/.exec(v);
  assert.ok(m, `not oklch: ${v}`);
  const L = Number(m[1]) / 100, C = Number(m[2]), h = (Number(m[3]) * Math.PI) / 180;
  const a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  const r = clamp(4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s);
  const g = clamp(-1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s);
  const bl = clamp(-0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s);
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
}
const contrast = (x: string, y: string) => {
  const [a, b] = [luminance(x), luminance(y)].sort((p, q) => q - p) as [number, number];
  return (a + 0.05) / (b + 0.05);
};

const BACKS = ["--color-paper", "--color-paper-2", "--color-paper-3"];
// [foreground, backgrounds, minimum]: text 4.5:1, UI parts 3:1.
const PAIRS: [string, string[], number][] = [
  ["--color-ink", BACKS, 4.5],
  ["--color-ink-2", BACKS, 4.5],
  ["--color-muted", BACKS, 4.5],
  ["--color-accent", BACKS, 4.5],
  ["--color-accent-2", ["--color-paper", "--color-paper-2"], 4.5],
  ["--color-live", ["--color-paper", "--color-paper-2"], 4.5],
  ["--color-error", ["--color-paper", "--color-paper-2"], 4.5],
  ["--color-accent-ink", ["--color-accent"], 4.5],
  ["--color-focus", BACKS, 3],
];

for (const [name, sel] of [["dark", DARK], ["light", LIGHT]] as const) {
  test(`hallmark ${name}: listed text/background pairs pass WCAG AA`, () => {
    const t = block(css(FILES[0]!), sel);
    for (const [fg, backs, min] of PAIRS) {
      for (const bg of backs) {
        const r = contrast(t.get(fg)!, t.get(bg)!);
        assert.ok(r >= min, `${name}: ${fg} on ${bg} is ${r.toFixed(2)}:1, needs ${min}:1`);
      }
    }
  });
}

test("the extension uses the same colour tokens as the web app", () => {
  for (const sel of [DARK, LIGHT]) {
    assert.deepEqual([...block(css(FILES[1]!), sel)], [...block(css(FILES[0]!), sel)]);
  }
});
