# Fix plan

The loop takes the first open item. One item per turn. Each milestone names its spec: `loop/SPEC.md` (Flowprint port) or `loop/SPEC-2-ui.md` (UI refresh). Owner chose no milestone reviews for this run (D-122): go straight on.

Ledger ids for this lane (main): decisions D-123 to D-139, shortcut rows 215 to 239. `- [~]` items belong to a parallel lane: skip them.

## Owner must choose

(Differences between the spec and the code. Empty when none.)

## Milestone 0: loop setup (review: not yet)

- [x] 0.1 Branch `loop/flowprint-port`, `loop/` folder, frozen spec, prompts, `pnpm test` script, first test. Test: `packages/snapshot/src/dom.test.ts` proves the two D-109 label fallbacks.

## Milestone 1: items Orchesh already lists (review: not yet)

- [x] 1.1 Decoration filter in `apps/extension/src/page/settle.ts` (Flowprint `ANIM_SEL`). Test: `apps/extension/src/page/settle.test.ts` proves a record inside a spinner does not count, a record outside does, characterData never counts.
- [x] 1.2 Volume breaker in `settle.ts`. Close SHORTCUTS #209. Test: `settle.test.ts` proves 501 records in one second trip the breaker and records are ignored until the cooldown ends.
- [x] 1.3 Container-label rule in `packages/snapshot/src/dom.ts`. Close SHORTCUTS #210. Log D-114. Test: `dom.test.ts` proves a label is found in a `.form-group`; none when the container holds two fields; the sibling label still wins; a nested field's value never appears.
- [x] 1.4 MAIN-world history hook: new `apps/extension/src/page/history-hook.ts`, fourth esbuild entry, injected beside `content.js`; content script arms settle and the recorder checks the URL. Close E2E_FINDINGS N1 and the `recorder.ts` shortcut. Test: `history-hook.test.ts` proves the wrapper calls the original, returns its result and posts one message.
- [x] 1.5 Milestone check: `pnpm evals` result equals the result on `fix-kit-v3`. Write the result in `loop/PROGRESS.md`. The real-browser e2e needs the owner (app and Postgres up).

## Milestone 4: stage 1, make it work (spec: SPEC-2-ui.md, brief §6 stage 1)

- [x] 4.1 One Run path: the subagent page's [Run] (`skills/[subagentId]/RunSoldierButton.tsx`) uses `startSoldierRun` (`chat/actions.ts`) and then `startInExtension`. A run the extension never picked up ends (failed, reason) when a new start arrives for the same session (`packages/db/src/runs.ts`). Test: a start with an open, never-started run of the same session succeeds and the old run is ended.
- [x] 4.2 One Save: card action `subagent_save` saves and signs in one click with the name on the card (reuse the body of `saveSoldier`, `skills/save/[draftSkillId]/actions.ts`), no redirect. Test: `subagent_save` on a draft gives an approved skill and no redirect.
- [x] 4.3 Home is the chat: `/` shows the order box and thread; `/chat` redirects to `/`; the old dashboard content of `/` goes. Test: route module of `/chat` redirects.
- [x] 4.4 Home loads only messages from the last order on (no delete). Test: the loader returns no message older than the newest order.

## Milestone 5: mascot assets, head b (spec: SPEC-2-ui.md §3.1)

- [x] 5.1 (lane B, merged) `fix-kit/design/avatars/mascot.py` from `docs/avatar-refactor/mascot-options/gen.py` (`head_tab`, badges, glyphs, palette): writes orchestrator, agent x6, helper x4, `index.json`, sheet. Move `avatar.py` and the old SVGs to `fix-kit/reference/old-avatars/`. Copy outputs to `apps/web/public/avatars/` and `apps/extension/static/avatars/`. Log the mascot pick (owner chose option b on 2026-11-30) as a decision row. Test: `index.json` lists 11 files and each exists in both app folders.

## Milestone 6: words, avatar code, light/dark (spec: SPEC-2-ui.md §2, §3.1, §3.3)

