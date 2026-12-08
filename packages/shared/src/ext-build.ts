/**
 * A4 (D-core3-a4-1): the owner always runs the right extension. The extension says which wire protocol and which
 * build it is in the first frame of every socket (`hello`); the server compares. Client-safe (no node imports): the
 * server gateway, the app's status dot and the extension side panel all use it.
 *
 * PROTOCOL_VERSION: bump it by one whenever a frame changes in a way an older extension cannot follow (a new
 * required field, a new frame the loop waits for, a changed meaning). A different protocol = the run is refused until
 * the extension is rebuilt and reloaded. The build id (`<sha>[+dirty]@<MMDD-HHMMSS>`, set by apps/extension/build.mjs)
 * differs on every build: the same protocol with another build is only a soft line.
 */
export const PROTOCOL_VERSION = 2; // 2: feature #7 `extract` / `extract_reply` frames

/** The one line shown in the chat, the side panel and the app's extension dot when the protocols differ. */
export const EXT_OUTDATED_LINE = "Your FINORCH extension is out of date: rebuild and reload it.";
/** The soft line: same protocol, another build. */
export const EXT_BUILD_DIFFERS_LINE = "The extension build is not the latest code. It still works; rebuild and reload it when convenient.";

export type ExtHello = { protocol: number; build: string };
export type HelloVerdict = "ok" | "soft" | "outdated";

/** The commit part of a build id (`abc1234+dirty@1207-101500` -> `abc1234`); null when the build has none. */
export const buildSha = (build: string): string | null => /^([0-9a-f]{7,12})(?:\+dirty)?@/.exec(build)?.[1] ?? null;

/**
 * Structure only: the integer protocol decides (no hello at all = a build from before A4 = outdated); same protocol
 * but another commit than the server's = soft. An unknown commit on either side never warns.
 */
export function helloVerdict(hello: ExtHello | null, server: { protocol: number; sha: string | null }): HelloVerdict {
  if (!hello || hello.protocol !== server.protocol) return "outdated";
  const mine = buildSha(hello.build);
  return mine !== null && server.sha !== null && mine !== server.sha ? "soft" : "ok";
}
