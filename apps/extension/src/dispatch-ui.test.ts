// loop 7.3: the side panel draws the same dispatch diagram as the web (one shared SVG builder). No browser: a fake
// document records every element the panel creates.
import assert from "node:assert/strict";
import { test } from "node:test";
import { countShapes, dispatchShapes, type DispatchInput } from "@orchesh/shared";
import { type DispatchDoc, buildDispatch, panelAvatarSrc } from "./dispatch-ui.ts";

type FakeEl = { tag: string; ns: string | null; attrs: Map<string, string>; kids: FakeEl[]; textContent: string };

function fakeDoc(): DispatchDoc & { made: FakeEl[] } {
  const made: FakeEl[] = [];
  const make = (ns: string | null, tag: string) => {
    const el: FakeEl & { setAttribute(k: string, v: string): void; append(...c: FakeEl[]): void } = {
      tag,
      ns,
      attrs: new Map(),
      kids: [],
      textContent: "",
      setAttribute(k, v) {
        el.attrs.set(k, v);
      },
      append(...c) {
        el.kids.push(...c);
      },
    };
    made.push(el);
    return el;
  };
  return {
    made,
    createElementNS: (ns: string, tag: string) => make(ns, tag),
    createElement: (tag: string) => make(null, tag),
  } as unknown as DispatchDoc & { made: FakeEl[] };
}

const input: DispatchInput = {
  agents: [
    { id: "a1", name: "GST", palette: "gst" },
    { id: "a2", name: "Income tax", palette: "shopping" },
    { id: "a3", name: "Payroll", palette: "hr" },
  ],
  agentId: "a1",
  subagents: [
    { id: "s1", name: "GSTR-3B", acronym: "3B" },
    { id: "s2", name: "LUT renewal", acronym: "LUT" },
    { id: "s3", name: "Refund" },
  ],
  subagentId: "s2",
};

const SVG_TAGS = new Set(["path", "image", "circle", "text", "g"]);

for (const [name, i] of [
  ["picked subagent", input],
  ["learning", { ...input, subagentId: "new" }],
  ["no agent picked", { ...input, agentId: "x", subagentId: "new" }],
] as const) {
  test(`panel draws the builder's node count (${name})`, () => {
    const doc = fakeDoc();
    buildDispatch(doc, i, false);
    const drawn = doc.made.filter((e) => e.ns === "http://www.w3.org/2000/svg" && SVG_TAGS.has(e.tag)).length;
    assert.equal(drawn, countShapes(dispatchShapes(i, panelAvatarSrc)));
  });
}

test("panel: one status line, reduced motion = still, tokens only, extension avatar paths", () => {
  const doc = fakeDoc();
  const root = buildDispatch(doc, input, true) as unknown as FakeEl;
  assert.equal(root.attrs.get("class"), "dd dd-still");
  const status = doc.made.filter((e) => e.attrs.get("role") === "status");
  assert.equal(status.length, 1);
  assert.match(status[0]!.kids.map((k) => k.textContent).join("") + status[0]!.textContent, /GST agent picked subagent LUT renewal/);
  const all = doc.made.flatMap((e) => [...e.attrs.values()]).join(" ");
  assert.doesNotMatch(all, /#[0-9a-f]{3,8}\b/i);
  assert.match(all, /var\(--agent-gst\)/);
  assert.match(all, /(^| )avatars\/orchestrator\.svg/);
});
