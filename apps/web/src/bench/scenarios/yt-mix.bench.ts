/**
 * Live run 7 (yt-play-l2, main 9ba4593): "on youtube search the song jai ho by ar rahman and play it". The explorer clicked the
 * first result that held the song's name, YouTube's "Mix" radio (/watch?v=…&list=RD…&start_radio=1). The song opened (its
 * check passed), then the Mix played on by itself (index 2, 3, 4) and the run said "I opened the song" while the tab showed
 * "Rihanna - Don't Stop The Music" (false Done). The results here put a Mix first (simulator yt fixture `mix`).
 *
 * Rows:
 *   ytMix:playlist-link-sent-back-once   the page table marks the Mix links `opens-playlist`; a CLICK on one is not sent
 *                                        (sent back once with the note), the plain result is played, the run is done.
 *   ytMix:done-refused-when-the-video-moved-on   the run plays the Mix anyway (second try goes ahead), the Mix moves on to
 *                                        another song; DONE is refused by code (the played title is checked again), the
 *                                        plain result is played, the run is done on the right song.
 *   ytMix:an-order-for-a-mix-may-open-it the order asks for the Mix: no note, the Mix is opened at once.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { lastRun, ytOrder } from "../harness/flows";
import { liteScript, siteScript, whatsappScript, youtubeScript, type ExploreAnswer, type ExplorerView } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const YT = "play husn song on youtube";
const tabUrl = (w: World) => w.ext.tab?.url ?? "";
const watching = (w: World) => String(w.probe(w.ext.tab)?.watching ?? "");
const notes = (w: World, re: RegExp) => w.model.byTool("explore_act").filter((r) => re.test(r.text)).length;

/** As the live model did: on the results, the FIRST link that holds the song (the Mix); the plain one only after a note says so. */
function mixFirst(w: World, o: { moveOn?: boolean; insist?: boolean } = {}) {
  const base = youtubeScript();
  let moved = false;
  let refused = false;
  return (v: ExplorerView): ExploreAnswer => {
    if (v.url.startsWith("/watch")) {
      // The Mix plays on by itself: the next look shows another song (the live tab's index=4).
      if (o.moveOn && /[?&]list=/.test(tabUrl(w)) && !moved) {
        moved = true;
        const h = w.ext.tab!.document.getElementById("now")!;
        h.textContent = "Now playing Other Artist - Other Song";
        return { op: "SCROLL", reason: "watch the video" };
      }
      if (/DONE refused, the item open now is not the one you played/.test(v.lastError)) {
        refused = true;
        return { op: "OPEN", url: "https://youtube.test/results?search_query=husn+song", reason: "back to the results" };
      }
      return { op: "DONE", reason: "the video plays" };
    }
    if (v.url.startsWith("/results")) {
      const links = v.rows.filter((r) => r.role === "link" && (r.label ?? "").includes("session.search_query"));
      const plain = links.find((r) => !/opens-playlist/.test(r.line));
      const sentBack = /opens a playlist or Mix/.test(v.lastError);
      const pick = refused || (sentBack && !o.insist) ? plain : links[0];
      return pick ? { op: "CLICK", target_id: pick.id, reason: "play the video" } : { op: "STUCK", reason: "no result fits" };
    }
    return base(v);
  };
}

const use = (w: World, yt: (v: ExplorerView) => ExploreAnswer) => {
  const s = siteScript({ wa: whatsappScript(), yt, lite: liteScript() });
  w.model.use({ explore_act: (req: Parameters<typeof s>[0]) => s(req) });
};

scenario("ytMix:playlist-link-sent-back-once", { world: { yt: { mix: true } } }, async (w) => {
  use(w, mixFirst(w));
  const run = await ytOrder(w, YT);
  assert.equal(run?.status, "done", `the run ends done (${run?.status})`);
  assert.ok(w.model.byTool("explore_act").some((r) => /opens-playlist/.test(r.text)), "the table marks the Mix links");
  assert.equal(notes(w, /opens a playlist or Mix/), 1, "sent back once with the note");
  assert.doesNotMatch(tabUrl(w), /[?&]list=/, "the plain video is open, not the Mix");
  assert.match(watching(w), /^Now playing husn song/i);
  assert.ok(!w.ext.acts.some((a) => a.op === "CLICK" && /^Mix/.test(a.label ?? "")), "the Mix link was never clicked");
});

scenario("ytMix:done-refused-when-the-video-moved-on", { world: { yt: { mix: true } } }, async (w) => {
  use(w, mixFirst(w, { moveOn: true, insist: true }));
  const run = await ytOrder(w, YT);
  assert.ok(w.ext.acts.some((a) => a.op === "CLICK" && /^Mix/.test(a.label ?? "") && a.reply === "ok"), "the second CLICK on the Mix went ahead");
  assert.equal(notes(w, /DONE refused, the item open now is not the one you played/), 1, "the DONE on the moved-on video was refused by code");
  assert.equal(run?.status, "done", `then the plain result is played and the run ends done (${run?.status})`);
  assert.match(watching(w), /^Now playing husn song/i, "the right song is open at the end");
  assert.doesNotMatch(tabUrl(w), /[?&]list=/);
});

scenario("ytMix:an-order-for-a-mix-may-open-it", { world: { yt: { mix: true } } }, async (w) => {
  use(w, mixFirst(w));
  await ytOrder(w, "play the husn song mix on youtube");
  assert.equal(notes(w, /opens a playlist or Mix/), 0, "an order that asks for a Mix is not sent back");
  assert.match(tabUrl(w), /[?&]list=/, "the Mix is open");
  assert.equal((await lastRun(w))?.status, "done");
});
