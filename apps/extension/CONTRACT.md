# Extension ↔ server contract (B5.2, B5.3, B5.4)

The server side (B3.3 devices, B4.2 gateway) must match this. All routes are on APP_ORIGIN.
Check `Origin == EXTENSION_ORIGIN` on every route and on the WebSocket upgrade. The extension sends no cookies.

## HTTP

| Route | Auth | Request | Response |
|---|---|---|---|
| `POST /api/extension/pair` | none (one-time code, short TTL, rate-limited) | `{ code: /^[A-Z0-9]{8}$/, deviceLabel: 1–60 chars trimmed, extVersion }` | 200 `{ deviceToken }` (opaque, 32–512 printable ASCII, maps to an `extension_sessions` row); 429 rate limited; other 4xx bad/expired code |
| `GET /api/extension/allowlist` | `Authorization: Bearer <deviceToken>` | — | 200 `{ hosts: string[] }` (≤ 500 exact lowercase hostnames, https except `localhost`); 401 → device dropped; any other failure → no site allowed |
| `POST /api/extension/runs/:runId/token` | Bearer | — | 200 `{ jwt }` (short-lived; run_id, extension_sessions id, account); 401 → device dropped; 403/404/409/410 → run not active, extension forgets it; other → retry with backoff |
| `GET /api/extension/runs/:runId/files/:docKey` | Bearer | `docKey` = the act's `file` (`docs.<key>`) | 200 body = file bytes, `Content-Type` one of `application/pdf`, `image/jpeg`, `image/png`, `application/json`, `application/xml`, `text/xml`, `application/zip`; ≤ 10 MB. Only for the active run of this device, only a file the run's step names. Any other answer → `file_unavailable`. Never cached (`Cache-Control: no-store`). |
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

## Executor (B5.4)

The server runs one act at a time: it sends one `do`, waits for its `result` (+ `snapshot`), then decides the next.

**`do` frame extras** (top-level keys beside the schema's, read from the raw frame like `seq`; never put them in `act`, so `act` stays value-free and safe to log):

| Key | Type | When | Meaning |
|---|---|---|---|
| `epoch` | int ≥ 0 | every act with `target_id` | `epoch` of the `snapshot` frame the server resolved `target_id` on. Not the page's current epoch → `stale_target`. |
| `value` | string ≤ 4096 | `TYPE`, `SELECT` | The swapped-in real value (B4.4), sent once. For `SELECT`: an option's `value` or its label. Never logged on either side. |
| `wait_ms` | int 0–10000 | `WAIT` | Default 1000. |
| `static_set`, `page_sig` | as in the snapshot request | optional | Used for the snapshot taken after the act. Absent → empty set. |

`value_ttl_ms` (schema, ≤ 30000, default 30000): the extension drops a value older than this from the frame's **receive** time (the frame has no issued time) → `value_expired`.

**Ops.** `CLICK`, `TYPE`, `SELECT`, `UPLOAD`, `SCROLL` with `target_id` act on the live element of that snapshot id. `SCROLL` without `target_id` scrolls the page by 80 % of a screen. `WAIT` runs in the worker. `DONE` / `BLOCKED` are never sent (→ `invalid_act`). Start of run and every reconnect: send `do` `WAIT` with `wait_ms: 0` to get a snapshot.

**Checks in the page**, in order: zod; epoch; element still in the page; scroll into view; occlusion (except `UPLOAD`): the hit element at the centre must be the target, inside it, or inside one of its labels, else `occluded`; `CLICK` refuses gate-looking controls (submit, pay, e-sign, OTP, captcha, login, Aadhaar, DSC, EVC); `TYPE` refuses password fields (`gate`).

**Reply.** The worker sends `result` `{ ok, failure? }`, then a `snapshot` frame with extra top-level `epoch` (int; the freshness token for the next `do`). When no snapshot can be taken it sends only `result` with `ok: false` and `failure` `no_page` or `snapshot_failed` (the act may have run: do not re-type, go to the human).

| `failure` | Meaning |
|---|---|
| `invalid_act` | Act or extras failed validation, a value is missing, or the op is not runnable |
| `stale_target` | Epoch differs (newer snapshot, page reloaded) or the element left the page |
| `occluded` | Something covers the target (modal, overlay) |
| `gate` | Gate-looking control or password field: human only (R1) |
| `no_match` | Wrong element kind for the op, disabled/read-only, or `SELECT` option not found |
| `value_expired` | Value older than its TTL |
| `file_unavailable` | File route failed, unsupported type or too big |
| `exec_error` | The page threw while acting |
| `no_page` | No allowlisted run tab or no content script reply |
| `snapshot_failed` | The page did not settle in 15 s, left the allowlist, or the snapshot failed |

## Worker ↔ content script (do)

`chrome.tabs.sendMessage(tabId, { type: "do", act, epoch?, value?, deadline? /* ms since 1970 */, file?: { name, mime, b64 } }, { frameId: 0 })`
→ `{ ok: true }` or `{ ok: false, failure }`. No page text in either direction. The page drops `value` and `file` from the message on receipt and from its copy right after use.

## Pause and stop (B5.5)

`ext-messages.schema.json` has no pause/stop frame, so the side panel uses HTTP (Bearer device token, no body):

| Route | Server effect |
|---|---|
| `POST /api/extension/runs/:runId/pause` | Run status → `paused` (stays at its current step) |
| `POST /api/extension/runs/:runId/stop` | Run status → `stopped`; server closes the socket with 1000 |

Gates: the extension runs `detectGates` (`src/page/gates.ts`) on every fresh snapshot. On a hit it sends `{ t: "gate", gate }`
and refuses every `do` with `result.failure = "gate"` until the user presses Continue (`{ t: "continue" }`).
A server `gate` frame opens the same state.
