// Tests for the shadow-root search of the evidence mask, on a fake tree: no browser needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SHADOW_DEPTH, queryDeep, textNodesDeep } from "./mask.ts";

/** A fake node. `querySelectorAll` sees light descendants only (as in a browser: it does not enter shadow roots). */
type Fake = {
  nodeType: number;
  nodeValue: string | null;
  field: boolean;
  childNodes: Fake[];
  shadowRoot: Fake | null;
  querySelectorAll(sel: string): Fake[];
};

function node(kids: Fake[] = [], opts: { field?: boolean; shadow?: Fake[] } = {}): Fake {
  const n: Fake = {
    nodeType: 1,
    nodeValue: null,
    field: opts.field ?? false,
    childNodes: kids,
    shadowRoot: opts.shadow ? node(opts.shadow) : null,
    querySelectorAll(sel) {
      const out: Fake[] = [];
      const walk = (k: Fake) => {
        if (k.nodeType !== 1) return;
        if (sel === "*" || k.field) out.push(k);
        k.childNodes.forEach(walk);
      };
      this.childNodes.forEach(walk);
      return out;
    },
  };
  return n;
}
const text = (v: string): Fake => ({ ...node(), nodeType: 3, nodeValue: v });

/** body > host1 #shadow > host2 #shadow > [input, span > "ABCDE1234F"] */
function twoDeep() {
  const input = node([], { field: true });
  const value = text("ABCDE1234F");
  const body = node([node([], { shadow: [node([], { shadow: [input, node([value])] })] }), text("plain words")]);
  return { body, input, value };
}

test("a field two shadow roots deep is found", () => {
  const { body, input } = twoDeep();
  assert.equal(body.querySelectorAll("x").includes(input), false); // the plain query misses it
  assert.equal(queryDeep(body as unknown as ParentNode, "x").includes(input as unknown as Element), true);
});

test("a value-like text two shadow roots deep is found", () => {
  const { body, value } = twoDeep();
  const found = textNodesDeep(body as unknown as Node);
  assert.equal(found.includes(value as unknown as Text), true);
  assert.equal(found.some((t) => t.nodeValue === "plain words"), true); // light text is still walked
});

test("the search stops at the depth cap", () => {
  let inner = node([text("deep")], { field: true });
  const leaf = inner;
  for (let i = 0; i <= SHADOW_DEPTH; i++) inner = node([], { shadow: [inner] }); // leaf is SHADOW_DEPTH + 1 roots deep
  const body = node([inner]);
  assert.equal(queryDeep(body as unknown as ParentNode, "x").includes(leaf as unknown as Element), false);
  assert.equal(textNodesDeep(body as unknown as Node).some((t) => t.nodeValue === "deep"), false);
});
