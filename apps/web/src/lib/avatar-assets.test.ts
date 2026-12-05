import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

// Avatar assets written by fix-kit/design/avatars/mascot.py (SPEC-2 §3.1).
const root = resolve(import.meta.dirname, "../../../..");
const index = JSON.parse(
  readFileSync(resolve(root, "fix-kit/design/avatars/svg/index.json"), "utf8"),
) as { file: string; role: string }[];

test("index.json lists 11 avatars: Orchesh, 6 agents, 4 helpers", () => {
  assert.equal(index.length, 11);
  assert.equal(index.filter((a) => a.role === "orchestrator").length, 1);
  assert.equal(index.filter((a) => a.role === "agent").length, 6);
  assert.equal(index.filter((a) => a.role === "helper").length, 4);
});

type Box = { x0: number; y0: number; x1: number; y1: number };
const num = (tag: string, name: string) => Number(new RegExp(`\\s${name}="([-\\d.]+)"`).exec(tag)?.[1] ?? NaN);
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

// Bounds of the round head path (M, L, C, Q, H, V, Z; control points count, which only widens the box).
function headBox(svg: string): Box {
  const d = /<path d="([^"]+)"/.exec(svg)?.[1] ?? "";
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [, cmd, args] of d.matchAll(/([MLCQHVZ])([^MLCQHVZ]*)/g)) {
    const n = (args ?? "").trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (cmd === "H") xs.push(...n);
    else if (cmd === "V") ys.push(...n);
    else for (let i = 0; i + 1 < n.length; i += 2) { xs.push(n[i]!); ys.push(n[i + 1]!); }
  }
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

function eyeBoxes(svg: string): Box[] {
  const g = /<g class="eyes"[^>]*>(.*?)<\/g>/.exec(svg)?.[1] ?? "";
  return [...g.matchAll(/<rect[^>]*>/g)].map(([r]) => {
    const x = num(r, "x"), y = num(r, "y");
    return { x0: x, y0: y, x1: x + num(r, "width"), y1: y + num(r, "height") };
  });
}

// The badge is the circle (agent) or rect (helper) after the eyes; its stroke counts as part of it.
function badgeBox(svg: string): Box {
  const after = svg.slice(svg.indexOf("</g>"));
  const tag = /<(?:circle|rect)[^>]*>/.exec(after)?.[0] ?? "";
  const c = tag.startsWith("<circle") ? tag : undefined;
  const half = num(tag, "stroke-width") / 2;
  if (c) {
    const rad = num(c, "r") + half;
    return { x0: num(c, "cx") - rad, y0: num(c, "cy") - rad, x1: num(c, "cx") + rad, y1: num(c, "cy") + rad };
  }
  const x = num(tag, "x"), y = num(tag, "y");
  return { x0: x - half, y0: y - half, x1: x + num(tag, "width") + half, y1: y + num(tag, "height") + half };
}

// The visor ellipse (unrotated bounds; the -12 degree tilt is small).
function visorBox(svg: string): Box {
  const e = /<ellipse class="visor"[^>]*>/.exec(svg)?.[0] ?? "";
  const cx = num(e, "cx"), cy = num(e, "cy"), rx = num(e, "rx"), ry = num(e, "ry");
  return { x0: cx - rx, y0: cy - ry, x1: cx + rx, y1: cy + ry };
}

test("badge never covers an eye and the eyes sit inside the visor on the head", () => {
  for (const { file, role } of index) {
    const svg = readFileSync(resolve(root, "fix-kit/design/avatars/svg", file), "utf8");
    const head = headBox(svg);
    const visor = visorBox(svg);
    const eyes = eyeBoxes(svg);
    assert.equal(eyes.length, 2, `${file}: two eyes`);
    const mid = (head.x0 + head.x1) / 2;
    for (const eye of eyes) {
      assert.ok(eye.x0 >= visor.x0 && eye.x1 <= visor.x1 && eye.y0 >= visor.y0 && eye.y1 <= visor.y1, `${file}: eye outside the visor`);
      assert.ok(eye.x0 >= head.x0 && eye.x1 <= head.x1 && eye.y0 >= head.y0 && eye.y1 <= head.y1, `${file}: eye outside the head`);
    }
    if (role === "orchestrator") continue;
    const badge = badgeBox(svg);
    assert.ok(badge.x0 > mid && badge.y0 > (head.y0 + head.y1) / 2, `${file}: badge in the bottom-right corner`);
    for (const eye of eyes) assert.ok(!overlaps(badge, eye), `${file}: badge overlaps an eye`);
  }
});

test("every listed avatar exists in the web app and the extension", () => {
  for (const { file } of index) {
    assert.ok(existsSync(resolve(root, "apps/web/public/avatars", file)), `web: ${file}`);
    assert.ok(existsSync(resolve(root, "apps/extension/static/avatars", file)), `extension: ${file}`);
  }
});
