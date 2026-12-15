// Live run 7 (yt-play-l2, main 9ba4593): the Mix link, the playlist note and the values a played item's title is checked by.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPost } from "@orchesh/resolver";
import { textHash, type Snapshot } from "@orchesh/snapshot";
import { ASKS_FOR_LIST, lastPlayPost, PLAY_MOVED_NOTE, playNames, PLAYLIST_NOTE } from "./training";

test("live run 7: the last step's play check only (a later step may leave the video)", () => {
  assert.deepEqual(lastPlayPost([{ post: { kind: "search" } }, { post: { kind: "play", title: "{song}" } }]), { kind: "play", title: "{song}" });
  assert.equal(lastPlayPost([{ post: { kind: "play", title: "{song}" } }, { post: { kind: "click" } }]), undefined);
  assert.equal(lastPlayPost([{}]), undefined);
  assert.equal(lastPlayPost([]), undefined);
});

test("live run 7: a played item is looked for by the play step's value, then every filled value, never a secret", () => {
  const names = playNames({ kind: "play", title: "{song}" }, new Set(["session.search_term", "session.song", "session.password", "file.x"]));
  assert.deepEqual(names, ["song", "search_term"]);
  assert.deepEqual(playNames(undefined, new Set(["session.song"])), ["song"], "no play step (a thumbnail with no label was clicked): the run's values");
});

test("live run 7: 'Rihanna - Don't Stop The Music' holds neither 'Jai Ho' nor the search words; 'A.R. Rahman - Jai Ho' does", () => {
  const vals: Record<string, string> = { song: "Jai Ho", search_term: "Jai Ho by A.R. Rahman" };
  const hashes = Object.assign((p: string) => (vals[p] ? new Set([textHash(vals[p]!)]) : undefined), {});
  const page = (heading: string) => ({ snap: { url_path: "/watch", page_sig: "x", els: [{ id: 0, role: "heading", label: heading }], text_hashes: [] } as unknown as Snapshot, hashes });
  const held = (h: string) => ["song", "search_term"].some((n) => checkPost({ kind: "play", title: `{${n}}` }, page(h)).pass);
  assert.equal(held("Rihanna - Don't Stop The Music"), false);
  assert.equal(held("A.R. Rahman - Jai Ho"), true);
  assert.equal(held("Jai Ho! (You Are My Destiny)"), true, "a mark after the words still bounds them");
});

test("live run 7: the notes name the mark and hold no value; an order for a Mix may open one", () => {
  assert.match(PLAYLIST_NOTE("play the song", 12), /element 12 opens a playlist or Mix \(marked opens-playlist\)/);
  assert.match(PLAY_MOVED_NOTE("the song plays"), /DONE refused, the item open now is not the one you played/);
  assert.ok(ASKS_FOR_LIST.test("play the husn song mix on youtube"));
  assert.ok(ASKS_FOR_LIST.test("open my workout playlist"));
  assert.ok(!ASKS_FOR_LIST.test("on youtube search the song jai ho by ar rahman and play it"));
});
