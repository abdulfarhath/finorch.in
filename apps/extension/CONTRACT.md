# Extension ↔ server contract (B5.2–B5.8)

The server side (B3.3 devices, B4.2 gateway) must match this. All routes are on APP_ORIGIN.
Check `Origin == EXTENSION_ORIGIN` on every route and on the WebSocket upgrade. The extension sends no cookies.

## HTTP

| Route | Auth | Request | Response |
|---|---|---|---|
| `POST /api/extension/pair` | none (one-time code, short TTL, rate-limited) | `{ code: /^[A-Z0-9]{8}$/, deviceLabel: 1–60 chars trimmed, extVersion }` | 200 `{ deviceToken }` (opaque, 32–512 printable ASCII, maps to an `extension_sessions` row); 429 rate limited; 403 extension origin not accepted (`not_allowed`); 426 `{ error: "extension_too_old", minVersion }` when `MIN_EXTENSION_VERSION` is set (`too_old`, the code is not used up); other 4xx bad/expired code. Every Bearer route also takes the optional request header `x-ext-version` and can answer 426. |
| `GET /api/extension/allowlist` | `Authorization: Bearer <deviceToken>` | — | 200 `{ hosts: string[] }` (≤ 500 exact lowercase hostnames, https except `localhost`); 401 → device dropped; any other failure → no site allowed |
| `POST /api/extension/runs/:runId/token` | Bearer | — | 200 `{ jwt }` (short-lived; run_id, extension_sessions id, account); 401 → device dropped; 403/404/409/410 → run not active, extension forgets it; other → retry with backoff |
| `GET /api/extension/runs/:runId/files/:docKey` | Bearer | `docKey` = the act's `file` (`docs.<key>`) | 200 body = file bytes, `Content-Type` one of `application/pdf`, `image/jpeg`, `image/png`, `application/json`, `application/xml`, `text/xml`, `application/zip`; ≤ 10 MB. Only for the active run of this device, only a file the run's step names. Any other answer → `file_unavailable`. Never cached (`Cache-Control: no-store`). |
| `POST /api/extension/runs/:runId/evidence` (B4.5) | Bearer | Body = PNG bytes (`Content-Type: image/png`, ≤ 16 MB); headers `x-evidence-kind` (one of `evidenceKind` in `@orchesh/shared`: the extension sends `screenshot` or `receipt`) and optional `x-step-id` (`/^[a-zA-Z0-9_.-]{1,64}$/`, the recipe step) | 201. Only for the active run of this device. Server stores it in the BlobStore and writes one `evidence` row (`masked = true`, sha256). The extension sends each image once and does not retry or keep it. |
| `POST /api/extension/runs/:runId/evidence/missing` (B5.6) | Bearer, JSON | `{ kind, reason, step_id? }` = `zEvidenceMissing` (`src/messages.ts`): `kind` one of `evidenceKind` (the extension sends `screenshot` or `receipt`); `reason` one of `no_grant`, `not_visible`, `mask_failed`, `capture_failed`, `upload_failed`; `step_id` as `x-step-id` | 2xx. Same run checks as the evidence route (also the 120 s late-receipt window). The server records that this moment has no screenshot and why (see "Evidence"). Sent once per lost moment, best effort, no retry. No page content. **Not built on the server yet.** |
| `GET /api/extension/runs/:runId/sheet` (B5.7) | Bearer | — | 200 `{ mode, fields: [{ bind, label, role, pages, section, valid }] }` (`role` = fieldmap role, `pages` = recipe page signatures where this client's run types the field; the panel ticks a row on those pages only) strict rows in recipe order, no values; `section` is `Page <n>` (the recipe page where the field is first typed) or empty; panel shows it only when `mode === "prepare_check"`; `no-store` |
| `POST /api/extension/runs/:runId/sheet/copy` (B5.7) | Bearer, JSON | `{ bind }` | 200 `{ value }` (≤ 4096, `no-store`) only in prepare_check for a valid sheet row; one audit row per copy, never the value; 401 → device dropped |
| `GET /api/extension/teach/:sessionId/binds` (B5.8) | Bearer | — | 200 `{ salt: 16–64 lowercase hex, binds: [{ bind, hash }] }` (≤ 1000; `hash` = 16-hex fnv64, see "Teach recorder"); only for an open Teach session of this account; `no-store`. Any other answer → Teach does not start (`failed`). |
| `POST /api/extension/teach/:sessionId/trace` (B5.8) | Bearer, JSON | `{ events }` = `zTrace` (`@orchesh/shared`, 1–5000 events) | 2xx accepted. Validate with `zTrace`. Sent once, at Teach stop; no retry. |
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

The app page calls `chrome.runtime.sendMessage(<extension id>, { t: "run", run_id: <uuid> })` (`externally_connectable`, sender origin checked). Reply `{ ok: true }` or `{ ok: false, error: "not_paired" | "busy" }` (`busy` = a Teach session is recording).

The same path takes `{ t: "teach", session_id: <uuid> }` and `{ t: "teach_stop", session_id: <uuid> }` (B5.8, see "Teach recorder").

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
| `step_id` | string `/^[a-zA-Z0-9_.-]{1,64}$/` | every act (B5.6) | Recipe step id; sent back as `x-step-id` on evidence uploads. |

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

Gates: the extension runs `scanGates` (`@orchesh/snapshot`, re-exported by `src/page/gates.ts`) on every fresh snapshot. On a hit it sends `{ t: "gate", gate }` and refuses every `do` with `result.failure = "gate"` until the user presses Continue (`{ t: "continue" }`); a server `gate` frame opens the same state — except on a fill-first page (captcha is the only gate and the page has ordinary fields): there only gate controls are refused, and the gate opens on the server's `gate` frame or on the first refused gate control (the extension then sends `gate` before the `result`). A link or tab alone never opens a gate (A-67).

## Evidence (B5.6, docs/03 §5)

The schema has no capture op: the worker triggers the three moments itself from state it already has.

| Moment | Trigger in the worker | `x-evidence-kind` | `x-step-id` |
|---|---|---|---|
| After a form page is filled | Before a `CLICK` on a `button`/`link`/`tab` of the snapshot the server acted on (`epoch` matches), when a `TYPE`/`SELECT`/`UPLOAD` succeeded since the last such capture | `screenshot` | step of the last fill |
| Before final submit | A `SUBMIT`/`DSC`/`EVC` gate opens (detected on the page or a server `gate` frame); captured just before it opens, once per `page_sig` | `screenshot` | step of the `do` that led there |
| Result page (ARN / receipt) | After Continue on that gate: the first fresh snapshot with no gate and a different `page_sig` | `receipt` | the final gate's step |
| During any gate | Never | — | — |

The server must send at least one `do` (e.g. `WAIT` with `wait_ms: 0`) after Continue on a final gate, or moment 3 has no snapshot to fire on.
The receipt PDF (docs/03 §5) is not part of this route's PNG upload.

**Capture grant.** `chrome.tabs.captureVisibleTab` works only with `activeTab` in force on the tab, or with `<all_urls>`. A host grant for the page's own site is not enough (Chromium `PermissionsData::CanCaptureVisiblePage`), and `<all_urls>` is ruled out (docs/11 T8). So a capture needs both:

| Grant | Given by | Lasts |
|---|---|---|
| Host permission for the allowlisted site | **Allow** in the side panel (`chrome.permissions.request`, one site at a time) | Until the user removes it or the site leaves the server list |
| `activeTab` on the run tab | A click on the Orchesh toolbar icon, or its keyboard shortcut (`_execute_action`, suggested `Alt+Shift+O`), while the run tab is in front. A click inside the side panel does not count for Chrome | Until that tab goes to another origin or closes |

The worker handles the toolbar click itself (`chrome.action.onClicked`: opens the side panel, records `tabId → origin` in storage.session `captureGrant`) and drops the record when the tab leaves that origin or closes, or when the browser refuses a capture. storage.session `evidence` = `{ runId, state: "on" | "no_grant" | "no_tab", missed }` (worker writes at run start, after every act and on a grant change; side panel reads). The side panel shows it as "Evidence screenshots": amber with what to do while the state is not `on`, and the count of moments without a screenshot. Removed when the run ends.

**Capture, fail closed.** The run tab must be the active tab of its window, loaded and allowlisted, before and after the capture, and must hold the capture grant.

1. The worker sends `chrome.tabs.sendMessage(tabId, { type: "mask", op: "on", epoch, ids }, { frameId: 0 })`. `ids` = snapshot ids with role `textbox`, `combobox`, `file`, or `secret`, plus every element with no kept `label` (text that is not a label and not yet static text: it may be a client value the portal echoes). `epoch` must be the page's current epoch.
2. The page covers those refs with opaque boxes. It also covers every value-bearing element in the DOM (inputs except checkbox/radio/buttons, textarea, select, contenteditable, ARIA textbox/combobox/listbox), every iframe/embed/object, and every text matching the snapshot value regex.
3. The boxes sit in a closed shadow root inside a manual popover (top layer). The page waits two frames and replies `{ ok }`.
4. Only on `ok: true` the worker calls `chrome.tabs.captureVisibleTab(windowId, { format: "png" })`.
5. The worker then always sends `{ type: "mask", op: "off" }`. The reply `{ ok: false }` means the mask was gone or the layout moved while it was up, and the image is dropped. The page removes the mask by itself after 5 s.
6. The worker uploads the PNG once, zeroes the bytes when the POST ends, and keeps nothing.

**A moment without a screenshot** is never silent. The worker adds 1 to `evidence.missed` (shown in the side panel) and POSTs `/evidence/missing` with the moment's `kind`, `step_id` and one `reason`:

| `reason` | Meaning |
|---|---|
| `no_grant` | `activeTab` is not in force on the run tab (no toolbar click since the tab came to this site), or the browser refused the capture for that reason. Nothing is masked or captured |
| `not_visible` | The run tab was not the loaded, allowlisted, front tab of its window before or after the capture |
| `mask_failed` | The mask did not go up, or was gone / the layout moved when it came down |
| `capture_failed` | The browser returned no PNG for another reason (e.g. its 2 captures per second limit) |
| `upload_failed` | The evidence POST did not return 2xx |

A moment skipped by design (a gate is open; no snapshot yet) is not reported. A run does not wait for the capture grant: the side panel asks for it at run start and again as soon as the run tab is on a new site, but acts go on.

## Prepare + check (B5.7, R11)

The worker learns the run mode from `GET /runs/:runId/sheet` once per run start / wake (cached in memory and in storage.session `runSheet`: labels and bind names only).

- **R11 backstop.** While the run is `prepare_check`, the worker refuses every `do` except `WAIT` with `result.failure = "invalid_act"` (the server is the first line; this is the second). When the mode cannot be learned (sheet route failed), it fails closed the same way and retries the fetch on the next `do`.
- storage.session `sheetState`: `{ [bind]: FieldState }`, written by the worker after each snapshot of a prepare_check run; a missing bind shows "Not on this page". A sheet row matches the first snapshot element of a field role (`textbox`, `combobox`, `checkbox`, `radio`, `file`) whose label equals the row `label` (case- and space-insensitive, exact). No values. Removed on run end, run switch, Stop and logout.

## Teach recorder (B5.8, docs/05 §2)

| Step | Who | What |
|---|---|---|
| Start | App → worker | `{ t: "teach", session_id }`. Reply `{ ok: true }` or `{ ok: false, error }`: `not_paired`; `busy` (a run is active, or another session is recording); `no_hosts` (allowlist not readable); `no_tab` (no open tab on an allowed host; `detail` = the hosts the worker sees); `no_recorder` (tab found, recorder did not start; `detail` = why, Chrome's message when there is one); `binds_failed` (binds route failed; `detail` = HTTP status). The worker refetches the allowlist at each Teach start, run start and site grant. The same session again → `{ ok: true }`. |
| Tab | Worker | The allowlisted tab used last (never the app's own tab). A run and a Teach session never overlap: `run` is refused with `busy` while recording, the executor never acts on the Teach tab. |
| Binds | Worker → app | `GET /teach/:sessionId/binds`. Salt and hashes stay in memory only (worker for the session, page recorder for the recording); never in storage. |
| Record | Worker → page | `{ type: "record_start", salt, binds, staticSet: [], page_sig? }` → `{ ok: true }` or `{ ok: false, error: "bad_request" }`. Re-sent after each full page load of the Teach tab (a second `record_start` on a live page flushes what it has first). |
| Events | Page → worker | `chrome.runtime.sendMessage({ type: "record_events", events: TraceEvent[] })` every 50 events and on `pagehide`. Accepted only from the Teach tab's top frame of this extension, validated with `zTraceEvent`; buffered in worker memory (cap 5000). Counts as user activity for the idle logout. |
| Stop | App or side panel → worker | `{ t: "teach_stop", session_id }` (reply `{ ok: true }` after the upload, else `{ ok: false, error: "failed" }`), or the side panel's Stop while no run is active. The worker sends `{ type: "record_stop" }` → `{ ok: true, events }`, appends them, and POSTs `{ events }` (checked with `zTrace`) to `/teach/:sessionId/trace` once. Logout discards the recording. |

**Bind hash.** `hash = fnv64(salt + v)` where `v` = the profile value lower-cased, whitespace runs collapsed to one space, trimmed (= `bindHash(salt, value)` in `src/page/recorder.ts`, `textHash` from `@orchesh/snapshot`). The server makes a fresh random salt per session. Unsalted hashes of short values (PAN) could be brute-forced; the salt closes that. The page hashes each typed value, compares, and drops it; only the matching bind name (or `bind: null, unmatched: true`) leaves the page.

## Idle logout: what counts as activity

The device token is dropped after 30 minutes without user activity (`IDLE_MS`). Activity = side panel use (pointer or key), Continue, Teach recording events, and work in the run's portal tab: two snapshot polls in a row (`do` WAIT, no other act between them) that show another page or other field states. The run itself is kept on the server; after pairing again, **Open in extension** on the app's run page sends `{ t: "run", run_id }` for the live run.
