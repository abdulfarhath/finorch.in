# Extension ↔ server contract (fix kit v3: FX5.3, FX5.5, FX7.1)

For the server developer. You do not need to read the extension to implement the other side.
Source of truth for frame shapes: `prompts/schemas/ext-messages.schema.json` (the kit schema plus the **EXT**
additions of §11), validated at runtime by `packages/shared/src/ext-protocol.ts` (`zServerFrame`, `zClientFrame`,
`zRunAct`, `zDoExtra`, exported from `@orchesh/shared`). Everything marked **EXT** is an extension of the kit schema.

Words (DECISIONS F-21, 2026-12-01): the panel says FINORCH / agent / subagent / helper, "your turn" for a gate and
"learning" for training. Frame and message **types, field names and mode values are unchanged** (`gate`,
`training`, `demo`, `teach`, `session_id`, ...): only labels on screen changed.

Rules that hold everywhere:

- **No value ever crosses to the server from the extension** (R2/R3). The server sends a real value only inside a
  `do` frame (`value` extra, §4), once, at typing time. The extension never logs, stores or echoes it.
- All routes are on `APP_ORIGIN`. Check `Origin == EXTENSION_ORIGIN` on every route and on the WebSocket upgrade.
  The extension sends no cookies. Every Bearer route takes the optional header `x-ext-version` and may answer 426.
