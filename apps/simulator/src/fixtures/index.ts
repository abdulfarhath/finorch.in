// Fixture pages, shared by the simulator (served for the Playwright e2e) and the CORE2-0 scenario bench
// (apps/web/src/bench, loaded in jsdom in process). Synthetic only, no real data.
export { chatFixture } from "./chat.ts";
export { mailFixture } from "./mail.ts";
export { WA_CONTACTS, waListOrder, waPage, waWorld, type WaOptions, type WaState } from "./wa.ts";
export { ytPage, ytResults, ytWorld, type YtOptions, type YtState } from "./yt.ts";