- [x] 6.1 `packages/shared/src/terms.ts` to the §2 words; nav key `skills` -> `subagents`; `saveSoldier` key -> `saveSubagent`; add `helper`. Test: `terms.test.ts` finds none of the banned words in any value.
- [x] 6.2 `packages/shared/src/enums.ts`: `avatarRole` = orchestrator, agent, subagent, helper; `officerPalette` -> `agentPalette`; regenerate the gen files. Migration (add-migration-rls skill) only if a column uses them. Test: typecheck + an enum test of the four roles.
- [x] 6.3 `Avatar` (`apps/web/src/components/Avatar.tsx`, `components/templates/Avatar.tsx`) with `{ role, palette, glyph, acronym, working }`, `SubagentCircle`, `StatusChip`; CSS in both `hallmark.css` files; blink only while working and never under reduced motion. Test: render to string gives the right alt text per role and no blink class when not working.
- [x] 6.4 (lane B, merged) Light/dark tokens: every colour a token with light and dark values; `data-theme` light/dark plus system; no-flash inline script in the root layout; same tokens in the extension's `hallmark.css`. Test: token test of §4.4 (every token has both values, AA pairs pass).
- [x] 6.5 (lane B, merged) Settings: Light / Dark / System choice (localStorage in try/catch). Test: the theme helper maps each choice to the right attribute and survives a throwing storage.

## Milestone 7: dispatch animation (spec: SPEC-2-ui.md §3.2)