- The extension acts only on hosts that are on the **fresh server allow-list** (read at every start), only in the
  run tab (or the demo tab), only in the top frame and same-origin child frames. No `<all_urls>`. Manifest
  permissions: `sidePanel`, `scripting`, `storage`, `alarms`, `activeTab`; **optional** `downloads` (D-158: asked for
  only when the user turns "Keep files the site downloads as evidence" on, §10; never at install). Hosts `https://*/*`, `http://localhost/*`
  by build option `ORCHESH_EXT_SITE_ACCESS` (D-96): `ask` = optional, the user grants each host in the side panel
  (**allow**) and the extension also checks that grant; `all` (default for a localhost `APP_URL`) = granted at
  install, no Allow click, and the allow-list is the only limit.
  **C3a (D-157)**: `http://localhost:9000/*` and `http://127.0.0.1:9000/*` (TallyPrime on the user's computer) are
  optional host permissions in EVERY build (also `all`), asked only from the app's TallyPrime [connect] (§12). In `all`
  the simulator grant `http://localhost/*` matches any localhost port (so also :9000); Tally is fetched only on
  `127.0.0.1:9000`, which no install grant covers.

## 1. Channels

| Channel | Direction | Used for |
|---|---|---|
| `chrome.runtime.sendMessage(extId, msg)` from an app page (`externally_connectable`) | app page → extension, with a reply | pairing `status` / `pair`, start a run (`start`), v2.1 `run`, Teach `teach` / `teach_stop`, keep downloads `downloads` / `downloads_status` (§3) |
| HTTP, `Authorization: Bearer <deviceToken>` | extension → server | pairing, allow-list, run token, files, binds, evidence, sheet, trace, stop (§2) |
| WebSocket `/ws?token=<jwt>` (one per run) | both | every run frame (§4–§8) |

## 2. HTTP routes

| Route | Request | Response / meaning |
|---|---|---|
| `POST /api/extension/pair` (no auth; code TTL, rate-limited) | `{ code: /^[A-Z0-9]{8}$/, deviceLabel: 1–60, extVersion }` | 200 `{ deviceToken }` (32–512 printable ASCII); 429; 403 `not_allowed`; 426 `{ error: "extension_too_old", minVersion }`; other 4xx bad / expired code |
| `GET /api/extension/allowlist` | — | 200 `{ hosts: string[] }` (≤ 500 exact lowercase hostnames; https, except `localhost`). = hosts with a confirmed site rule (verdict allow). 401 → device dropped; other failure → no site allowed. **Read fresh at every start, every Teach / demo start and on every new host grant** (CARRY_OVER §2). |
| `POST /api/extension/runs/:runId/token` | — | 200 `{ jwt }` (short-lived; run id, device, account). 401 → device dropped; 403/404/409/410 → run not active, extension forgets it; other → retry with backoff |
| `GET /api/extension/runs/:runId/files/:key` | `key` = the act's `file` (`file.<name>`; v2.1 `docs.<name>`) | 200 file bytes; `Content-Type` one of pdf, jpeg, png, json, xml, zip, csv, xlsx; ≤ 10 MB; `no-store`. Only the active run of this device. The server picks the file for the slot (feature #8): the work session's file, else this run's stored file, else the file the owner picked, else the newest stored file in that slot. Else → `file_unavailable` |
| **NEW** `GET /api/extension/runs/:runId/binds` | — | 200 `{ salt: 16–64 lowercase hex, binds: [{ bind: "session.x", hash: 16-hex }] }` (≤ 1000), `no-store`. Session value-name hashes for the human step (§7) and for `demo` recording. `hash = fnv64(salt + v)`, `v` = the session value lower-cased, whitespace runs → one space, trimmed (`bindHash` in `src/page/recorder.ts`, `textHash` in `@orchesh/snapshot`). Fresh random salt per run. |
| **NEW** `POST /api/extension/runs/:runId/trace` | `{ events }` = `zTrace` (`@orchesh/shared`) | 2xx. The `demo` run's recording, sent once at stop (§9). |
| `POST /api/extension/runs/:runId/stop` | — | Run → `stopped`; close the socket with 1000. Sent on **stop** together with the WS `control` `stop` (both idempotent). |
| `POST /api/extension/runs/:runId/evidence` | PNG body; `x-evidence-kind` `screenshot` \| `receipt`; optional `x-step-id` | 201. Unchanged (B5.6). |
| `POST /api/extension/runs/:runId/evidence/missing` | `{ kind, reason, step_id? }` (`zEvidenceMissing`) | 2xx. B5.6. **D-158**: kind `download` with reason `file_type` \| `file_size` \| `file_unread` (a downloaded file that was not kept) or `upload_failed`; a training run's explorer gets one line (no name, no content). |
| **D-158** `POST /api/extension/runs/:runId/evidence/download` | File bytes; `content-type` = the type's mime; `x-download-type` `pdf`\|`png`\|`jpeg`\|`csv`\|`xlsx`\|`zip`; `x-file-name` = the cleaned base name, percent-encoded (≤ 100); optional `x-step-id` (`zDownloadHeaders` in `@orchesh/shared`: type, name extension and mime must agree) | 201 `{ id }`: evidence row kind `download`, not masked, file name kept in the blob key. 400 bad header / empty; 411 no length; 413 > 10 MB; 415 type (header, or bytes that are not that type: `bytesMatchType`); 404 no run; 409 the run holds 10 files; 410 run finished (2 min grace after done). |
| `GET /api/extension/runs/:runId/sheet`, `POST …/sheet/copy` | — / `{ bind }` | Unchanged (B5.7). For a v3 run the side panel fetches it only when `mode = prepare`; it shows the rows when `mode` in the reply is `prepare_check` **or** the run's `start` said `prepare`. |
| `GET /api/extension/teach/:sessionId/binds`, `POST …/trace` | | v2.1 Teach session (kept while the old recorder page exists). Same shapes as the run routes. |
| `POST /api/extension/logout` | `{ reason: "unpair" \| "idle" }` | Unchanged. |
| **CORE2-6** `GET /api/build` (no auth, no user data; D-live1) | — | 200 `zBuildInfo` (`@orchesh/shared` build-info.ts), `no-store`: `{ id: "<sha7>[+dirty]@<MMDD-HHMMSS>" \| "nogit@…", sha: 7–12 hex \| null, dirty, started_at: ISO, min_ext_version: string \| null, head_moved?: boolean (dev only) }`. The side panel reads it when it opens and when it is shown again; it shows "extension <manifest version> · app build <sha>[+]", or "update the extension (the app needs <min> or newer)" when `versionBelow(manifest, min_ext_version)`. A bad or missing answer = "app not reachable" (nothing else changes). Display only: the 426 on pair / device calls stays the gate. |

`POST /api/extension/runs/:runId/pause` is **no longer called**: pause, resume, take over and skip go over the
WebSocket (`control`, §4). Keep the route if the app uses it.

## 3. App page → extension (`externally_connectable`)

| Message | Reply |
|---|---|
| `{ t: "start", run_id: uuid, mode: "training"\|"replay"\|"demo"\|"prepare", start_url?: string ≤ 500, who?: agent palette, title?: string ≤ 80, dispatch?: { agents, agentId, subagents, subagentId }, tab_id?: int ≥ 0, tab_hint?: int ≥ 0, tab_origin?: host, use_tab?: true }` (dispatch = the router's pick, ids and names only, loop 7.3; **CORE2-5** `tab_id` = the run's pin, `tab_hint` = the chat's kept tab, below) | `{ ok: true }` or `{ ok: false, error, detail? }` |
| `{ t: "run", run_id }` (v2.1) | as above; mode then comes from the sheet route (unknown mode → only `WAIT` runs) |
| `{ t: "teach", session_id }` / `{ t: "teach_stop", session_id }` (v2.1) | as above |
| **D-96** `{ t: "status" }` | `{ paired: boolean, version: string, device?: string }` (device = its label; never the token). Idle-expired counts as not paired (and logs out) |
| **D-158** `{ t: "downloads_status" }` | `{ ok: true, on: boolean }` (`on` = the browser holds the optional `downloads` permission) or `{ ok: false, error: "failed" }`. No pairing needed |
| **D-158** `{ t: "downloads", on: boolean }` | Off: `chrome.permissions.remove` (no prompt), reply `{ ok: true, on: false }`. On, not held yet: the worker opens a small extension window (`grant.html`, 420×300 popup) with **allow** / **not now**, because `chrome.permissions.request` must run on a click in an extension page; the browser then shows its own prompt; the reply `{ ok: true, on }` comes when the window closes (≤ 2 min). `{ ok: false, error: "no_window" }` = the window could not open. Shapes: `zAppDownloadsMessage`, `zDownloadsReply` (`@orchesh/shared`) |
| **D-96** `{ t: "pair", code: /^[A-Z0-9]{8}$/ }` | `{ ok: true, paired: true }` or `{ ok: false, error: "bad_code" \| "not_allowed" \| "too_old" \| "rate_limited" \| "network" }`. Same exchange as a code typed in the side panel (`POST /api/extension/pair`, token in `storage.session`, device label = the browser name). Already paired: the code is not used, reply `ok` |
| **C3a** `{ t: "tally_test" }` | `{ ok: true, companies: 1–1000 }` (a count, never a name) or `{ ok: false, error }` (`zTallyError`, §12). Asks for the Tally permission first when it is missing. No pairing needed |
| **C3a** `{ t: "tally_export", kind: "companies"\|"ledgers"\|"daybook", from?, to? }` (`YYYY-MM-DD`; day book only, both, ≤ 366 days) | `{ ok: true, file: { name: "file.tally_<kind>", file_name, csv, rows, columns } }` or `{ ok: false, error }`. Never asks for the permission (`no_permission`) |

Automatic pairing (D-96): the app shell sends `status` on page load and before every `start`; when the extension
answers `paired: false`, the app makes a one-time code for the signed-in user (server action `autoPairCode`: same
rules as the Settings code, ≤ 5 per user per 10 min) and sends `pair`. A `start` answered `not_paired` gets one more
automatic pair and ONE retry. Only `APP_ORIGIN` can send these (manifest `externally_connectable` + `sender.origin`
check), and both are zod-checked on both sides. The manual code in Settings stays as the fallback.

`who` = the agent palette (`agentPalette`: `gst`, `shopping`, `reports`, `hr`, `sand`, `cyan`), the colour of the
subagent circle; `title` = the subagent name shown in the panel; `dispatch` draws the same dispatch diagram as Home.
None may hold a value. In the run tab the page script draws a ghost cursor before each act from a rectangle only
(`{type:"ghost", rect}`), never over a your-turn (gate) control, never under reduced motion.

What `start` does, in order: re-read the allow-list → (demo: start the recorder, §9) → if the same `run_id` is
already active, just reconnect (a `tab_id` pins it) → **CORE2-5** `tab_id`: use that tab only (open on an allowed
site), else `tab_gone`; `tab_hint`: use that tab when it is open on an allowed site (go to `start_url` in it only when
it is on another origin) → else check and open `start_url` in a **new tab** (or, without `start_url`, pick the allowed
tab used last) → store run id, mode, tab (and `pinned` for a `tab_id`) → open the WebSocket.

**CORE2-5 (SPEC-5 A2 / A4) one hands-run per browser, tab pin.** The extension holds the socket of ONE run: the run
that needs hands now. A `start` of another run takes the hands; the old run keeps its server state (a waiting run is
never ended for this, and the stale-run reaper skips waiting runs) and reconnects on demand: the app sends its `start`
again with its `tab_id`. The server pins a run to the tab of its first `snapshot` (`runs.tab_id`, written once) and
sends the pin in every WS `start`; a pinned run acts only in that tab and never falls back to "the allowed tab used
last" (closed or away = no tab). The pin is also kept for the chat's next run (`chat_task_state.tab_id`), which the
app sends as `tab_hint`.

**D-rev20 busy rule, lost browser, pin origin.** A `start` of another run ALWAYS takes the browser (`tab-pin.ts`
`startKind`); the extension never refuses it as busy. The old run's socket closes; when it stays closed for 8 s the
server moves a running / waiting run to `waiting_human` with gate `SETUP` and its chat shows "waiting for the
browser". Input in that chat (or its continue) sends its `start` again with `tab_id` + `tab_origin`; the reconnect
closes the `SETUP` gate and the run goes on. `tab_origin` = the host of the snapshot that set the pin
(`runs.tab_origin`): Chrome reuses tab ids after a restart, so the pinned tab must still be on the same site (same
host, a sub-host, or the same base domain), else `tab_gone`. A pinned run with no usable tab answers every act,
OPEN included (also an OPEN while its tab is on a sign-in page), with `result {ok:false, failure: "tab_gone"}` and
never opens or picks another tab; a WS `start` of a pinned run whose tab is gone sends the same result. The server
then holds the run ("the tab closed"; a snapshot from another tab is held the same way) and hands the act to the
loop as held (`paused`: it did not run). CORE2-5 phase 2: the hold card offers [use this tab]: the server clears the pin and the app sends `start` with `use_tab: true`; the start carries the run's site (`tab_origin`, kept on the server) and, for a replay, its `start_url`; the worker pins the allowed tab used last ON THAT SITE only (`useThisTab`; no such tab: `no_tab`), loads the start page in it when it shows another page (the replay restarts from its start, D-rev21), and sends a fresh snapshot; the first snapshot from it pins it (`runs.tab_id`; the server pins only a tab on the kept site) and ends the hold. Only a tab hold offers the button (a run waiting for the browser goes on by its own `start`).

| `error` | Plain meaning |
|---|---|
| `not_paired` | This browser is not paired (or the device was idle-logged-out) |
| `busy` | A demo / Teach recording is on, or another start is recording |
| `no_hosts` | The allow-list could not be read, or it is empty: no site has a confirmed rule |
| `no_tab` | No open tab on an allowed, granted site and no `start_url` (`detail` = the hosts the extension sees). Not returned for `training`: there the explorer's first act may be `OPEN` |
| `bad_url` | `start_url` is not https (http only on localhost), not a URL, or carries a user name / password |
| `not_allowed_url` | `start_url`'s host has no confirmed site rule (`detail` = host). Show `rule_confirm` first |
| `not_granted` | `ask` build only: the host has a rule but the user has not pressed **allow** for it in the side panel (`detail` = host) |
| `open_failed` | The browser refused to open the tab |
| `no_recorder` | demo: tab found, recorder did not start (`detail` = why) |
| `binds_failed` | demo: the binds route failed (`detail` = HTTP status) |
| `failed` | Teach stop: upload failed |
| `tab_gone` | **CORE2-5** the `tab_id` (the run's pinned tab) is closed or no longer on an allowed site. The run is never moved to another tab |

## 4. WebSocket frames

URL `${APP_ORIGIN http→ws}/ws?token=<jwt>`; the JWT is used once; every reconnect fetches a new one.
Every frame in both directions carries `run_id` and `seq` (per connection, per direction, starts at 1, strictly
increasing). The extension drops invalid JSON, schema failures and frames of another run; a server frame with a
`seq` ≤ the last one closes the socket with 4400.

| Close code | By | Meaning |
|---|---|---|
| 1000 | server | Run finished or stopped: the extension forgets the run |
| 4001 | server | JWT bad / expired: the extension retries with a new one |
| 4003 | server | Device revoked: the extension drops its token |
| 4004 | server | Run not active: the extension forgets the run |
| 4400 | extension | Server `seq` replay / out of order: the extension reconnects |

### 4.1 Server → extension

| `t` | Fields | When |
|---|---|---|
| `start` | `mode`, `start_url?`, **EXT** `who?`, `title?`, **CORE2-5** `tab_id?` (the run's pinned tab: the worker acts only there), **D-rev20** `tab_origin?` (its site) | First frame after every (re)connect. Sets the mode. `start_url` is opened only when the run has no tab yet (then a fresh `snapshot` follows). A refused `start_url` answers `result {ok:false, failure: open_*}` |
| `do` | `act` (object, §5), `value_ttl_ms?` (≤ 30000), extras: `epoch?`, `value?`, `wait_ms?`, `static_set?`, `page_sig?`, `step_id?` | One act. Wait for its `result` (+ `snapshot`) before the next |
| `gate` | `gate` (12 kinds), **EXT** `step_id?`, **EXT D-core2-2d** `gate_id?`, `approve?: true` | The server (explorer `GATE` op, or a recipe gate step) hands a gate to the user (§6). With `approve` + `gate_id`: the chat asks "Click <label> on <site>?" [Yes] [No] for this SUBMIT gate; the side panel shows the same question and its main button is that [Yes] (it sends `approve`) |
| `focus_tab` | — | Bring the run tab to the front (e.g. with a `gate`) |
| `allowlist_changed` | — | A site rule was confirmed during the run (free-mode auto-allow, a card): the extension drops its cached allow-list and reads it again at once (fix allow-loop). A host miss in an OPEN / start check also refetches once before `open_not_allowed` |
| `state_changed` | `facts` (`allowlist` / `phase`), `phase?` (`running`) | Never-stuck: a fact the extension keeps a copy of changed on the server, or the extension refused an act on a copy the server says is old. `allowlist`: drop the cached list and read it again. `phase: running`: drop a local paused / taken over / human-step phase (the run was resumed or continued in the chat). Sent on every move of the run to running and after a held refusal (`paused`, `taken_over`, `human_step`) the server does not hold. Queued: applied before the act sent after it |
| `gate_closed` | — | The gate was closed in the app (chat or run page "continue"): the panel drops its gate; the run goes on. **D-rev11**: also the ack of an `auto` continue (the extension then drops its gate and sends a fresh snapshot) |
| **EXT** `stuck` | `intent` (1–120 chars, plain words), `step_id?`, `tries?` | 3 failed tries or explorer `STUCK`: the user does one step (§7) |
| **EXT** `progress` | `saved` (int), `total?`, `tokens?`, `steps: [{ intent, state, method?, turns? }]` (≤ 12, newest last) | After every saved / done step and after each reconnect. `state`: `working` \| `saved` \| `done` \| `failed` \| `next_gate` \| `you`; `method`: `replay` \| `cache` \| `rule` \| `ai` \| `repair` \| `human`. Shown in the side panel only; intents must not hold values |
| **EXT D-panel56** `progress.plan` | `plan?: { items: [{ text, state, why? }] (1–12), done }` inside `progress`; `state`: `done` \| `now` \| `todo` \| `you` \| `fail` (`why` ≤ 60 chars) | The run's plan as the side panel's checklist. The first `done` items are ticked; `done` is the engine's `planDone`, moved only by a passed tab check (never the model's words). The extension shows a new tick only after it sent a snapshot since the previous frame. A bad value parses to absent |
| **EXT D-panel56** `user_control` | `on` (bool) | The user took control of the run's tab in the app (`on`), or handed it back. While on, the extension refuses every act in the tab (as with `take_over`) and stops the act in flight |
| **EXT M12** `approve_click` | `page_sig` (16 hex), `target: { role, label? , key? }` (label or key) | J3 (D-cc2): the user said **Yes** to "Click <label> on <site>?" in the app (server action, signed in, RLS). Only while the extension's own SUBMIT gate is open: a fresh LOCAL look (never sent) must show the same `page_sig` and exactly ONE element with that role + label (or key) that is a SUBMIT control; the content script clicks it once (pointer way only, no retry, never a PAYMENT / OTP / LOGIN / signing label, never a password box). Answer `approved`; on ok the extension then sends `continue` and a fresh snapshot, as after its own button |
| **EXT M12** `secret_fill` | `page_sig`, `host` (D-rev12: the login page's hostname, no port), `value_ttl_ms?`; extra `value` (top level, as in `do`; never in the schema) | J4 (D-cc1): while a LOGIN / CAPTCHA gate is open, type the saved password into the page's ONE password box (`<input type=password>`, a secret LOGIN control of a fresh local look on the same `page_sig`; two boxes = none). D-rev12: the top frame only, and only when its `location.hostname` equals `host` (the secret is named by that host: never site A's password on site B or in an iframe). The value is taken out of the raw frame at once, used once, never stored, logged or echoed. Answer `secret_filled` |
| **EXT M12** `abort_step` | — | J6 (D-cc7): the user steered or said stop while a step runs. Not queued behind the act: the act in flight stops at its next wait (click effect look, retry way, `do WAIT`) and its `result` is `{ok:false, failure:"aborted"}` with **no snapshot**. D-rev12: a CLICK stopped AFTER its press answers `{ok:true, way}` (a snapshot follows), so the AI never clicks twice. No act in flight: ignored |
| **EXT X16** `extract` | `req_id` (8-64 `[A-Za-z0-9-]`), `op` (`scan` / `read` / `next`), `map?` (ExtractionMap, `packages/shared/src/extract.ts`; required for `read` and `next`) | Feature #7 (D-ext1): data extraction. The worker sends it to the run tab's top frame (`page/extract.ts`) and answers with `extract_reply`. Queued behind the act in flight. `next` is refused while a gate is open |

### 4.2 Extension → server

| `t` | Fields | When |
|---|---|---|
| **EXT A4** `hello` | `protocol` (int, shared `PROTOCOL_VERSION`), `build` (`<sha>[+dirty]@<MMDD-HHMMSS>`, set by build.mjs) | The first frame (seq 1) of every socket, before the outbox. Another `protocol` than the server's, or no `hello` within 3 s (a build from before A4): the server sends `start`, holds the run with "Your FINORCH extension is out of date: rebuild and reload it." and sends **no** `do` / `approve_click` / `secret_fill`. Same protocol, another build: a server log line and the side panel's soft line only. Bump `PROTOCOL_VERSION` whenever a frame changes in a way an older extension cannot follow |
| `snapshot` | `snapshot` (value-blind: `page_sig`, `url_path`, `els`, `text_hashes`; an element inside an open dialog has `layer: true`, **X14**), `epoch` (int), **EXT X12** `host?` (`location.host` of the run tab's top frame), **CORE2-5** `tab_id?` (the tab it was taken in: the first one pins the run, `runs.tab_id`; a snapshot from another tab is dropped), **CORE3-B5** `status?` (int 100-599: `responseStatus` of the top frame's navigation entry, absent when the browser gives none; additive, the server treats 401 / 403 / 3xx as "not landed" for a direct search), and on a search box element `enter: true` (the shared `mayPressEnterOn` allows Enter there) and `action?` (the path its form sends to: same origin only, no query or fragment, ids as `:id`; absent = unknown) | After every act; after continue, a manual step, resume, skip; after a WS `start` opened the tab |
| `result` | `ok`, `failure?` (§5.3; **D-rev20** `tab_gone`: a pinned run's tab is gone, nothing ran, no snapshot), **EXT** `check?` (§5.2), **EXT X13** `host?` (with `away` only), **D-dialog1** `dialogs?` (§5.4) | Answer to each `do` (also when refused) |
| `gate` | `gate` | The extension's gate detector fired, or an act hit a gate control, or the user's manual step hit one; also re-sent after every reconnect while a gate is open |
| `continue` | **EXT M10** `auto?: true` | User pressed **i did it, continue**; with `auto: true`: the extension saw a LOGIN / OTP / CAPTCHA gate finished and went on by itself (§6). Never `auto` on SUBMIT / PAYMENT; the server ignores an `auto` continue on any other gate kind |
| `manual_step` | `step` (§7) | User pressed **i did it, continue** after doing the stuck step |
| **EXT D-core2-2d** `approve` | `gate_id` | The user pressed [Yes] in the side panel at an approve gate (D-cc2). The server takes it as the chat's [Yes] for `gate_id` (one controller event per run id + seq; another gate's id clicks nothing) and answers with `approve_click`. The extension keeps its SUBMIT gate open until its own `continue` after the click. Panel `continue`, `control` and this frame go through the app's controller as the device's user |
| **EXT M12** `approved` | `ok`, `failure?` (`no_gate` \| `no_page` \| `page_changed` \| `not_found` \| `refused` \| an executor code), **D-dialog1** `dialogs?` (§5.4: the approved press's boxes; a prompt after it is reported here with `ok: true`) | J3: the answer to `approve_click`. ok = clicked (`continue` follows). Not ok = nothing was clicked: the server asks again (training: closes the gate unclicked and looks again; replay: posts the question again) |
| **EXT M12** `secret_filled` | `ok` | J4: the answer to `secret_fill` (ok = the password box was filled). The server then posts "I filled your login. Type the captcha and press Login, then [I signed in]" (ok) or the usual your-turn card |
| **EXT** `control` | `action`: `pause` \| `resume` \| `take_over` \| `skip` \| `stop` | Side panel buttons (§8) |
| **EXT X16** `extract_reply` | `req_id`, `ok`, `structure?` (scan: PageStructure, labels and shapes only), `result?` (read: ReadResult, the cell values), `clicked?` (next), `error?` (`no_page` / `bad_request` / `bad_reply` / `gate` / `read_failed`; never page text) | Answer to `extract`. `result` carries cell values for the server's CODE only (R2): the extension and server never log them, and no model sees them. Not kept in the outbox (the server asks again) |

`continue`, `manual_step` and `control` are never lost: when the socket is down they wait in `storage.session`
(`outbox`, ≤ 20) and go out first, in order, on the next open. Treat them as idempotent.

## 5. Executor

### 5.1 `do.act` and extras

`act` is the executable subset of `explore-act.schema.json` (training) and `act.schema.json` (replay), strict:

| Key | Type | Notes |
|---|---|---|
| `op` | `CLICK` \| `TYPE` \| `SELECT` \| `UPLOAD` \| `SCROLL` \| `WAIT` \| `OPEN` | `ASK`, `GATE`, `DONE`, `STUCK`, `BLOCKED` are server decisions: sending them → `invalid_act` |
| `target_id` | int ≥ 0 | Required for CLICK/TYPE/SELECT/UPLOAD; an id of the `snapshot` whose `epoch` you send |
| `value` (explore) or `bind` (act) | `session.x` (v2.1 `client.x` still accepted) | Required for TYPE; SELECT needs this or `option`. The **name** only |
| `option` | string ≤ 120 | SELECT by the option label the AI saw in the snapshot (static text). No `value` extra needed |
| `file` | `file.x` (or v2.1 `docs.x`) | UPLOAD |
| `url` | string ≤ 500 | OPEN |
| `submit` | `true` | CORE3-A2: TYPE only. After the text is in a search box the executor presses Enter (key events, then the form's submit when the page did not handle the key). Code sets it from the snapshot's `search` flag; the AI never does. Not a Send: no Yes. The text is still typed but Enter is NOT pressed in a textarea, a rich message box, or a form with a password field (D-108) |
| `reason` | string ≤ 120 | Required (both kit schemas) |

Extras are top-level keys of the `do` frame, never inside `act` (so `act` is value-free and loggable):

| Extra | When | Meaning |
|---|---|---|
| `epoch` | every act with `target_id` | The `snapshot` frame's `epoch` you resolved `target_id` on. Not current → `stale_target` |
| `value` | TYPE; SELECT by value name | The real value (≤ 4096), sent once. For SELECT: an option's `value` or label. Dropped after `value_ttl_ms` from **receive** time → `value_expired` |
| `wait_ms` | WAIT | 0–10000, default 1000 |
| `static_set`, `page_sig` | optional | Static-text hashes for the snapshot after the act |
| `step_id` | every act | Step id; sent back as `x-step-id` on evidence |

**OPEN** (training; also accepted in replay): the extension checks, in order: http(s) URL (http only on localhost),
no credentials, not the app origin, host on the **fresh** allow-list, host **granted** (`ask` build only). Then it navigates the run
tab if that tab is on an allowed site, else opens a new active tab, waits for the load (≤ 15 s), injects, and
sends `result` + `snapshot`. A refusal sends only `result` (no snapshot: the page was not touched).

**Checks in the page** (unchanged): zod; epoch; element still in the page; scroll into view; occlusion (not for
UPLOAD); CLICK refuses gate-looking controls; TYPE refuses password fields; R1 guard on the merged snapshot.

### 5.2 Before / after and the expect check

The **before** snapshot is the one you resolved the act on (its `epoch` = `do.epoch`); the extension sends the
**after** snapshot right after the `result`. `result.check` (**EXT**) gives what the extension alone knows (the
acted element's new id, by live element identity) plus counts, so the server's `expectCheck(act, before, after)`
(TRAINING_LOOP §2) is simple:

| `check` key | Meaning |
|---|---|
| `before_epoch` | int or null (no before snapshot: OPEN on a new tab, worker restarted) |
| `page_changed` / `url_changed` | `page_sig` / `url_path` differ (true when there is no before) |
| `target_after` | id of the same element in the after snapshot, null when it left the page |
| `state_before` / `state_after` | the target's field state before / after (`filled` `empty` `error` `disabled`) |
| `errors_before` / `errors_after` | number of `role: "error"` elements |
| `new_error` | an error label appeared that was not there before, or the target is now `error` |

Suggested server rule: TYPE/SELECT/UPLOAD ok = `ok && state_after == "filled" && !new_error`; CLICK ok = `ok &&
(page_changed || !new_error)` **and**, in training (D-121), the two snapshots differ in something (`clickEffect` in
`apps/web/src/lib/engine/step-saver.ts`; a new `url_path` over unchanged elements is looked at again first); OPEN ok = `ok && after.url_path` matches. The server decides; the step saver builds
`expect` from the two snapshots (`state`, `no_field_error`, `next_page`).

### 5.3 `result.failure` codes

| `failure` | Plain meaning (show the step's intent with it) |
|---|---|
| `invalid_act` | The act or its extras failed validation, a value is missing, the op is not runnable, or the run's mode forbids it (prepare / demo / unknown: only WAIT) |
| `stale_target` | The page changed since that snapshot (other epoch, reload) or the element left the page |
| `occluded` | Something covers the element (modal, overlay) |
| `gate` | A gate control or password field (R1/R4), or a gate is open: the user's turn. No snapshot follows |
| `no_match` | Wrong element kind, disabled / read-only, or the SELECT option was not found |
| `value_expired` | The value came too late (older than `value_ttl_ms`) |
| `file_unavailable` | The file route failed, the type is not allowed, or it is too big |
| `exec_error` | The page threw while acting |
| `no_effect` | (D-click2) A CLICK was sent in every allowed way (pointer at the point, the other target, Enter, Space) and the page did not react (no change of address, focus, controls, aria state, message box, element count, text length). A snapshot follows. The server does not know this code yet: it reads it as `exec_error` (a failed try), the same outcome as D-121 "no effect" |
| `not_typed` | (D-147) A TYPE whose text is not in the box when the content script reads it back (a rich editor that took none of the ways). A snapshot follows. A failed try, never a saved step |
| `no_page` | No run tab (closed, left the allowed sites), or the content script did not answer. Not sent when the act reached the page and the page went away while it acted (Chrome closed the reply channel and the tab's address changed or it is loading, `act-reply.ts`, live run 12): that act landed and the snapshot decides |
| `tab_gone` | **D-rev20** a PINNED run has no usable tab: its pinned tab is closed, the tab id now shows another site (`tab_origin`), or an OPEN while the tab is on a sign-in page. Nothing ran, no other tab was used, no snapshot follows; the server holds the run ("the tab closed") |
| `snapshot_failed` | The page did not settle in 15 s, left the allow-list, or the snapshot failed (the act may have run: do not retype blindly) |
| `open_bad_url` | OPEN url is not http(s), http off localhost, or has credentials |
| `open_not_allowed` | OPEN host has no confirmed site rule → `rule_confirm`. Carries `ver` (never-stuck): `factVersion` of the allow-list copy that decided, so the server tells a stale copy from a real no |
| `open_not_granted` | `ask` build only: OPEN host has a rule but the user has not pressed **allow** in the side panel → tell the user |
| `human_step` | The user is doing the stuck step: no act runs, no snapshot |
| `paused` | The user pressed pause: no act runs, no snapshot |
| `taken_over` | The user took over: no act runs, no snapshot |
| `aborted` | **M12 J6** `abort_step` cut the act (the user steered or said stop). Not a failed try; no snapshot: the server asks for a fresh look and the explorer's next call has the guidance |
| `away` | **X13** The run tab is on a host outside the allow-list (sign-in, payment, any outside page). Nothing ran, no snapshot; `host` = that host (absent when the browser hides it). The run tab is kept (never another allowed tab instead). OPEN still runs. The server shows "your turn" and polls with `do WAIT` until a snapshot comes back from an allowed host |
| `dialog` | **D-dialog1** The act opened the site's own `prompt` box (it asks for typed text). FINORCH never types into it: no snapshot follows (the box freezes the page) and `dialogs` names it (`by: "user"`). Training: the run hands this one step to the user ("The site opened its own question box…"); replay: the run pauses and says why. Not a failed try |

### 5.4 The site's own boxes (D-dialog1, owner 16 Dec 2026: "Finorca presses OK")

A site's native box (`alert`, `confirm`, `beforeunload`, `prompt`) that opens on the **run tab** within 10 s of FINORCH's
own act (CLICK, TYPE with submit / Enter, a CDP press, the approved click) is answered by the worker through
`chrome.debugger` (`Page.enable`, `Page.javascriptDialogOpening` → `Page.handleJavaScriptDialog accept: true`;
`apps/extension/src/site-dialog.ts` decides, pure):
- `alert`, `confirm`, `beforeunload`: FINORCH presses OK. On a gov / bank site after an approved final Submit this OK is
  part of the press the user approved; it is logged like any other.
- `prompt`: never answered by FINORCH; the act ends with `failure: "dialog"` and the user does the step.
- Never while a gate is held (R1: an open gate, a human step, a held view) unless it is the approved press itself; never on
  another tab; never a box that opens with no own act in the last 10 s (the user's own clicks, OPEN navigation).

Each box is reported on the act's `result` (or `approved`) as `dialogs: [{ kind, by: "finorca" | "user", len }]`
(1-4 items; `len` = the message's length). **Never the box's text** (it may hold the user's values). A box that opens
after the result went out is reported on the next one. The server writes one run_trail row per box (`DIALOG`, outcome
`ok` / `human`, a code-made note with kind and length) and tells the next explorer turn once that OK was pressed.
Additive and optional: an old server drops the field, an old extension never sends it (no `PROTOCOL_VERSION` bump).

## 6. Gate flow (FX7.1, TRAINING_LOOP §4)

A gate opens when (a) the detector (`scanGates`) finds one on a fresh snapshot (not on a fill-first page:
captcha + ordinary fields, or **M10** a login page whose user name or another ordinary text box is still empty: the
AI types the user name from a session value first; the password, captcha and buttons stay the user's), (b) an act hits a gate control (`result.failure = gate`, sent after the `gate` frame),
(c) the user's manual step hits one, or (d) the server sends `gate`.

While a gate is open: every `do` gets `result {ok:false, failure:"gate"}` **with no snapshot**; no snapshot, no
screenshot is taken or sent (the pre-submit evidence screenshot is captured just **before** it opens); key presses are never read
(the content script has no key listener; the recorder is off). The side panel shows **your turn** with
**i did it, continue**, **pause**, **stop**.

On continue: the extension sends `continue`, then takes a fresh snapshot of the run tab and sends `snapshot`.
If that page still shows a gate (or a new one: OTP after login), it sends `gate` again. The server checks the new
`page_sig`, saves the gate step (training: `{gate, by: "gate"}`) and goes on.

**Auto-continue (M10 I5, D-hands2).** While a LOGIN, OTP or CAPTCHA gate is open and not paused, the extension looks
at the run tab every 0.75 s with a **local** snapshot (never sent). When the gate's field was seen, is gone now, the
URL path or `page_sig` differs from the gate's page, the page has 2+ controls, and that page stays the same for 1.5 s,
it sends `continue` with `auto: true`. The server closes the gate, says "I see you're signed in. Going on." in the
chat and sends `gate_closed` (the ack); only then does the extension drop its gate and send the fresh snapshot,
checked as above. An `auto` continue the server ignores gets no ack: both sides keep the gate and the button.
SUBMIT, PAYMENT, DSC, EVC, AADHAAR and GSK are never ended by code (D-108): the user's own press is the signal. The
button stays as a fallback.

D-rev11 (R4): the page alone never ends a gate. The watch fires only after the user's own input in the run tab since
the gate opened, reported by the content script as `user_input {what: press | secret | submit}` (isTrusted events
only: a key or pointer press, typing into a password / OTP / captcha input that then holds text, a form submit; the
kind only, no key, target or value), AND a `secret` or `submit` that came while the gate's field was still on the
page (a failed try that re-renders the form drops it). A click on a "Login with OTP" tab or an SPA re-render does not
fire. It fires once per watch. After continue, the gate's own page again (also as a fill-first login page after a
failed sign-in) keeps the gate open and saves no step.

**Approve gate (M12 J3, D-cc2; replaces D-108's "the user presses Send").** SUBMIT (Submit, Send, File) is the one gate
kind that may be approved: PAYMENT, OTP, CAPTCHA, DSC, EVC, AADHAAR, GSK and LOGIN stay the user's. In a **training**
run the extension does not open a SUBMIT gate from its detector: the server opens it (detector on the server, or the
AI's act on a SUBMIT control, which the executor still refuses) and the chat asks "Click <label> on <site>?" [Yes]
[No, do this instead]. Yes = `approve_click` (above). No = the user's words steer the run; the gate closes with
`gate_closed`, no step is saved, and that page's SUBMIT gate is not opened again until the AI asks to click it. The
user may still press the control in the site and use the gate's button or a done word (D-152). A saved approve step
(a SUBMIT gate step with `target`) replays as the same question; a replay never clicks it without a Yes.

**Login fill (M12 J4, D-cc1).** At a LOGIN gate (or a CAPTCHA gate on a login page) the AI first types the user name
from a value name (fill-first, as before); when the gate opens the server reads the site's saved secret
(`session.password_<host>`, never named to the AI) and sends `secret_fill`; the user types the captcha and presses
Login. No saved password: the chat asks once with a masked input and "save for next time" (default: only this run);
the user may also sign in without it. A secret is only ever decrypted into `secret_fill`.

## 7. Human step (FX5.5, TRAINING_LOOP §5)

1. Server sends `stuck {intent, step_id?, tries?}` and stops sending `do`.
2. The extension fetches `GET /runs/:runId/binds`, starts the page recorder on the run tab in one-step mode and
   shows **i am stuck**: "I could not do <intent>. Do this one step yourself. I will save it."
3. The recorder keeps exactly ONE action: CLICK, TYPE (on `change`), SELECT or UPLOAD. A typed / chosen value is
   hashed in the page with the salt, compared with the hashes, and dropped. Page moves are not steps. A full page
   load before the action restarts the recorder.
4. The user presses **i did it, continue** → the extension sends `manual_step`, then a fresh `snapshot` of the new
   page. Other buttons: **record again** (after an action was seen), **skip step** (`control skip` + snapshot),
   **stop**.

`manual_step.step` (strict):

| Key | Meaning |
|---|---|
| `op` | `CLICK` \| `TYPE` \| `SELECT` \| `UPLOAD` |
| `target_id` | id in `snapshot` below |
| `target` | `{ role, label: string[] (0–3) }` from that element (label empty when the element has no kept label) |
| `value` | TYPE/SELECT: the one `session.x` whose hash matched; `null` with `unmatched: true` when none (or two) matched → the server shows `missing_data` / asks the user to name the value |
| `option` | SELECT of an option shown as static text: its label (then no `value`) |
| `file_selected` | UPLOAD: `true` (the file name is never read) |
| `page_sig` | page signature of the page the action was on |
| `snapshot` | the value-blind snapshot the action was recorded on (`text_hashes` empty) |

Save it as a step with `by: "you"`. If the user's action was on a gate control, no `manual_step` is sent: the
extension sends `gate` instead and the human step is over (the server treats it as a gate).

## 8. Controls (pause / take over / stop) and sequences

`control.action`: `pause` (finish the current act, then hold; extension refuses `do` with `paused`), `resume`
(after pause or take over; the extension sends a fresh `snapshot` unless a gate is open), `take_over` (AI off; the
user works by hand; nothing is recorded; the extension refuses `do` with `taken_over`), `skip` (skip the stuck
step), `stop` (also `POST /stop`; the extension forgets the run).

**D-panel56 Take control / Hand back.** While the user has control (`take_over` from the panel, or `user_control
{on}` from the app) the worker refuses every way it can touch the tab: `do` (`taken_over`, no snapshot), the approved
click and the password fill (`refused` / not ok), an extraction's `next`, trusted CDP input and the gate's
auto-continue; Take control also aborts the act in flight. Hand back (`resume` from the panel, `state_changed`
running or `user_control {on:false}`) arms a look guard: no act runs until the extension has sent a fresh
`snapshot`, and the first act must carry that snapshot's `epoch` (and `page_sig` when given); an older act gets
`stale_target` (nothing ran) and a fresh snapshot follows. The server also looks first (`onRunning`: `do WAIT`).

**(a) training step ok**: S `do {act, epoch, value?}` → E acts → E `result {ok:true, check}` → E `snapshot {epoch'}`
→ S: expectCheck ok → save step → S `progress` → next `do` on `epoch'`.

**(b) training step failed**: … E `result {ok:false, failure}` or `{ok:true, check}` that fails the expect check
→ E `snapshot` (except `gate`, `open_*`, held states) → S retries with `last_error` (max 3) → then (e).

**(c) ASK**: no frame to the extension. S shows `missing_data` in the app, saves the value to the session, then sends
the `do` with `value`. Nothing is shown in the side panel.

**(d) gate**: E detector → E `result`, `snapshot`, `gate {kind}` (or S `gate`, optionally `focus_tab`) → S run
`waiting_human`, sends nothing → user acts → E `continue` → E `snapshot` → S checks page, saves gate step → `do`.

**(e) stuck → manual step**: S `stuck {intent}` → user acts in the tab → user presses continue → E `manual_step
{step}` → E `snapshot` → S saves `{by:"you"}` (or asks to name an `unmatched` value) → `do`.

**(f) OPEN**: S `do {act:{op:"OPEN", url, reason}}` → E checks url → E navigates / opens → E `result {ok:true,
check}` → E `snapshot`. Refused: E `result {ok:false, failure:"open_not_allowed"|…}` only.

**(g) pause / take over / stop**: E `control {pause}` → S holds after the current step (a `do` already sent is
refused with `paused`) → E `control {resume}` → E `snapshot` → S goes on. Take over: same with `take_over` /
`resume`. Stop: E `control {stop}` + `POST /stop` → S closes with 1000.

**(h) reconnect after a service-worker restart**: the worker keeps in `chrome.storage.session`: device, run id,
connection state, run view (`mode`, `phase` running/paused/taken_over/stuck, run tab, stuck intent, progress),
open gate, the recorded stuck step, the outbox. On wake (30 s alarm, panel, browser event) it fetches a new JWT and
reconnects: E flushes the outbox → E re-sends `gate` if one is open → S sends `start` (mode), `progress`, then
the frame for its state: `stuck` again if a human step is open (the extension keeps a step it already recorded),
nothing while waiting on a gate, else `do WAIT {wait_ms:0}` for a snapshot. Snapshot ids from before the restart
are stale (`stale_target`): always re-resolve on the new snapshot.

## 9. demo mode (F-03 fallback) and v2.1 Teach

No screen starts these any more (F-21: no teach card, "i will show you" and "upload a guide" left the screen);
the extension keeps them for old cards and stored runs.

`start {mode:"demo", run_id, start_url?}`: opens `start_url` if given, then runs the B5.8 recorder on that tab
with `GET /runs/:runId/binds`; no WebSocket. Stop from the side panel (**stop recording**) or the app
(`{t:"teach_stop", session_id: run_id}`) → `POST /runs/:runId/trace {events}` once. Event shapes = `zTraceEvent`.
A recording and a run never overlap (`busy`). v2.1 `{t:"teach", session_id}` keeps the `/teach/:sessionId/…` routes.

## 10. Evidence, prepare, idle logout

Idle logout (T6, A4): 30 minutes without user activity drops the device token, but never while the extension holds a live run (`runId` in the session); the clock restarts when the run ends.

Evidence (FX7.4, F-18): exactly two captures per run: ONE masked screenshot just before the first final-submit gate
(SUBMIT / DSC / EVC) opens, and ONE receipt (the result page after Continue on that gate); nothing else, and
never during a gate; needs the toolbar-click `activeTab` grant; failures go to `/evidence/missing`.
**Downloads (D-158, P5b), only while the user has turned it on** (Settings › this browser; the browser's
`downloads` permission is the only record of the choice). While a run is active and the run tab is on an allowed
host, `chrome.downloads.onCreated` notes a download (in `storage.session`, with the step id of the last `do`) when
its referrer or its own URL (a page-made `blob:` counts by its origin) is on the run tab's host and no extension
started it. On `complete`: (1) filter on the browser's record: type by name extension (else mime) in pdf, png, jpeg,
csv, xlsx, zip and size ≤ 10 MB, else `/evidence/missing` `file_type` / `file_size`, nothing read; (2) read the file
again (an extension cannot open the Downloads folder): `data:` decoded; a URL of the run tab's origin or a page
`blob:` fetched in the run tab's top frame with the page's cookies (`scripting.executeScript`); another https URL
fetched by the worker with cookies **only when its host is on the allow-list** (`isAllowedUrl`: never another site, never the app; else `file_unread`), read up to 10 MB at most (`readCapped`); failure, > 10 MB, or bytes not of the type (an error page) = `file_unread`;
(3) `POST /evidence/download`. The AI never gets the bytes: a training run's explorer sees one note line, e.g.
`receipt.pdf (PDF) saved as evidence for step 4.` (only code-chosen document words of the name stay, `AI_FILE_WORDS`; every other part becomes `#`).
The pending entry keeps the run tab and its origin, so a file that finishes just after the run is done is still read and
sent (the server keeps it within its 2-minute grace; 410 after that).

Prepare (`mode = prepare` or sheet `prepare_check`): the extension refuses every act except `WAIT`
(`invalid_act`) and ticks the sheet rows from snapshots. Idle logout after 30 min without user activity (panel
use, continue, recording events, two polls showing the user changed the page).

## 11. Interpretations and extensions of the kit schema (for the integrator)

| # | What | Why |
|---|---|---|
| X1 | `seq` on every frame (`gate`, `continue`, `focus_tab`, `start` in both directions) | Ordering and replay checks, as in v2.1 |
| X2 | `start` also has `who?`, `title?`; it is sent by the app page (with a reply) **and** by the server on every (re)connect | Distinct start errors need a reply; the WS copy lets a restarted worker learn the mode |
| X3 | `do` extras `epoch`, `value`, `wait_ms`, `static_set`, `page_sig`, `step_id` (top level, as in v2.1) | `act` stays value-free |
| X4 | `do.act` accepts explore-act (`value`, `option`, `url`, `file.x`) and act (`bind`); `OPEN` executable | One executor for training and replay |
| X5 | `snapshot.epoch` | Freshness token for the next `do` |
| X6 | `result.check` (§5.2) and failure codes `open_*`, `human_step`, `paused`, `taken_over` | Expect check (FX5.3) and held states |
| X7 | `gate.step_id` (server → extension) | Evidence receipt step |
| X8 | New server frames `stuck`, `progress`; new extension frame `control` | Human step, side panel screens, pause / take over / stop (the kit schema has none) |
| X9 | `manual_step.step` shape (§7), incl. `snapshot` and `unmatched` | The kit says only "op, target, value name match or null" |
| X10 | `gate` keeps 12 kinds (kit schema) though `enums.ts` v3 `gateKind` has 9 | Server `BLOCKED` / `MISSING_DATA` / `PORTAL_DOWN` hand-overs still show in the panel |
| X11 | New routes `GET /runs/:id/binds`, `POST /runs/:id/trace`; `/pause` route no longer used | §2 |
| X13 | `result.failure = away` + `result.host` (host only): the run tab left the allowed sites. The extension does not snapshot or act there and does not switch to another allowed tab; training shows a "your turn" (sign-in / outside page) instead of a failed try and goes on when the tab is back (D-99) | §5.3 |
| X12 | `snapshot.host`: `location.host` of the run tab's top frame. The server uses it for the new-site check in replay (a host outside the subagent's domains with no confirmed allow rule pauses the run with `rule_confirm`) and for the run page site; in training it names the site of a tab the run did not open itself | §4.2 |
| X14 | `els[].layer: true` for elements inside `role=dialog` / `alertdialog` / `aria-modal` / `<dialog open>`; every snapshot is taken after a DOM-quiet wait in the page (400 ms without a structural change, 2.5 s ceiling, watched from the act); a `visibility:hidden` wrapper no longer hides its visible children; TYPE also works on `contenteditable` boxes; a button named "Send …" is a guarded SUBMIT control (`failure: gate`) | The explorer must see what a click opened (Gmail compose, B21); final send is the user's (R4) |
| X15 | How the executor acts (D-120): CLICK dispatches the sequence of a real mouse click at the element's centre (pointerover, mouseover, pointermove, mousemove, pointerdown, mousedown, focus unless mousedown was cancelled, pointerup, mouseup, click with `detail: 1`), on the element drawn at that point when it is a plain part of the target. TYPE: focus, select, keydown, `beforeinput`, native value setter, `input` (InputEvent `insertText`), keyup, `change`, blur. Events are untrusted (`isTrusted: false`): a content script cannot make trusted ones | Pages that read the point, the click count or InputEvent data ignored `el.click()` / a bare `input` event |
| X16 | Feature #7 (D-ext1) data extraction: server frame `extract` (`scan` / `read` / `next`) and extension frame `extract_reply`; content script `page/extract.ts` (runtime messages `extract_scan` / `extract_read` / `extract_next`), relay in `extract-relay.ts` | The AI sees only the structure (R3); code reads the values with the saved map (R2) | §4.1, §4.2 |

## 12. TallyPrime (C3a, D-157)

TallyPrime serves XML over HTTP POST on `http://127.0.0.1:9000` when its HTTP server is on (F1 Help > Settings >
Connectivity). The extension reads it for the app page; the server never talks to Tally.

- **Schemas**: `zTallyTest`, `zTallyExport`, `zTallyTestReply`, `zTallyExportReply` in `packages/shared/src/ext-protocol.ts`,
  checked in the worker (`zAppMessage`) and in the app (`apps/web/src/lib/tally-link.ts`). No frame carries a request body.
- **Permission**: `tally_test` without the grant opens a small FINORCH window (`tally.html`, ONE button: allow), because
  `chrome.permissions.request` needs a click in an extension page. The worker answers when the grant arrives, the window
  closes or after 2 minutes. `dropUnlistedGrants` keeps the Tally origins.
- **Whitelist** (`src/tally.ts`): three Export collections only (companies; ledgers: name, group, opening and closing
  balance; day book vouchers between two dates). `postTally` re-checks the exact body before the fetch: an import,
  TALLYMESSAGE or create request is never sent. 20 s timeout, 30 MB answer cap.
- **Errors** (`zTallyError`): `no_permission`, `not_reachable` (Tally closed or its HTTP server off: they look the same),
  `timeout`, `too_big`, `no_company`, `bad_reply`, `tally_error`. Words: `TALLY_TERMS` (`packages/shared/src/connectors.ts`).
- **R2/R3**: the answer is a CSV (UTF-8 BOM, CRLF, formula guard) in the reply to the user's own app page, which uploads
  it to `POST /api/sessions/:id/files` as `file.tally_<kind>`. The AI and the chat learn only the file name, the row
  count and the column names (`tallySummaryLine`).

## 13. Live browser link (D-cloudrun2, D-cloudrun3, D-cloudrun10)

Per-run mode only (`BROWSER_LAUNCHER=local|ecs` on the app, `HOST_MODE=one_run` on the host). Shapes: `packages/shared/src/host-link.ts`.

- **Dial**: the host opens `wss://<app>/api/browser/host` (plain `ws` only to loopback) with `Authorization: Bearer <start ticket>`.
  A ticket in the query string is refused. The app claims the ticket (60 s, single use, hash in `browser_tasks`) before the
  upgrade, else 401. The host's first frame is `{t:"hello", v:1, run_id}` within 10 s, for the ticket's run, else close 4401.
  Frames are JSON, at most 4 MiB.
- **Redial** (D-cloudrun10): once the run has started, the app sends `redial {id, token, ttl_ms}` (a single-use token, 150 s,
  hash in `browser_redial_tokens`) and a new one every 60 s; the host answers `reply {id, ok:true}` and keeps the newest (the app
  then drops the older ones). If the link drops, the run goes on (the worker has its own socket) and the host dials the same
  path again with `Authorization: Redial <token>`, waiting 1, 2, 4, 8, then 15 s between tries, for up to 60 s. The app claims
  the token (once, only for a task that is still live; every other token of the task goes with it), the first frame is `hello`
  again, and the task is re-attached: no new `start`, the meter goes on, viewers open again. A 401 or the 60 s past: the host
  ends (`link_lost`) and the app pauses the run (`host_lost`), as before. A link that drops before the run started is not redialled.
- **Down (app to host)**: `start {id, start, pairCode?}` (begin the run; the host pairs its worker with the run-bound code),
  `redial {id, token, ttl_ms}`, `takeover {id, on}`, `state_in {cookies}` (saved sign-ins for the kept sites, before `start`), `state_out {id, sites}`
  (ask for those sites' cookies before stopping), `view_open {vid}`, `view_in {vid, m}`, `view_close {vid}`, `end {why}`.
- **Up (host to app)**: `hello`, `reply {id, ok, error?, data?}` (answers a down message with an `id`),
  `view_out {vid, m}`, `meter {browser_ms, stream_bytes}` (running totals, every 15 s and at the end), `bye {why}`.
- **Viewer** (page to host, relayed by the app as `view_in`): the messages of `apps/browser-host/src/viewer.ts`, plus `{k:"vis", on}` sent on
  open and on every visibility change; hidden stops frames. Agent working: at most 2 fps, quality 40. User holds control:
  full rate, quality from 60 up to 80.
- **End reasons** (`runs.browser_end`): `ended`, `idle_no_viewer`, `wall_clock`, `not_started`, `dsc_handback`, `host_lost`.
