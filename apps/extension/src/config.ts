declare const __APP_URL__: string;
declare const __SITE_ACCESS__: "all" | "ask";

/** Origin of the Orchesh app, set at build time from APP_URL (build.mjs). */
export const APP_ORIGIN: string = __APP_URL__;

/** WebSocket origin of the same app: wss:// (ws:// only for localhost, which build.mjs allows over http). */
export const WS_ORIGIN: string = APP_ORIGIN.replace(/^http/, "ws");

/** App page that shows the one-time pairing code. */
export const PAIR_PAGE = `${APP_ORIGIN}/settings/devices/pair`;

/** T6: drop the device token after 30 min without user activity (side panel use, gate Continue). */
export const IDLE_MS = 30 * 60_000;

/**
 * Build option ORCHESH_EXT_SITE_ACCESS (build.mjs). `all`: https sites are granted at install, so no per-site Allow
 * click; `ask`: each allow-listed site needs the side panel's Allow click (optional host permission). In both modes
 * the extension acts, snapshots, OPENs and records only on hosts of the fresh server allow-list.
 */
export const SITE_ACCESS_ALL: boolean = __SITE_ACCESS__ === "all";

/** App page of the user's site rules (the allow-list's source). */
export const RULES_PAGE = `${APP_ORIGIN}/settings/rules`;
