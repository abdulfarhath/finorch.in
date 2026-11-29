# SHORTCUTS.md — shortcut ledger

Every deliberate shortcut in the code has a comment:

```ts
// shortcut: <what was simplified> — upgrade: <what to do later>
```

and one row here, added in the same change. The owner uses this list to plan testing and refactoring.
`grep -rn "shortcut:" apps packages infra` must match this table: one row per comment.
Numbers are stable (code and docs cite them); gaps are rows resolved or merged (3, 6, 7, 9, 10, 12, 15, 17, 18, 19, 20, 21, 25, 35, 42, 49, 53, 55, 58, 64–66, 76, 82–86, 88, 89, 97–100; FX1.1 removed 13, 33, 34, 48, 52, 54, 77, 78, 128 with their code; 136–141 were FX1.1→FX1.2/1.3 bridges, resolved; 8 and 81 went with the old RightPanel when the FX3.3 shell was integrated; 60 went with the old usage query in FX8.3; at the training merge 156–161, 183, 184 went with the engine stubs, 182 was resolved, 28 merged into 177, 22 became 196; the flowprint port loop (loop/) resolved 38, 209 and 210).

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
| 4 | B2.3 | packages/ai-proxy/src/prompts.ts | Tool input_schema is a flattened copy of the JSON schema (top-level allOf/oneOf removed); zod still checks the exact shape | Send the exact schema once the API accepts top-level combinators | low |
| 5 | B2.3 | packages/ai-proxy/src/call.ts | ai_usage rows are written in the caller's tx; a rollback on AiError loses them (R14, caps) | Write usage on its own connection | medium |
| 11 | B2.5 | packages/resolver/src/server.ts | Cache hits read then written in the same tx; a concurrent run can lose one count | `hits + 1` in SQL (have `@orchesh/db` re-export drizzle operators) | low |
| 14 | B5.3 | apps/extension/src/page/snapshot.ts | `visibility:hidden` hides the whole subtree; a visible child is missed | Treat visibility as hidden only on leaf nodes or controls | low |
| 16 | B5.2 | apps/extension/src/socket.ts | No heartbeat frame; in a silent wait the worker may sleep and drop the socket (the 30 s tick reconnects) | Add a `ping` frame to `ext-messages.schema.json`, send every 20 s while a run is open | medium |
| 23 | B5.4 | apps/extension/src/background.ts | The WebSocket event's JSON string holds the value until garbage collection | Fetch the value as bytes over a one-shot HTTP route, zero the buffer after typing | low |
| 24 | B5.5 | packages/snapshot/src/gates.ts | Gate detection is keyword rules on labels only | Per-site gate rules learned from Teach recordings (skill gates file) | medium |
| 26 | B5.6 | apps/extension/src/page/mask.ts | Value regex copied from packages/snapshot (not exported there) | Export `VALUE_RE`/`looksLikeValue` from @orchesh/snapshot | medium |
| 29 | B5.6 | apps/extension/src/background.ts | Evidence capture needs Chrome's activeTab on the run tab (toolbar click or shortcut, per tab, lost on origin change); a run does not wait for it, so a moment before the click has no screenshot (side panel prompt, missed count, `run.evidence.missing` audit row) | Server holds acts while the extension reports no_grant (new gate kind), or owner accepts chrome.debugger Page.captureScreenshot | medium |
| 30 | B5.6 | apps/extension/src/background.ts | One evidence upload attempt, no retry | Retry with backoff while the run is active | low |
| 31 | B5.7 | apps/extension/src/prepare.ts | Clipboard cleared after 60 s without checking it still holds our value (no `clipboardRead`); may wipe something the user copied later | Clear from an offscreen document and compare a hash | medium |
| 32 | B5.7 | apps/extension/src/prepare.ts | Copied value lingers in memory until GC (JS strings cannot be zeroed) | Read bytes, write a ClipboardItem, zero the buffer | low |
| 36 | B5.8 | apps/extension/src/page/recorder.ts | `record_events` flush is fire-and-forget | Ack + resend from the buffer | medium |
| 37 | B5.8 | apps/extension/src/page/recorder.ts | An event is dropped when its snapshot fails | Record a `human` gap marker | low |
| 39 | B3.3 | apps/web/src/app/api/extension/pair/route.ts | Pair rate limit = in-memory per-IP counter per process; trusts the first X-Forwarded-For hop | Shared counter in Postgres keyed by the load balancer's client IP | medium |
| 40 | B3.3 | apps/web/src/lib/device.ts | No server-side idle expiry for device tokens (only the extension's 30 min drop, A-28) | Treat `last_seen` older than SESSION_IDLE_MINUTES as expired in `requireDevice` / `isDeviceActive` | medium |
| 41 | B3.3 | apps/web/src/lib/device.ts | Revoke listeners are in-process only; a gateway in another process is not told | Postgres LISTEN/NOTIFY on revoke | low |
| 43 | B5.8 | apps/extension/src/background.ts | Teach state lives in worker memory (kept alive by a 20 s API call); a worker crash loses the recording | Keep session, tab and buffered events in storage.session; refetch binds on wake | medium |
| 44 | B5.8 | apps/extension/src/background.ts | `record_start` sends an empty static set: traces keep labels but no free text or shown options | Binds route also returns static sets per page_sig | low |
| 45 | B5.8 | apps/extension/src/background.ts | Trace uploaded once, no retry; a failed POST loses the demonstration | Keep in memory, retry with backoff | medium |
| 46 | B5.8 | apps/extension/src/background.ts | Events past 5000 (`zTrace` cap) are dropped | Stop recording at the cap and tell the user | low |
| 47 | B4.1 | apps/web/src/lib/runs.ts | Run status listeners are in-process only | Postgres LISTEN/NOTIFY on run status | low |
| 50 | B4.2 | apps/web/src/lib/ws/gateway.ts | WebSocket connections live in one process; a second app process is refused per run by a Postgres advisory lock (socket closed with 4001) | Sticky routing by run_id, or Postgres LISTEN/NOTIFY to reach the process that holds the socket | medium |
| 51 | B4.2 | apps/web/src/lib/ws/gateway.ts | No server ping; a dead socket stays until a reconnect replaces it | `ws.ping()` every 30 s, terminate on missed pong | low |
| 56 | B4.3 | apps/web/src/lib/engine/loop.ts | A lost reply re-syncs by closing the socket with 4001 so the extension reconnects | Echo a do id in result frames | low |
| 57 | B4.3 | apps/web/src/lib/engine/loop.ts | No few-shots in the resolver prompt (`fewshots` is "None.") | Add `CacheStore.recent(pageSig, 3)`; pass recent cache hits per page_sig as few-shots (docs/06 §5) | low |
| 59 | B4.3 | apps/web/src/lib/engine/pages.ts | Static set updated by read-merge-write of the jsonb column | Atomic jsonb update in SQL | low |
| 61 | B7.1 | apps/web/src/lib/orchestrator-keywords.ts | Routing scores and thresholds (EXACT_STEP, CONFIDENT, MARGIN) set by hand | Tune on evals/route | medium |
| 62 | B7.1 | apps/web/src/lib/orchestrator.ts | Whole catalog (agents, sub-agents, versions) read for every message | Cache per user | low |
| 63 | B7.1 / FX4.4 | apps/web/src/lib/orchestrator-chat.ts | One running chat per user (the latest) unless a session names its chat | Chat list in the side nav | low |
| 67 | B8.1 | apps/simulator/src/server.ts | Sessions in memory, no TTL or cap | TTL + cap | low |
| 68 | B8.1 | apps/simulator/src/server.ts | A TRN works only in the session that created it | Global TRN → application map | low |
| 69 | B9.2 | infra/src/stack.ts | RDS single-AZ on t4g.small | `multiAz: true` + bigger class before real clients | medium |
| 70 | B9.2 | infra/src/stack.ts | Service runs one task (docs/02 says two): the WebSocket map is per process (A-42) | LISTEN/NOTIFY for sendToRun/closeRun, then `desiredCount: 2` | medium |
| 71 | B9.2 | infra/src/stack.ts | DB URL secrets built once at deploy, never rotated | Rotation Lambda rewriting the URL secret + role password together | low |
| 72 | B6.2 | packages/db/src/teach.ts | Teach status is a text column, not an enum in enums.ts | Add `teachStatus` to enums.ts + pg enum | low |
| 73 | B6.2 | apps/web/src/lib/teach-check.ts | Submit and payment steps spotted by words in intent and labels | Use the gate detector on the stored snapshot | medium |
| 74 | B6.2 | apps/web/src/lib/teach-check.ts | An unbound bind blocks the draft (record again); no "Which field is this?" picker | Picker that lets the user assign the bind | medium |
| 75 | B6.2 | apps/web/src/lib/teach.ts | Checker failures are not sent back to the writer for a retry | One bounded writer retry with the checker problems | low |
| 79 | B7.3 | apps/web/src/lib/run-words.ts | `RUN_STATUS` copies the map in usage/page.tsx | One shared status module | low |
| 80 | B7.3 | apps/web/src/app/(app)/runs/[id]/RunLive.tsx | The live run page polls GET /api/runs/:id/view every 2.5 s | Push status from `runStatusChanged` (SSE) | medium |
| 87 | B8.3 | packages/db/src/seed.ts | The dev seed approves and signs the REG-01 skill on the demo user's behalf | Owner approves the seed skill in the UI | low |
| 90 | B8.2 | apps/simulator/src/evals/leak.ts | Leak page tree built from simulator field lists, not parsed from its HTML | Playwright + the DOM adapter | medium |
| 91 | B6.3 | apps/web/src/lib/skill-pages.ts | Blob key and byte checks copied from packages/db/src/skills.ts | Export `readSkillVersionFiles` from skills.ts | medium |
| 92 | B7.5 | apps/web/src/lib/skill-pages.ts | `lastRuns` reads every run and keeps the newest in JS | `distinct on (subagent_id)` query | low |
| 93 | B6.3 | apps/web/src/lib/skill-change.ts | `SUBMIT_WORDS` regex copied from teach-check.ts | Export it from teach-check.ts and reuse | low |
| 94 | B7.7 | apps/web/src/lib/legality.ts | Fetch address checked by DNS before the fetch, not pinned (DNS rebinding window) | undici Agent whose `connect.lookup` re-checks the address | medium |
| 95 | B7.7 | apps/web/src/lib/legality.ts | No `rules.terms_url` column; `terms_hash` stores `"<sha256> <url>"` | Add `rules.terms_url` in a migration | medium |
| 96 | B7.7 | apps/web/src/lib/legality.ts | Only the terms page is fetched (no robots.txt or API policy) | Also fetch `/robots.txt` into `{{terms}}` | low |
| 101 | B7.3 | apps/web/src/lib/run-words.ts | `GATE_WORD` copies the words of YourTurnCard's GATE map | Export one gate word map and reuse it | low |
| 102 | B6.3 | apps/web/src/lib/skill-change.ts | `diffText` is a text copy of SkillDiff's row logic | Export `skillDiffRows(before, after)` from SkillDiff.tsx and use it for both | low |
| 103 | B8.3 | apps/simulator/src/sigs.ts | Signature check runs the snapshot code on jsdom with no computed-style hidden check (the extension passes one); the simulator CSS hides nothing | Run the extension's isHidden in a real browser (e2e) | low |
| 104 | B3.3 | apps/web/src/lib/device.ts | Extension version check: WebSocket upgrade and logout are not version-aware; on a 426 the side panel shows no "update" state after pairing | Check in isDeviceActive; let logout through; session flag in the extension on 426 | low |
| 105 | B3.2 | apps/web/src/lib/auth.ts | Auth mail is fire-and-forget: a failed SES send is only logged, no retry or outbox | Outbox table drained by a job, or SES event destination for bounces | low |
| 106 | B9.2 | infra/src/stack.ts | SES API calls leave through the NAT, not a VPC endpoint | Add the SES interface endpoint in the app subnets | low |
| 107 | post-v1 | apps/web/src/app/(app)/settings/security/actions.ts | Account-deletion password re-check has no rate limit of its own (needs a live session) | Count failures per user and lock, like two_factors.locked_until | low |
| 108 | B5.4 | apps/extension/src/page/execute.ts | Live-text click backstop (`looksLikeGate`) applies the shared label rule without page context, so a generic "Proceed" whose label the snapshot hid is not caught by it | Keep link text of gate pages in the static set, or scan the live DOM with the page rule | low |
| 109 | B8.1 | apps/simulator/src/pages.ts | 3 districts per State / UT, offered as datalist suggestions only; District stays a free text box (a select would change the seed's page signatures and targets) | Full district list and a State-dependent District select, then recompute the seed signatures | low |
| 110 | B8.2 | apps/web/src/lib/orchestrator-keywords.ts | Task-changing word list (`CHANGES_TASK`: no/not/cancel/revoke/amend/…) in the keyword router is hand-set and English only | Grow it from evals/route cases the router answers wrongly (E2) | medium |
| 111 | B8.2 | apps/simulator/src/evals/route.ts | Route set has 30 cases (docs/08 says 50); 0-token rate is exactly at the 60 % gate (18/30) and only 20 cases expect `run` | Add 20 cases, more keyword-reachable ones and more traps | medium |
| 112 | B4.3 | apps/web/src/lib/engine/loop.ts | A page signature the recipe uses again further on (a second login on the same page) reads as "the human moved on" | Follow `expect.next_page` links from the current step instead of a plain search | medium |
| 113 | post-v1 | apps/web/src/lib/poll.ts | The 25 minute "page was used" window is fixed, not read from `SESSION_IDLE_MINUTES` | Pass the server's idle minutes to the page | low |
| 114 | post-v1 | apps/web/src/app/api/extension/runs/[runId]/sheet/sheet.ts | Sheet sections are numbered ("Page n"), not named | Keep a page title per recipe page at Teach time | low |
| 115 | B5.3 | apps/extension/src/background.ts | Child frames on another origin are not snapshotted, even on an allowlisted host (same-origin child frames are) | Send the run's recipe domains with the run and accept frames on those hosts | medium |
| 116 | B4.3 | apps/web/src/lib/engine/loop.ts | Prepare + check: any unknown signature on a recipe page's URL path counts as a changed page, so a modal or one extra control on a known page also pauses with "Skill needs repair" (Resume goes on once it is gone) | Pause only when the step's target is missing from the page | medium |
| 117 | B8.3 | packages/shared/src/client-fields.ts | 3 promoter / partner slots (`PROMOTER_SLOTS`) in the client profile and the recipe; the portal takes up to 10 | More slots, or a repeat construct in the recipe schema | medium |
| 118 | B8.3 | packages/db/seed/reg01/README.md | Recipe fills 3 promoter rows; rows 4–10 are added by the human | More slots, or a repeat construct in `recipe.schema.json` | medium |
| 119 | B8.3 | packages/db/seed/reg01/README.md | Radio buttons and the activity check box are one `when`-branched CLICK step per option (the executor's SELECT takes no radio group or check box list) | SELECT by bind on a radio group / check box list in the executor | low |
| 120 | B8.3 | packages/db/seed/reg01/README.md | One business activity per profile (`session.place_activity`); more boxes are ticked by the human | A list value and an `includes` condition | low |
| 121 | B8.3 | packages/db/seed/reg01/README.md | Every person's photograph uploads `file.photo` | Per-person document keys (`file.promoter2_photo` …) | medium |
| 122 | B8.3 | packages/db/seed/reg01/README.md | Goods only (`session.goods_hsn`); SAC codes for services are left to the human | `session.goods_sac` with a `when` | low |
| 123 | B8.3 | packages/db/seed/reg01/README.md | Optional fields are not bound (middle name, citizen, also signatory, primary signatory, premises, floor, landmark, office phone, constitution proof); the human fills them | Add profile fields + binds (the comment names no upgrade) | low |
| 124 | B8.1 | packages/db/seed/reg01/README.md | The simulator always asks Aadhaar authentication and then a GSK appointment (the portal asks GSK only when biometric verification is needed) | A profile flag and a `when` on `gsk.book` | low |
| 125 | dev | apps/web/src/lib/dev-auth.ts | Dev-only login bypass: `ORCHESH_DEV_AUTH_BYPASS=1` (not in production) makes every request the seeded demo user (owner request 2026-11-23, for local testing) | Unset the variable and delete `dev-auth.ts` and its callers in `session.ts`, `proxy.ts`, `server.ts` before any deployment | high |
| 126 | B7.7 | apps/web/src/lib/site-check.ts | Bare site names in a chat message are told apart from file names (`report.pdf`) by a short list of file endings, not the public suffix list; a word like `notes.final` can still start a (harmless, guarded) terms lookup | Check the last label against the IANA TLD list | low |
| 127 | FX0.2 | packages/shared/src/legacy-enums.ts | v2.1 enums the v3 `enums.ts` dropped (autonomy, taskStatus, retentionClass, valueSource, tier, extensionSessionStatus, card) kept so old tables and pages still typecheck | Delete each with FX1.1 (columns), FX2.1/FX2.2 (pages, logic), FX4.1 (cards), then delete the file | medium |
| 129 | FX0.2 | packages/shared/src/legacy-enums.ts | BLOCKED / MISSING_DATA / PORTAL_DOWN hand-over kinds kept beside the 9 real gates (`HandoverKind`) for the replay loop, resolver, panels | FX5.5 / FX6.1 / FX7.1 turn them into the stuck step, missing_data card and a plain error; drop the list | medium |
| 130 | FX0.2 | packages/db/src/schema.ts | `gate_events.kind` typed as HandoverKind; the DB gate_kind type still holds the old values | FX1 migration keeps them in gate_kind or makes the column text; FX7.1 stores real gates only | medium |
| 131 | FX0.2 | packages/ai-proxy/src/call.ts | max_tokens for explorer / recipe-tidy / commander are guesses from TRAINING_LOOP §6 | Set from measured ai_usage after the first training runs | low |
| 132 | FX3.2 | apps/web/src/components/Avatar.tsx | Avatars served as prebuilt SVG files (`public/avatars`), not a TypeScript port of `mascot.py` (loop 6.3: was `avatar.py`) | Port mascot.py if avatars must be generated at runtime (new agent colours) | low |
| 133 | FX3.1 | apps/web/src/app/globals.css | Purple tokens (`--purple*`) and the light theme are not yet moved to the Hallmark accent / paper tokens | Map them to `--color-accent` and Hallmark light tokens when the pages are rebuilt | low |
| 132 | FX3.2 | apps/web/src/components/Avatar.tsx | Avatars served as prebuilt SVG files (`public/avatars`), not a TypeScript port of `avatar.py` | Port avatar.py if avatars must be generated at runtime (new officer colours) | low |
| 133 | FX3.1 | apps/web/src/app/globals.css | Purple tokens (`--purple*`) are not yet moved to the Hallmark accent (the light theme moved to Hallmark tokens in loop 6.4) | Map them to `--color-accent` when the pages are rebuilt | low |
| 134 | FX4.1 | apps/web/src/components/templates/renderers/data.tsx | Chart template draws every kind as a horizontal bar list of the first series, plus an accessible data table | Real line / stacked charts | low |
| 135 | FX4.1 | apps/web/src/components/templates/renderers/data.tsx | Text template shows markdown as plain paragraphs (no markup parsed) | A tiny safe markdown renderer (bold, lists, links) | low |
| 142 | FX3.3 | apps/web/src/components/shell/SideNav.tsx | "new session" links to `/sessions/new`, which does not exist yet | Point at the real new-session flow when FX4.5 builds it | medium |
| 143 | FX3.3 | apps/web/src/components/shell/SideNav.tsx | Officer nav items link to `/skills?officer=<slug>` (a filter the skills page does not read yet) | Link the officer page once FX8.2 builds it | low |
| 144 | FX8.6 | apps/web/src/app/(app)/welcome/page.tsx | Welcome "install" step links to the pairing page `/settings/devices/pair` (it survived FX2.1, D-18; the extension's `PAIR_PAGE` uses the same path), not an install page | Keep this path alive in FX8.4 or move both links together; add an install page | low |
| 145 | FX5.8 | apps/extension/static/sidepanel.css | Extension side panel uses system serif / sans fonts: the extension CSP allows no font origin | Bundle the font files in the extension and add `font-src 'self'` | low |
| 146 | FX5.5 | apps/extension/src/background.ts | If the binds route fails during a human step, every typed value is reported `unmatched` (the server asks the user to name it) | Retry the binds route with backoff | medium |
| 147 | FX5.5 | apps/extension/src/page/recorder.ts | The human step keeps the first action seen; "record again" redoes it | Keep the last action before "i did it, continue" | low |
| 148 | FX8.2 | apps/web/src/app/(app)/skills/save/[draftSkillId]/actions.ts | Discard of a draft = skills.status "retired" (no "discarded" status) | A discarded status, or delete with the run link cleared | low |
| 149 | FX4.4 | apps/web/src/components/deck/upload-client.ts | Order box "attach file" names the file `file.<base name>` instead of asking the user | Ask for the name (Session.html "name it") | low |
| 150 | FX4.2 | apps/web/src/lib/cards/enrich.ts | Replay token range is the plan's fixed estimate | Average of the officer's replay runs (ai_usage) | low |
| 151 | FX4.2 | apps/web/src/lib/cards/enrich.ts | No "closest officer" score in agent_create facts | Score officers with the keyword router on taskText | low |
| 152 | FX4.2 | apps/web/src/lib/cards/enrich.ts | save_subagent enricher does not read the draft's saved steps | List the draft steps (no, title, by) once FX5.4 stores them | medium (resolved at integration: save_subagent uses `saveSubagentFacts` with the draft steps) |
| 153 | FX4.2 | apps/web/src/lib/cards/enrich.ts | Step titles are step ids; tokens per step not split out | Join the saved step intent and per-step ai_usage | low |
| 154 | FX4.2 | apps/web/src/lib/cards/enrich.ts | Named server queries for `table.source` not built; rows are what the producer sent | Whitelist of named queries filling rows | low |
| 155 | FX4.2 | apps/web/src/lib/cards/enrich.ts | result, field_review and chart are not enriched here | Add their enrichers next to the others | low (result and field_review resolved at integration; chart still open) |
| 162 | FX8.5 | apps/web/src/lib/files-list.ts | Files page: newest 200 of each source, merged in JS, no paging | One union query with keyset paging | low |
| 163 | FX8.5 | apps/web/src/lib/files-list.ts | Evidence size is not stored, shown as — | Add a size column when evidence is written (FX7.4) | low |
| 164 | FX4.4 | apps/web/src/lib/guide-text.ts | Guide upload: naive PDF text extraction (no font encodings, ToUnicode maps, object streams) | A PDF text library, or reuse lib/pdf-text.ts | low |
| 165 | FX4.5 | apps/web/src/lib/pdf-text.ts | Session PDF values: small reader of page content streams (raw or FlateDecode), no font maps | A PDF text library if real files need it | medium |
| 166 | FX4.5 | apps/web/src/lib/pdf-text.ts | TJ spacing: a kerning number below -200 reads as a word space | Use glyph widths from the font | low |
| 167 | FX8.1 | apps/web/src/lib/runs-list.ts | Runs page: newest 200 runs, no paging | Keyset paging on (created_at, id) with a "more" link | low |
| 168 | FX8.2 | apps/web/src/lib/save-soldier.ts | Placement percent is a heuristic over the teach-flow score parts | Tune on real placements | low |
| 169 | FX4.4 | apps/web/src/lib/sessions-api.ts | Guide blob replaced: old blob deleted at once, not through blob_deletes | Queue it in blob_deletes after commit | low |
| 170 | FX4.5 | apps/web/src/lib/sessions.ts | Asked-but-empty value = encrypted "" with text_hash "asked" (no empty column) | An `empty` column on session_values | medium |
| 171 | FX6.1 | apps/web/src/lib/engine/replay-cards.ts | Replay cards are inserted into `messages` directly in the shared writer's `{t, v, data, by, tok, enriched_at}` format | Call the shared `appendCard` / `chatOf` from lib/orchestrator-chat.ts (integration) | medium (resolved at integration: replay cards go through `appendCard` / `chatOf`) |
| 172 | FX6.1 | apps/web/src/lib/engine/replay-cards.ts | save_subagent replay token range is the fixed 0–2k estimate | Average of the soldier's replay runs (ai_usage) | low |
| 173 | FX6.1 | apps/web/src/lib/engine/replay-cards.ts | Officer palette rule copied from enrich.ts / shell-data | One shared palette helper | low |
| 174 | FX6.1 | apps/web/src/lib/engine/replay-cards.ts | result `refValue` is null (no ARN read from the receipt page) | Code-read static reference label on the receipt page | medium |
| 175 | FX7.4 | apps/web/src/lib/engine/replay-cards.ts | result evidence `sizeBytes` is 0 (the evidence table has no size column) | Store the PNG byte count at upload | low |
| 176 | FX6.1 | apps/web/src/lib/engine/replay-repair.ts | LOGIN / CAPTCHA met at a non-gate step never propose a new version | Propose them when the same gate shows on two runs in a row | low |
| 177 | FX7.4 | apps/extension/src/background.ts | Evidence flags (screenshot taken, receipt pending/taken) are worker memory; a worker restart can take a second screenshot; the upload route does not yet refuse a second one | Keep the flags in storage.session (the upload route now calls `evidenceSlotFree` and answers 409) | medium (the upload route refuses a second one with 409 `evidence_taken`; row 28 merged here) |
| 178 | FX6.1 | packages/resolver/src/index.ts | A SELECT saved with a static `option` (no value name) cannot be repaired by the AI (act.schema needs `bind` for SELECT) | Add `option` to act.schema / zAct for repair | low |
| 179 | FX5.8 | apps/web/src/lib/run-view.ts | Engine keys for the run page (draftSkillId, stepsExpected, site, receiptRef, valuesUsed, stepInfo) live in `runs.loop_state` JSON (typed in RunLoopState, zod-checked on read), not in columns | Columns or a run_meta table if they need querying | low |
| 180 | FX5.8 | apps/web/src/lib/run-view.ts | "extension connected" = the user's latest extension session seen in the last 90 s, not this run's socket | Ask the gateway whether this run's socket is open | medium |
| 181 | FX6.2 | apps/web/src/lib/run-view.ts | Each poll of a replay run re-loads and re-verifies the skill (signature check) only to name the steps | Cache step names per skill id in process | low |
| 185 | FX6.1 | apps/web/src/app/(app)/sessions/[id]/SessionParts.tsx | `?value=session.x` marks the row with an inline outline (no design token) | A highlight token in the design CSS | low |
| 186 | FX5.1 | apps/web/src/lib/engine/explorer.ts | Run token cap read loosely from `users.settings.runTokenCap` (no UserSettings key, no Settings field); default 120,000 | Add it to UserSettings and the Settings page | medium |
| 187 | FX5.1 | apps/web/src/lib/engine/explore-schema.ts | zod mirrors of explore-act / tidy schemas kept in the engine, not in @orchesh/shared | Move them to packages/shared/src/schemas.ts beside zAct | low |
| 188 | FX5.4 | apps/web/src/lib/engine/step-saver.ts | **Partly closed (loop 3.4, D-116):** an unlabeled control with a stable `data-testid` / `id` / `name` is saved as `#<key>` and found by it. An element with no label and no stable attribute is still saved with a positional label ("button 3") | Keep a stable neighbour fingerprint (nearby static text, form position) | high |
| 189 | FX5.2 | apps/web/src/lib/engine/training.ts | A lost `do` reply (45 s) re-syncs by closing the socket with 4001; the extension reconnects and the AI looks at the page again | Echo a do id in result frames | medium |
| 190 | FX5.6 | apps/web/src/lib/engine/finish.ts | With no officer at all, the draft soldier goes under a new placeholder officer named after the task | A draft placement with no officer row until save and sign | low |
| 191 | FX5.5 / FX5.7 | apps/web/src/app/api/extension/runs/[runId]/binds/route.ts | Binds use the work session's salt, not a fresh salt per run | Per-run salt with hashes taken in the extension from a server-sent HMAC key | medium |
| 192 | FX7.1 | apps/web/src/lib/engine/api.ts | Take over from the app = pause + `held` on the server; there is no server -> extension take_over frame (the side panel keeps its own state) | A server -> extension `control` frame | medium |
| 193 | FX6.2 | apps/web/src/lib/engine/api.ts | `retryRun` ignores `fromStep`: a retry of a finished run starts the task from the beginning (a paused run is resumed in place) | Replay resumes at fromStep via confirmed_step_id | medium |
| 194 | integration | apps/web/src/lib/start-url.ts | A soldier's start page is read from the training run of any of its versions, not from the signed recipe (recipe.schema.json is strict and has no start_url) | A `start_url` field in recipe.json, covered by the content hash and the signature | medium |
| 195 | integration | apps/web/src/lib/engine/explorer.ts | Page text equal to a session value is dropped before the AI table, by exact text hash only; a value inside a longer label still shows | Token n-gram hashes of session values matched against label n-grams | medium |
| 196 | B5.4 | apps/extension/src/background.ts | (row 22 re-pointed) The run tab is the last-used allowlisted tab, kept in memory, re-picked after a worker restart | The app names the tab with the run, or the side panel pins it | medium |
| 197 | owner test | apps/web/src/lib/order-values.ts | A value taken from the order is marked by the label suffix " (from your order)" with source `ai_ask` (no `order` source) | A session_values source `order` in a migration | low |
| 198 | owner test | apps/web/src/lib/engine/training.ts | The "one extraction call per asked name" guard is in memory per connection (`Live.orderTried`); a reconnect may try once more | Keep the tried names in loop_state.training | low |
| 199 | owner test | apps/web/src/lib/chat-answer.ts | A reply is an answer unless it starts with "/", "order " or "new order"; any other text while a run waits for one value is saved as that value | A visible "new order" switch on the order box | medium |
| 200 | D-96 | apps/web/src/app/(app)/settings/actions.ts | Automatic pair codes are limited per user by an in-memory counter (per process, reset on restart) | Count `device.pair_code` audit rows of the last 10 minutes | low |
| 201 | D-97 | apps/web/src/app/(app)/chat/actions.ts | A training start held for a rule confirm lives in server memory for 30 min; a server restart loses it (the user presses start training again) | A `pending_start` jsonb on chats, cleared on resume | low |
| 202 | D-96 | apps/web/src/lib/tell-extension.ts | "different extension id" is inferred: a page sees `chrome.runtime` only when some extension serves this origin, and the message to the configured id failed | The extension answers a public ping with its id | low |
| 203 | D-98 | apps/web/src/lib/legality.ts | Registrable domain from a short built-in list of two-level suffixes, not the Public Suffix List (a.github.io and b.github.io count as one site for a terms page) | The PSL (psl package) | low |
| 204 | D-99 | apps/web/src/lib/engine/training.ts | While the run tab is on an outside page the server polls with `do WAIT` every 3 s | The extension sends a `back` frame from tabs.onUpdated when the run tab returns to an allowed host | low |
| 205 | D-99 | apps/web/src/lib/engine/training.ts | Sign-in / payment outside pages are told apart by host name words; any other outside page is not saved as a gate step (no generic gate kind without a migration) | A generic OUTSIDE gate kind (enum + migration) so replay expects every outside page | medium |
| 206 | e2e B9 | packages/resolver/src/index.ts, apps/web/src/lib/engine/step-saver.ts | A link / button / tab with no readable label is saved and found again by position only ("link 3" = the 3rd link on the page signature) | A stable neighbour fingerprint (nearest static label, container role) next to the position | medium |
| 207 | e2e site choice | apps/web/src/app/(app)/chat/actions.ts | A training start that waits for its site (the "where should I do this?" card: order text so far, options, misses) lives in server memory per user + chat for PENDING_MS; a server restart drops it (the user gives the order again) | Keep it in the chat thread's state (a column or the card's data) | low |
| 208 | e2e B21 | apps/web/src/lib/engine/step-saver.ts | A TYPE that leaves the field empty while the page's controls changed counts as taken by the page (chip / tag input such as a mail "To" box) | The extension reports the chip it saw appear next to the field |
| 211 | D-118 | apps/web/src/lib/held-start.ts | A repeat click on "start training" is told from a new order by the same task text within 30 s (`sameStartAgain`), not by which card was clicked | The teach card sends its message id and the held start keeps it | low |
| 212 | D-118 | apps/web/src/lib/site-check.ts | The reason on a re-posted rule card is read from the earlier rule_confirm card in the chat (`ruleCardAgain`); the rules row keeps no summary | A `summary` column on rules, written by checkSite (migration) | low |
| 213 | D-120 | apps/extension/src/page/user-events.ts | TYPE puts the whole value in as one insertion (beforeinput + input, inputType insertText) inside one key press (keydown / keyup with the key of the last character), not one key press per character | Type character by character when a site needs per-key handling (input masks, per-key search) | low |
| 214 | D-121 | apps/web/src/lib/engine/step-saver.ts | Training: a click has "no effect" when the value-blind snapshot is the same before and after (`clickEffect`). A click whose effect the snapshot cannot show (a video starts, a canvas redraws) is counted as not working: not saved, then the user's step | The extension reports a page-side effect signal (DOM mutation count, request started) in `result.check` | med |
| 215 | loop 8.5 | packages/db/src/feedback.test.ts | The RLS proof for `run_feedback` reads the migrations (owned table, `orchesh_secure_tables()`, owner_only policy) and runs the store on a pg-proxy fake that applies the policy; it is not run on a real Postgres (no test database in the gate) | Run the test against a throwaway migrated database as `orchesh_app`: insert as user A, select as user B, expect no rows | medium |
| 240 | D-140 | fix-kit/design/avatars/mascot.py | The avatar sheet is `avatar-sheet.html` (the SVGs on light and dark), not `avatar-sheet.png`: no SVG rasteriser (cairosvg, rsvg-convert, inkscape) is installed | Render the sheet to PNG with cairosvg or rsvg-convert | low |
| 241 | loop 8.1 | apps/web/src/lib/chat-stream.ts | The chat stream reads the run view every 2 s on the server instead of being woken by a change | Wake the stream on runStatusChanged and on step writes (Postgres LISTEN/NOTIFY) | low |
| 242 | loop 8.7 | apps/extension/src/page/ghost-cursor.ts | The ghost cursor colours are copies of the extension `hallmark.css` tokens (`--color-accent`, `--color-paper`, dark and light) inside its shadow root, because a page cannot load the extension stylesheet; the act does not wait for the glide to end | List `hallmark.css` in `web_accessible_resources` and link it in the shadow root; await the transition before acting | low |