- [x] 7.1 `DispatchDiagram` component (SVG + CSS, tokens only), from `Dispatch.dc.html`, plays once in about 1.5 s, reduced motion = final state, one status line. Test: props type has no value field; reduced-motion render shows the picked subagent at full strength.
- [x] 7.2 Wire it: the router's pick (agent, subagent or "new") is posted with each order on Home and drawn above the live line. Test: the pick event built in `chat/actions.ts` carries ids and names only.
- [x] 7.3 Same diagram in the extension side panel (port the component to the panel's plain TS/DOM, or share the SVG builder). Test: the builder returns the same node count for the same input in both places.

## Milestone 8: Ask VCFO ports (spec: SPEC-2-ui.md §3.4; source read-only)

- [x] 8.1 (lane B, merged) (a) NDJSON stream route `apps/web/src/app/api/chat/stream/route.ts` + client reader; drives the live line and the dispatch event. Test: reader joins a split line and skips a bad one; route refuses without a session.
- [x] 8.2 (b) Orchesh mascot motion: blink, idle look, thinking pulse (CSS). Test: all motion classes are inside a no-preference media query.
- [x] 8.3 (c) Composer keys on Home and in the side panel. Test: key handler unit test (Enter sends, Shift+Enter does not, "/" focuses only when no other field has focus, Esc blurs).
- [x] 8.4 (d) Home empty state: mascot + up to 4 suggestion cards. Test: suggestion picker returns at most 4, saved subagents first.
- [x] 8.5 (e) Thumbs up/down with reason codes on the `result` card; feedback table via add-migration-rls. Test: insert as one user is not readable as another (RLS); payload schema has no free text.
- [x] 8.6 (lane B, merged) (f) Upload progress chips in chat uploads. Test: progress reducer.
- [x] 8.7 (lane B, merged) (g) Ghost cursor overlay in the run tab (extension). Test: the message carries a rectangle only; no cursor for a gate control; none under reduced motion.
- [x] 8.8 (h) Restyle the kept cards (step track, chips, "saved subagent" / "learning" badge) with tokens. Test: each kept card renders in light and dark without a hard-coded colour (grep test on `templates.css`).

## Milestone 9: stage 2, take things out (spec: SPEC-2-ui.md §2 + brief §6 stage 2)

- [x] 9.1 Menu: Home, Agents, Settings (`SideNav.tsx`); remove "new session", the officers group and the "on mission" rail (`ActivityPanel.tsx`). Test: nav list has exactly those 3 hrefs.
- [x] 9.2 Saved subagents list under the order box (circle, name, agent, [Run], "History"). Test: loader returns only approved subagents of the user.
- [x] 9.2a Mascot fix (owner, 1 Dec: "avatars are messed up"): in `fix-kit/design/avatars/mascot.py` centre both eyes in the tab head and move the agent's round badge and the helper's square badge to the bottom-right corner, outside the eyes, at the size option b shows on `docs/avatar-refactor/design-canvas/Mascots.dc.html`; regenerate all 11 SVGs and the sheet, copy to `apps/web/public/avatars/` and `apps/extension/static/avatars/`. Test: a test parses each agent and helper SVG and proves the badge box does not overlap either eye box and the eyes sit within 10% of the head's centre line. Then screenshot `fix-kit/design/avatars/avatar-sheet.html` with Playwright (`node_modules/.pnpm/playwright@1.65.1/node_modules/playwright`), Read the PNG and confirm both eyes are visible on every avatar at 32, 48 and 96 px.
- [x] 9.3 Agents page per `vcfo-export/Agents.dc.html` — must match its layout: per card the A-code, name, one-line description, subagent count top right, activity line with a status dot, green "N running" and amber "N waiting on you" chips, "open →" link; helpers footer row; page header with the running / waiting chips. Screenshot the design file and compare by eye before ticking (cards, counts, activity line, chips, helpers footer), new Avatar. Test: page loader gives counts and chip numbers for a seeded user.
- [x] 9.4 No agent choice cards or actions in chat (§2); result card says "saved under <agent> agent". Test: router never emits the removed kinds.
- [x] 9.5 No `teach` card: an order with no saved subagent starts learning after the allowed-site check; "i will show you" and "upload a guide" leave the screen. Decision row. Test: placing such an order returns a rule_confirm or a run start, never a teach card.
- [x] 9.6 Cards down to 8 (`text`, `run_progress`, `your_turn`, `field_review`, `rule_confirm`, `missing_data`, `error`, `result`); result card of a learning run carries the name field and [Save]; old kinds render as plain text; AI prompt + schema cannot pick a removed kind. Test: an old message with `table` renders as text; schema rejects `chart`.
- [x] 9.7 One live line that updates in place (web + side panel), fed by 8.1. Test: progress reducer keeps one line per run.
- [x] 9.8 One Settings page: API key, Sites I allow, This browser, Theme, Sign out. Test: old settings sub-routes redirect into sections.
- [x] 9.9 History page per subagent: runs, files, usage, steps; `/runs`, `/files`, `/usage` reached only from there. Test: loader scoped to the subagent.
- [x] 9.10 Unreachable pages redirect to `/` (brief 2.10 list minus `/agents*`). Test: each listed route redirects.

## Milestone 10: sweep of names (spec: SPEC-2-ui.md §2, avatar PLAN §4)

- [x] 10.1 Web screens: rename UI-facing identifiers and files (`officers-page.ts` -> `agents-page.ts`, `save-soldier.ts` -> `save-subagent.ts`, deck/shell/skills/runs/welcome/usage/chat, `lib/cards/enrich.ts`, `engine/finish.ts`, `replay-cards.ts`, `templates/renderers/orchestrator.tsx`, `templates/samples.ts`). Routes `/skills/[subagentId]` stay (shortcut row). Test: gate.
- [x] 10.2 Extension side panel labels and avatars (protocol message types unchanged). Test: banned-word scan over the panel's strings.
- [x] 10.3 AI prompts: `packages/ai-proxy/src/prompts.ts`, `fix-kit/prompts/system/commander.md` -> `orchestrator.md`; user-facing text uses the new words, internal role names stay. Test: evals equal to baseline.

## Milestone 11: stage 3, clean inside (spec: SPEC-2-ui.md §2 + brief §6 stage 3)

- [x] 11.1 `pg_dump` of the local database (port 5433) to `~/Documents/orchesh/backups/<date>-pre-stage3.sql`; path in PROGRESS. No test; the file must exist and be non-empty.
  - Blocked (2026-12-01 turn): `pg_dump` ran inside the container (`docker exec orchesh-build-kit-postgres-1 pg_dump -U orchesh -d orchesh --no-owner --file=/tmp/pre-stage3.sql`, exit 0; no `pg_dump` on the host), but the loop's permissions refuse any write outside the repo (`mkdir ~/Documents/orchesh/backups` needs approval and nobody is present to give it). Owner: allow writes to `~/Documents/orchesh/backups/` for the loop, or run `mkdir -p ~/Documents/orchesh/backups && docker cp orchesh-build-kit-postgres-1:/tmp/pre-stage3.sql ~/Documents/orchesh/backups/2026-12-01-pre-stage3.sql` once. 11.2 onward must wait for this backup.
  - Second try (2026-12-01, later turn): still blocked; the loop cannot even list `~/Documents/orchesh/backups` (outside the allowed directory). Gate green. Nothing changed. Loop stops on 11.1 until the owner does the step above.
  - Done (2026-12-01, third turn): the owner copied the dump; `~/Documents/orchesh/backups/2026-12-01-pre-stage3.sql` exists, starts with the pg_dump header and holds 34 `COPY public.` blocks plus the "dump complete" footer.
  - Done by the orchestrating session (2026-12-01 12:10): `~/Documents/orchesh/backups/2026-12-01-pre-stage3.sql`, 1.09 MB, 35 tables. 11.2 may start.
- [x] 11.2 One hidden default session per user, made on first use; session pages and actions go; `session_values` and the vault stay. Test: two orders by a new user share one session.
- [x] 11.3 One thread per order. Test: a new order opens a new thread; Home shows only that thread.
  - Choice taken (no decision id left in this lane's range D-123 to D-139; owner may give one): a new `chats` row per new order, no schema change. `newOrderChat` points the hidden session's `chat_id` at it, so waits, card actions and the deck (which find runs through the session's chat) see the current order; a still-waiting run of an older order also shows there (one run at a time per user, D-139). Replies to an open question stay in the current thread. Other options: an `order_id` column on `messages`, or the 4.4 cut at the order mark. Undo: drop the `newOrderChat` call in `placeOrder`.
- [x] 11.4 Delete the pages from 9.10 and the code only they use; unsure files move to `~/Documents/_archive/orchesh-<date>/` and are listed in PROGRESS. Test: gate.
  - Choice taken (no decision id left in this lane's range): the files are moved with `git mv`, not deleted, to `fix-kit/reference/old-pages/app/` inside the repo, because the loop may not write outside the repo (see 11.1) or delete files it did not create; owner may move that folder to `~/Documents/_archive/orchesh-2026-12-01/`. The routes now 404 instead of redirecting; every link to them is gone or points at `/`. Undo: `git mv` the folders back and restore the links from git.

## Milestone 2: privacy hardening (spec: SPEC.md) (review: not yet)

- [x] 2.1 (lane C, merged) Shadow DOM in `apps/extension/src/page/mask.ts` (Flowprint `queryDeep`). Close SHORTCUTS #27. Test: `mask.test.ts` proves a field and a value-like text two shadow roots deep are found.
- [x] 2.2 (lane C, merged) `packages/ai-proxy/src/scan.ts`: lookaround boundaries for GSTIN and PAN, new `ifsc` rule. Log D-115 (DIN and passport not taken). Test: `scan.test.ts` proves `AST_ABCDE1234F_Notice.pdf` hits `pan`, an IFSC hits `ifsc`, a UUID and a 16-hex page signature pass.

## Milestone 3 (spec: SPEC.md): stable key for an element with no label (review: not yet)

- [x] 3.1 (lane C, merged) New `packages/snapshot/src/stable.ts`: the "is this id stable?" filters from Flowprint `selectors.js:14-54`. Test: `stable.test.ts` proves `mat-input-3`, `:r1:`, a UUID and a hash are rejected; `submitBtn` and `pan-field` are kept.
- [x] 3.2 (lane C, merged) `key` on an unlabeled control in `dom.ts` + `core.ts`. Test: `dom.test.ts` / `core.test.ts` prove the key is set only without a label, a value-like id gives no key, the page signature of a labelled page does not change.
- [x] 3.3 (lane C, merged) `apps/web/src/lib/engine/step-saver.ts` saves `#<key>` before the positional label. Test: `step-saver.test.ts` proves `#submitBtn` is saved, and `button 3` without a key.
- [x] 3.4 (lane C, merged) `packages/resolver/src/index.ts` matches a `#<key>` label. Log D-116. Mark SHORTCUTS #188 partly closed. Test: `resolver.test.ts` proves `#submitBtn` finds the button after two new buttons are added before it.

## Milestone 12: docs and final check (spec: SPEC-2-ui.md §4)

- [ ] 12.1 Docs: `fix-kit/DECISIONS.md` F-21 (replaces F-06/F-07), `fix-kit/plan/UI.md`, `fix-kit/design/DESIGN.md`, `CLAUDE.md` §4, `docs/09-ui.md`, `docs/15-glossary.md`, `apps/extension/CONTRACT.md`, `docs/STATUS.md`. Test: gate.
- [ ] 12.2 Final check: every SPEC-2 §4 item; `pnpm evals` vs baseline; write `FINAL_REPORT` section in `loop/PROGRESS.md` (done, stuck, decisions the owner may reverse, browser checks for the owner). Test: gate.
