# SHORTCUTS.md — shortcut ledger

Every deliberate shortcut in the code has a comment:

```ts
// shortcut: <what was simplified> — upgrade: <what to do later>
```

and one row here, added in the same change. The owner uses this list to plan testing and refactoring.
`grep -rn "shortcut:" apps packages infra` must match this table.

| Severity | Meaning |
|---|---|
| high | A feature is stubbed or only partly works |
| medium | Works for the main path; edge cases not handled |
| low | Simple form of something that can be richer later |

Never a shortcut (CLAUDE.md §2): input validation at trust boundaries, R1–R16, RLS, vault,
data-loss handling, accessibility.

| # | Item | File | Shortcut | Upgrade | Severity |
|---|---|---|---|---|---|
| 1 | B2.3 | packages/ai-proxy/src/call.ts | Per-run token cap is one constant (docs/06 L2 default) | Add a run token cap column to skills, pass it in CallCtx | low |
| 2 | B2.3 | packages/ai-proxy/src/call.ts | Caps are summed in JS over ai_usage rows | Add drizzle-orm to ai-proxy, use one SQL sum() | low |
| 3 | B2.3 | packages/ai-proxy/src/call.ts | Extended thinking off for recipe-writer and legality (API forbids it with a forced tool) | Thinking + tool_choice auto, reject answers without the tool call | medium |
| 4 | B2.3 | packages/ai-proxy/src/prompts.ts | Tool input_schema is a flattened copy of the JSON schema (top-level allOf/oneOf removed); zod still checks the exact shape | Send the exact schema once the API accepts top-level combinators | low |
| 5 | B2.3 | packages/ai-proxy/src/call.ts | ai_usage rows are written in the caller's tx; a rollback on AiError loses them (R14, caps) | Write usage on its own connection | medium |
| 6 | B5.1 | apps/extension/src/allowlist.ts | Allowlist response checked by hand, not zod | Add zExtensionAllowlist to @orchesh/shared; parse it here and in the route | low |
| 7 | B5.1 | apps/extension/src/allowlist.ts | Allowlist fetch authenticates with the app session cookie | B5.2 sends the paired extension token instead | medium |
| 8 | B3.1 | apps/web/src/components | Right panel hidden below lg width, no mobile menu | Collapsible nav/panel (Radix Dialog sheet) for narrow screens | low |
| 10 | B2.5 | packages/resolver/src/index.ts | Keyword guard (`GATE_LABEL`) blocks CLICK on gate buttons | Use the B5.5 gate detector result in the snapshot | medium |
| 11 | B2.5 | packages/resolver/src/server.ts | Cache hits read then written in the same tx; a concurrent run can lose one count | `hits + 1` in SQL (have `@orchesh/db` re-export drizzle operators) | low |
| 12 | B2.5 | packages/resolver/src/index.ts | AI turn input has no few-shots | Add `CacheStore.recent(pageSig, 3)` and pass `fewshots` (docs/06 §5) | low |
| 13 | B3.5 | packages/db/src/audit.ts | `verifyAuditChain` loads the whole chain into memory | Page through by seq in batches | low |
| 14 | B5.3 | apps/extension/src/page/snapshot.ts | `visibility:hidden` hides the whole subtree; a visible child is missed | Treat visibility as hidden only on leaf nodes or controls | low |
| 15 | B5.3 | apps/extension/src/page/snapshot.ts | Top frame only; iframe portals are not snapshotted | `allFrames` + one snapshot per frame | medium |
| 16 | B5.2 | apps/extension/src/socket.ts | No heartbeat frame; in a silent wait the worker may sleep and drop the socket (the 30 s tick reconnects) | Add a `ping` frame to `ext-messages.schema.json`, send every 20 s while a run is open | medium |
| 17 | B3.2 | apps/web/src/lib/auth.ts | No mail sender; verify links only reach the server log (prod sign-up cannot complete) | SES sender behind this function | medium |
| 18 | B3.2 | apps/web/src/lib/auth.ts | No forgot/reset-password pages | Add both pages; log the link via sendLink | medium |
| 19 | B3.2 | apps/web/src/app/(app)/settings/security/TotpSetup.tsx | TOTP setup key shown as text, no QR code | Render `uri` as a QR code | low |
| 20 | B5.4 | apps/extension/src/page/execute.ts | CLICK gate guard is label words only | Call `page/gates.ts` `detectGates` before every CLICK | medium |
| 21 | B5.4 | apps/extension/src/page/execute.ts | SELECT handles native `<select>` only; ARIA comboboxes return `no_match` | Open the listbox, click the matching `role=option` | medium |
| 22 | B5.4 | apps/extension/src/background.ts | Run tab = last-used allowlisted tab, kept in memory, re-picked after worker restart | App names the tab with the run, or the side panel pins it | medium |
| 23 | B5.4 | apps/extension/src/background.ts | The WebSocket event's JSON string holds the value until garbage collection | Fetch the value as bytes over a one-shot HTTP route, zero the buffer after typing | low |
| 24 | B5.5 | apps/extension/src/page/gates.ts | Gate detection is keyword rules on labels only | Per-site gate rules learned from Teach recordings (skill gates file) | medium |
| 25 | B5.5 | packages/resolver/src/index.ts | The resolver has its own copy of the gate keywords (`GATE_LABEL`) | Switch it to `detectGates` | low |
| 26 | B5.6 | apps/extension/src/page/mask.ts | Value regex copied from packages/snapshot (not exported there) | Export `VALUE_RE`/`looksLikeValue` from @orchesh/snapshot | medium |
| 27 | B5.6 | apps/extension/src/page/mask.ts | Text inside open shadow roots is not scanned (fields there still covered via snapshot refs) | Walk shadow roots | low |
| 28 | B5.6 | apps/extension/src/background.ts | Evidence trigger state is worker memory, lost on worker restart | Keep it in storage.session | low |
| 29 | B5.6 | apps/extension/src/background.ts | Screenshot capture relies on `activeTab` only (in force only after a toolbar click on the run tab; lost on origin change) — a moment without it has no evidence | Optional `<all_urls>` asked once at pairing, or chrome.debugger `Page.captureScreenshot` | high |
| 30 | B5.6 | apps/extension/src/background.ts | One evidence upload attempt, no retry | Retry with backoff while the run is active | low |
| 31 | B5.7 | apps/extension/src/prepare.ts | Clipboard cleared after 60 s without checking it still holds our value (no `clipboardRead`); may wipe something the user copied later | Clear from an offscreen document and compare a hash | medium |
| 32 | B5.7 | apps/extension/src/prepare.ts | Copied value lingers in memory until GC (JS strings cannot be zeroed) | Read bytes, write a ClipboardItem, zero the buffer | low |
| 33 | B3.4 | apps/web/src/lib/clients.ts | Aadhaar checked by shape only (no Verhoeff) | Add `zAadhaar` with Verhoeff to `packages/shared/src/validators.ts` | low |
| 34 | B3.4 | apps/web/src/lib/clients.ts | Client kinds listed in web code, not enums.ts (`clients.kind` is text) | Add `clientKind` to enums.ts + pg enum | low |
| 35 | B3.4 | apps/web/src/app/api/clients/[id]/documents/route.ts | Blob written before commit; a failed commit leaves an orphan blob (consent route too) | Job deletes blobs under `u/<userId>/c/` with no row | low |
| 36 | B5.8 | apps/extension/src/page/recorder.ts | `record_events` flush is fire-and-forget | Ack + resend from the buffer | medium |
| 37 | B5.8 | apps/extension/src/page/recorder.ts | An event is dropped when its snapshot fails | Record a `human` gap marker | low |
| 38 | B5.8 | apps/extension/src/page/recorder.ts | SPA route changes seen only at the next event or stop | Poll `location.href` or a main-world history hook | low |
| 39 | B3.3 | apps/web/src/app/api/extension/pair/route.ts | Pair rate limit = in-memory per-IP counter per process; trusts the first X-Forwarded-For hop | Shared counter in Postgres keyed by the load balancer's client IP | medium |
| 40 | B3.3 | apps/web/src/lib/device.ts | No server-side idle expiry for device tokens (only the extension's 30 min drop, A-28) | Treat `last_seen` older than SESSION_IDLE_MINUTES as expired in `requireDevice` / `isDeviceActive` | medium |
| 41 | B3.3 | apps/web/src/lib/device.ts | Revoke listeners are in-process only; a gateway in another process is not told | Postgres LISTEN/NOTIFY on revoke | low |
| 42 | B6.1 | packages/db/src/skills.ts | A tx that rolls back after the blob puts leaves unreferenced blobs under its skill id | B9 job deletes blobs under `u/*/skills/<id>/` with no skills row | low |
| 43 | B5.8 | apps/extension/src/background.ts | Teach state lives in worker memory (kept alive by a 20 s API call); a worker crash loses the recording | Keep session, tab and buffered events in storage.session; refetch binds on wake | medium |
| 44 | B5.8 | apps/extension/src/background.ts | `record_start` sends an empty static set: traces keep labels but no free text or shown options | Binds route also returns static sets per page_sig | low |
| 45 | B5.8 | apps/extension/src/background.ts | Trace uploaded once, no retry; a failed POST loses the demonstration | Keep in memory, retry with backoff | medium |
| 46 | B5.8 | apps/extension/src/background.ts | Events past 5000 (`zTrace` cap) are dropped | Stop recording at the cap and tell the user | low |
| 47 | B4.1 | apps/web/src/lib/runs.ts | Run status listeners are in-process only | Postgres LISTEN/NOTIFY on run status | low |
| 48 | B4.1 | apps/web/src/app/api/tasks/route.ts | GET /api/tasks has no paging | Cursor on created_at | low |
| 49 | B4.2 | apps/web/src/lib/ws/jwt.ts | Single-use JWT `jti` kept in process memory | Postgres table with unique `jti` (or Redis SET NX), expired after `exp` | medium |
| 50 | B4.2 | apps/web/src/lib/ws/gateway.ts | WebSocket connections live in one process | Sticky routing by run_id, or Postgres LISTEN/NOTIFY | medium |
| 51 | B4.2 | apps/web/src/lib/ws/gateway.ts | No server ping; a dead socket stays until a reconnect replaces it | `ws.ping()` every 30 s, terminate on missed pong | low |
| 52 | B6.4 | packages/db/src/autonomy.ts | Per-run autonomy markers found by LIKE on audit_log.target | `run_id` column on audit_log or a skill_autonomy_events table | low |
| 53 | B4.5 | apps/web/src/app/api/extension/runs/[runId]/evidence/route.ts | Blob written before commit; a failed commit leaves an orphan blob | Job deletes blobs under `u/<userId>/r/` with no evidence row | low |
| 54 | B4.5 | packages/db/src/deadlines.ts | Deadline idempotency is in code (run row lock + check), no unique index on (run_id, kind) | Add `unique(run_id, kind)` in a migration | low |
| 55 | B4.3 | apps/web/src/lib/engine/loop.ts | Per-run loop state in process memory (incl. pauses already taken; a restart may ask again) | Persist loop state in runs / a run_state table | medium |
| 56 | B4.3 | apps/web/src/lib/engine/loop.ts | A lost reply re-syncs by closing the socket with 4001 so the extension reconnects | Explicit resync frame | low |
| 57 | B4.3 | apps/web/src/lib/engine/loop.ts | No few-shots in the resolver prompt | Recent cache hits per page_sig as few-shots (docs/06 §5) | low |
| 58 | B4.3 | apps/web/src/lib/engine/pages.ts | Client counts per candidate static hash live in memory (lost on restart) | Store counts in a table | medium |
| 59 | B4.3 | apps/web/src/lib/engine/pages.ts | Static set updated by read-merge-write of the jsonb column | Atomic jsonb update in SQL | low |
| 60 | B7.6 | apps/web/src/lib/usage.ts | First run vs replay = row_number() over all the user's runs on every page load | Store a first_run flag in createRun, or index runs (skill_id, started_at) | low |
| 61 | B7.1 | apps/web/src/lib/orchestrator.ts | Routing scores and thresholds (EXACT_STEP, CONFIDENT, MARGIN) set by hand | Tune on evals/route | medium |
| 62 | B7.1 | apps/web/src/lib/orchestrator.ts | Whole catalog (agents, sub-agents, versions, clients) read for every message | Cache per user, or match clients in SQL with pg_trgm | low |
| 63 | B7.1 | apps/web/src/lib/orchestrator-chat.ts | One chat per user (latest), no chat list | Chat list + chatId in the URL | low |
| 64 | B8.1 | apps/simulator/src/clients.ts | 5 canary clients, not the 20 profiles of docs/08 §2 (no LLP) | Add 15 profiles to packages/shared/src/canary.ts | medium |
| 65 | B8.1 | apps/simulator/src/pages.ts | 10 states, not all 36 states/UTs | Full state/UT list | low |
| 66 | B8.1 | apps/simulator/src/pages.ts | Uploads keep only the file name (urlencoded post) | Multipart parse with size/type checks | medium |
| 67 | B8.1 | apps/simulator/src/server.ts | Sessions in memory, no TTL or cap | TTL + cap | low |
| 68 | B8.1 | apps/simulator/src/server.ts | A TRN works only in the session that created it | Global TRN → application map | low |
| 69 | B9.2 | infra/src/stack.ts | RDS single-AZ on t4g.small | `multiAz: true` + bigger class before real clients | medium |
| 70 | B9.2 | infra/src/stack.ts | Service runs one task (docs/02 says two): the WebSocket map is per process (A-42) | LISTEN/NOTIFY for sendToRun/closeRun, then `desiredCount: 2` | medium |
| 71 | B9.2 | infra/src/stack.ts | DB URL secrets built once at deploy, never rotated | Rotation Lambda rewriting the URL secret + role password together | low |
| 72 | B6.2 | packages/db/src/teach.ts | Teach status is a text column, not an enum in enums.ts | Add `teachStatus` to enums.ts + pg enum | low |
| 73 | B6.2 | apps/web/src/lib/teach-check.ts | Submit and payment steps spotted by words in intent and labels | Use the gate detector on the stored snapshot | medium |
| 74 | B6.2 | apps/web/src/lib/teach-check.ts | An unbound bind blocks the draft (record again); no "Which field is this?" picker | Picker that lets the user assign the bind | medium |
| 75 | B6.2 | apps/web/src/lib/teach.ts | Checker failures are not sent back to the writer for a retry | One bounded writer retry with the checker problems | low |
| 76 | B6.2 | apps/web/src/app/api/extension/teach/[sessionId]/trace/route.ts | Blob written before commit; a failed commit leaves an orphan trace blob | Job deletes trace blobs with no teach_sessions row | low |
| 77 | B7.4 | apps/web/src/lib/review.ts | PII with a validator is decrypted twice (mask + check) | loadProfile returns the validator result | low |
| 78 | B7.3 | apps/web/src/lib/queue.ts | No paging; all tasks read at once | Cursor paging | low |
| 79 | B7.3 | apps/web/src/app/(app)/queue/status.ts | `RUN_STATUS` copies the map in usage/page.tsx; `GATE_WORD` copies YourTurnCard's words | One shared status/gate word module | low |
| 80 | B7.3 | apps/web/src/app/(app)/runs/[id]/RunControls.tsx | Live run page refreshes from the DB every 5 s | Push status from `runStatusChanged` | medium |
| 81 | B7.8 | apps/web/src/components/RightPanel.tsx | Gate icons copied from YourTurnCard's GATE map | Export one gate map (icon + word), reuse in panel, queue and card | low |
| 82 | B8.3 | packages/db/seed/reg01/README.md | Recipe covers Promoter / Partner 1 only (no loop construct; 2+ rows also change the page signature) | Loop construct in the recipe schema | medium |
| 83 | B8.3 | packages/db/seed/reg01/README.md | Promoter and signatory personal fields use the business profile binds (right only for a proprietorship) | Per-person binds in the client profile | medium |
| 84 | B8.3 | packages/db/seed/reg01/README.md | Fields with no client field key (names, DOB, gender, dates, proof-type selects, HSN/SAC, declaration) are left to the human | Add profile fields + binds | medium |
| 85 | B8.3 | packages/db/seed/reg01/README.md | DSC vs EVC choice is in `branches`, but the loop ignores branches: both signing gates open | Branch support in the outer loop | low |
| 86 | B8.3 | packages/db/seed/reg01/README.md | No Aadhaar authentication / GSK step (the simulator has none) | Add to simulator + recipe | low |
| 87 | B8.3 | packages/db/src/seed.ts | The dev seed approves and signs the REG-01 skill on the demo user's behalf | Owner approves the seed skill in the UI | low |
| 88 | B3.3 | apps/web/src/app/api/extension/pair/route.ts | Extension version is stored but not enforced (docs/11 §2: server rejects old versions) | `MIN_EXTENSION_VERSION` check in pair, token and allowlist routes | medium |
| 89 | B8.2 | apps/simulator/src/evals/route.ts | Route set covers the AI path only; the 0-token keyword router in apps/web is not importable, so docs/08 "≥ 60 % at 0 tokens" is not measured | Move the router into a package | medium |
| 90 | B8.2 | apps/simulator/src/evals/leak.ts | Leak page tree built from simulator field lists, not parsed from its HTML | Playwright + the DOM adapter | medium |
| 91 | B6.3 | apps/web/src/lib/skill-pages.ts | Blob key and byte checks copied from packages/db/src/skills.ts | Export `readSkillVersionFiles` from skills.ts | medium |
| 92 | B7.5 | apps/web/src/lib/skill-pages.ts | `lastRuns` reads every run and keeps the newest in JS | `distinct on (subagent_id)` query | low |
| 93 | B6.3 | apps/web/src/lib/skill-change.ts | `SUBMIT_WORDS` regex copied from teach-check.ts; `diffText` is a text copy of SkillDiff's row logic | Export both and reuse | low |
| 94 | B7.7 | apps/web/src/lib/legality.ts | Fetch address checked by DNS before the fetch, not pinned (DNS rebinding window) | undici Agent whose `connect.lookup` re-checks the address | medium |
| 95 | B7.7 | apps/web/src/lib/legality.ts | No `rules.terms_url` column; `terms_hash` stores `"<sha256> <url>"` | Add `rules.terms_url` in a migration | medium |
| 96 | B7.7 | apps/web/src/lib/legality.ts | Only the terms page is fetched (no robots.txt or API policy) | Also fetch `/robots.txt` into `{{terms}}` | low |
| 97 | B9.1 | apps/web/src/lib/jobs/retention.ts | `legal_hold` is per row, not inherited (a client hold does not keep its runs or evidence) | One hold function for all rows of a client or run | medium |
| 98 | B9.1 | apps/web/src/lib/jobs/retention.ts | Deleting expired audit_log rows makes `verifyAuditChain` fail at the first kept row | Per-user chain anchor (last deleted hash) | medium |
| 99 | B9.1 | apps/web/src/lib/jobs/retention.ts | A failed blob delete is logged, never retried | Pending-deletes table | low |
| 100 | B9.1 | apps/web/src/lib/jobs/retention.ts | Orphan blobs (rows 35, 42, 53, 76) are not swept: BlobStore has no `list` | Add `list(prefix)` to BlobStore, then sweep | low |
