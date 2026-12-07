declare const __APP_URL__: string;
declare const __SITE_ACCESS__: "all" | "ask";
declare const __EXT_BUILD__: string;

/** Origin of the Orchesh app, set at build time from APP_URL (build.mjs). */
export const APP_ORIGIN: string = __APP_URL__;

/** WebSocket origin of the same app: wss:// (ws:// only for localhost, which build.mjs allows over http). */
export const WS_ORIGIN: string = APP_ORIGIN.replace(/^http/, "ws");


/** T6: drop the device token after 30 min without user activity (side panel use, gate Continue), never during a run (idle.ts). */
export { IDLE_MS } from "./idle.ts";

/** A4: this build's id (`<sha>[+dirty]@<MMDD-HHMMSS>`), set by build.mjs. The protocol is PROTOCOL_VERSION of @orchesh/shared, bundled in. */
export const EXT_BUILD: string = __EXT_BUILD__;

/**
 * Build option ORCHESH_EXT_SITE_ACCESS (build.mjs). `all`: https sites are granted at install, so no per-site Allow
 * click; `ask`: each allow-listed site needs the side panel's Allow click (optional host permission). In both modes
 * the extension acts, snapshots, OPENs and records only on hosts of the fresh server allow-list.
 */
export const SITE_ACCESS_ALL: boolean = __SITE_ACCESS__ === "all";
