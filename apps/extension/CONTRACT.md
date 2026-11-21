# Extension ↔ server contract (B5.2, B5.3)

The server side (B3.3 devices, B4.2 gateway) must match this. All routes are on APP_ORIGIN.
Check `Origin == EXTENSION_ORIGIN` on every route and on the WebSocket upgrade. The extension sends no cookies.

## HTTP

| Route | Auth | Request | Response |
|---|---|---|---|
| `POST /api/extension/pair` | none (one-time code, short TTL, rate-limited) | `{ code: /^[A-Z0-9]{8}$/, deviceLabel: 1–60 chars trimmed, extVersion }` | 200 `{ deviceToken }` (opaque, 32–512 printable ASCII, maps to an `extension_sessions` row); 429 rate limited; other 4xx bad/expired code |
| `GET /api/extension/allowlist` | `Authorization: Bearer <deviceToken>` | — | 200 `{ hosts: string[] }` (≤ 500 exact lowercase hostnames, https except `localhost`); 401 → device dropped; any other failure → no site allowed |
| `POST /api/extension/runs/:runId/token` | Bearer | — | 200 `{ jwt }` (short-lived; run_id, extension_sessions id, account); 401 → device dropped; 403/404/409/410 → run not active, extension forgets it; other → retry with backoff |
| `POST /api/extension/logout` | Bearer | `{ reason: "unpair" \| "idle" }` | Sets `extension_sessions.status` = `revoked` (unpair) / `expired` (idle). Best effort. |

Pairing page `/settings/devices/pair` shows the 8-character code. Revoke → close open sockets with 4003, 401 on later HTTP calls.

## WebSocket

- URL: `${APP_ORIGIN with http→ws}/ws?token=<jwt>` (`wss://`; `ws://` only for localhost). JWT is used once, for the upgrade; every reconnect fetches a new one; the server resumes at the last confirmed step.
- Every frame passes `zExtMessage` (`packages/shared/src/schemas.ts`) and carries `seq`: per connection, per direction, starts at 1, strictly increasing, on every frame (extra key where the schema has none). `result.seq` does not echo the `do`.
- Server → extension: `do`, `gate`. Extension → server: `snapshot`, `result`, `gate`, `continue`.
- The extension drops invalid JSON, schema failures and frames whose `run_id` differs from the active run.

| Close code | Sent by | Meaning |
|---|---|---|
| 1000 | server | Run finished; extension forgets the run |
| 4001 | server | JWT bad or expired; extension retries |
| 4003 | server | Device revoked; extension drops the token |
| 4004 | server | Run not active; extension forgets the run |
| 4400 | extension | Server frame seq replay / out of order; extension reconnects |
| 1000 | extension | Logout or run switch |

## Run start

The app page calls `chrome.runtime.sendMessage(<extension id>, { t: "run", run_id: <uuid> })` (`externally_connectable`, sender origin checked). Reply `{ ok: true }` or `{ ok: false, error: "not_paired" }`.

## Worker ↔ content script (snapshot)

`chrome.tabs.sendMessage(tabId, { type: "snapshot", staticSet: string[] /* 16-hex fnv64, ≤ 20000 */, page_sig?: string }, { frameId: 0 })`
→ `{ ok: true, snapshot: { page_sig, url_path, els, text_hashes }, epoch }` or `{ ok: false, error: "bad_request" | "snapshot_failed" }`.
`text_hashes` is for the server's static-text counter only; never pass it to `toTable()` or the AI.
The worker wraps the reply as `{ t: "snapshot", run_id, seq, snapshot }`.
