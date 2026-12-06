// CORE2-4 (SPEC-5 §5.3): the postcondition registry on hand-made value-blind snapshots: no browser, no DB, no value in
// clear (a value is a text hash, as the run keeps it).
import assert from "node:assert/strict";
import { test } from "node:test";
import { textHash, type SnapEl, type Snapshot } from "@orchesh/snapshot";
import { checkPost, checksOf, POST_POLL_MS, POST_TIMEOUT_MS, type ParamHashes, type Post } from "./index";

const snap = (els: Omit<SnapEl, "id">[], o: { url_path?: string; text?: string[] } = {}): Snapshot =>
  ({ page_sig: "aaaa", url_path: o.url_path ?? "/", els: els.map((e, id) => ({ id, ...e })), text_hashes: (o.text ?? []).map(textHash) });
const values = (v: Record<string, string>): ParamHashes => (p) => (v[p] === undefined ? undefined : new Set([textHash(v[p]!)]));
const run = { contact: "chinnu", message: "hi", search_query: "husn song" };
const at = (s: Snapshot, host = "whatsapp.test") => ({ snap: s, host, hashes: values(run) });

const openItem: Post = { kind: "open_item", header: "{contact}", ready: { role: "textbox", name: "Type a message" } };

test("poll: 100, 250, 500, 1000 ms (Playwright expect.poll), all within the 5 s timeout", () => {
  assert.deepEqual(POST_POLL_MS.slice(0, 4), [100, 250, 500, 1000]);
  assert.ok(POST_POLL_MS.reduce((a, b) => a + b, 0) <= POST_TIMEOUT_MS);
});

test("open_item: the header is {contact} and the ready control shows; another chat or a loading pane fails", () => {
  const chat = (header: string) => snap([{ role: "textbox", label: "Search", state: "filled" }, { role: "heading", label: header }, { role: "textbox", label: "Type a message", state: "empty" }]);
  assert.deepEqual(checkPost(openItem, at(chat("chinnu"))), { pass: true });
  const other = checkPost(openItem, at(chat("New chat 1")));
  assert.equal(other.pass, false);
  assert.ok(!other.pass && !other.reason.includes("chinnu"), "the reason names the template, never the value");
  const loading = snap([{ role: "heading", label: "Loading chat" }]);
  assert.equal(checkPost(openItem, at(loading)).pass, false);
  assert.equal(checkPost(openItem, at(snap([{ role: "heading", label: "chinnu" }]))).pass, false, "no composer: not ready");
  assert.equal(checkPost(openItem, at(snap([{ role: "heading", label: "chinnuuu" }, { role: "textbox", label: "Type a message" }]))).pass, false, "a longer name is another chat");
});

test("search: the box shows filled and the list holds a row named {contact} (when the step names one)", () => {
  const post: Post = { kind: "search", query: "{contact}", box: { role: "textbox", name: "Search" }, item: "{contact}" };
  const list = (state: "filled" | "empty", rows: string[]) => snap([{ role: "textbox", label: "Search", state }, ...rows.map((r) => ({ role: "button" as const, label: r, row: true as const }))]);
  assert.ok(checkPost(post, at(list("filled", ["chinnu", "chinnuuu"]))).pass);
  assert.equal(checkPost(post, at(list("empty", ["chinnu"]))).pass, false, "an empty box");
  assert.equal(checkPost(post, at(list("filled", ["chinnuuu"]))).pass, false, "no row named the contact");
  assert.ok(checkPost({ kind: "search", query: "{search_query}", box: { role: "textbox", name: "Search" } }, at(list("filled", []))).pass, "no item named: the box only");
});

test("type: the box read back shows filled; an empty box fails", () => {
  const post: Post = { kind: "type", box: { role: "textbox", name: "Type a message" } };
  assert.ok(checkPost(post, at(snap([{ role: "textbox", label: "Type a message", state: "filled" }]))).pass);
  assert.equal(checkPost(post, at(snap([{ role: "textbox", label: "Type a message", state: "empty" }]))).pass, false);
});

