declare const __APP_URL__: string;

/** Origin of the Orchesh app, set at build time from APP_URL (build.mjs). */
export const APP_ORIGIN: string = __APP_URL__;

/** WebSocket origin of the same app: wss:// (ws:// only for localhost, which build.mjs allows over http). */
export const WS_ORIGIN: string = APP_ORIGIN.replace(/^http/, "ws");

/** App page that shows the one-time pairing code. */
export const PAIR_PAGE = `${APP_ORIGIN}/settings/devices/pair`;

/** T6: drop the device token after 30 min without user activity (side panel use, gate Continue). */
export const IDLE_MS = 30 * 60_000;