test("send: the message is a text on the page (by hash) and the composer is empty", () => {
  const post: Post = { kind: "send", contains: "{message}", composer: { role: "textbox", name: "Type a message" } };
  const page = (box: "empty" | "filled", text: string[]) => snap([{ role: "heading", label: "chinnu" }, { role: "text", shape: { len: 2, digits: false } }, { role: "textbox", label: "Type a message", state: box }], { text });
  assert.ok(checkPost(post, at(page("empty", ["hi"]))).pass);
  assert.equal(checkPost(post, at(page("filled", []))).pass, false, "the Send click did nothing");
  assert.equal(checkPost(post, at(page("empty", ["hello"]))).pass, false, "another text was sent");
  assert.equal(checkPost(post, at(page("filled", ["hi"]))).pass, false, "the box still holds text");
});

test("play: the watch heading includes {search_query} at word bounds; select / click / submit / open_url / gate", () => {
  const play: Post = { kind: "play", title: "{search_query}" };
  assert.ok(checkPost(play, at(snap([{ role: "heading", label: "Now playing husn song (official video)" }]), "youtube.test")).pass);
  assert.equal(checkPost(play, at(snap([{ role: "heading", label: "Now playing husn songs remix" }]), "youtube.test")).pass, false);
  assert.ok(checkPost({ kind: "select", box: { role: "combobox", name: "State" } }, at(snap([{ role: "combobox", label: "State", state: "filled" }]))).pass);
  const pages = { p2: { url_pattern: "https://portal.test/lite/step2", landmarks: [{ role: "heading", name: "Step 2" }] } };
  const click: Post = { kind: "click", page: "p2" };
  assert.ok(checkPost(click, { snap: snap([{ role: "heading", label: "Step 2" }], { url_path: "/lite/step2" }), host: "portal.test", hashes: values({}), pages }).pass);
  assert.equal(checkPost(click, { snap: snap([{ role: "heading", label: "Step 1" }], { url_path: "/lite/step1" }), host: "portal.test", hashes: values({}), pages }).pass, false);
  assert.ok(checkPost({ kind: "submit" }, at(snap([{ role: "heading", label: "Application submitted" }, { role: "text", label: "Reference ARN AA0712" }]))).pass);
  assert.equal(checkPost({ kind: "submit" }, at(snap([{ role: "button", label: "Submit" }]))).pass, false);
  assert.ok(checkPost({ kind: "open_url", url: "https://whatsapp.test/*" }, at(snap([]))).pass);
  assert.equal(checkPost({ kind: "open_url", url: "https://whatsapp.test/*" }, at(snap([]), "youtube.test")).pass, false);
  const login = snap([{ role: "textbox", label: "Password", secret: true }, { role: "button", label: "Login" }]);
  assert.equal(checkPost({ kind: "gate", gate: "LOGIN" }, at(login)).pass, false, "the login page is still there");
  assert.ok(checkPost({ kind: "gate", gate: "LOGIN" }, at(snap([{ role: "heading", label: "Dashboard" }]))).pass);
});

test("PC-4: a stored post reads as WebArena-style {locator, required_contents} checks, and they decide", () => {
  assert.deepEqual(checksOf(openItem), [
    { locator: { role: "heading" }, required_contents: { exact_match: "{contact}" } },
    { locator: { role: "textbox", name: "Type a message" } },
  ]);
  assert.deepEqual(checksOf({ kind: "nonsense" }), [], "an unknown kind has no check");
  // The long form wins over the short form (a recipe may carry checks only).
  const onlyChecks: Post = { kind: "open_item", checks: [{ locator: { role: "heading" }, required_contents: { exact_match: "{contact}" } }] };
  assert.ok(checkPost(onlyChecks, at(snap([{ role: "heading", label: "chinnu" }]))).pass);
  assert.ok(!JSON.stringify(checksOf(openItem)).includes("chinnu"), "checks hold templates, never a value (RC-10)");
  assert.deepEqual(checkPost(undefined, at(snap([]))), { pass: true }, "no post: the act's own check is the proof");
});
