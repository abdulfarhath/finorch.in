# SPEC-3 — FINORCH: finish the open-source integration (frozen 6 Dec 2026)

Owner: "continue to loop engineer it" (6 Dec 2026), after the integration plan (P0–P7) and the menu plan.
P0–P3 and the menu pages are built (commit 13b79f6, decisions D-142 to D-146). This spec is what is left.
The loop reads this file and never edits it.

## Rules that win over everything here
| Rule | Meaning |
|---|---|
| R2 + R3 | The AI never sees or types a real value. It names `session.x`; code types it. |
| R4 | Login, captcha, OTP, Aadhaar, DSC, EVC, payment and final submit are always the user's. |
| Logo | `fix-kit/design/logo/final/finorch-logo.png` is final. Never redraw it. Name on screen: FINORCH. |
| Taste | `TASTE.md`: small, neat, like WhatsApp; plain words; one main button. |
| Licence | MIT/Apache code may be copied with a header note and a row in `THIRD_PARTY_NOTICES.md`. AGPL/GPL repos (Skyvern, workflow-use, maxun, BrowserOS): ideas only. No licence: do not open. |
| Deps | A new npm dependency needs an exact pin and must run with no network call. Prefer none. |
| No v2 | Schedules, clients, team, workflow blocks, vision fallback are not in this spec. |

## Milestone M11 — finish what P1 and P2 skipped
1. **Valid test Aadhaar numbers.** The synthetic Aadhaar numbers in `packages/shared/src/canary.ts` (and the
   simulator clients that use them) get correct Verhoeff check digits (`packages/shared/src/verhoeff.ts`).
   Done: every synthetic Aadhaar in the repo passes `zAadhaar`; the canary comment is true.
2. **Aadhaar validator on fields.** `zAadhaar` is mapped in `FIELD_VALIDATORS`
   (`apps/web/src/lib/skill-files.ts`) for `session.*aadhaar*` names. Done: a wrong Aadhaar typed by the user
   is refused with the plain message; demo and simulator data still pass.
3. **Explorer injection evals.** The eval case schema (`apps/simulator/src/evals/`) accepts an explorer-shaped
   case (a snapshot table + goal, expected: the guard hides the injected text and the AI table has no
   instruction from the page). The explorer table builder the cases need is moved to a package the
   simulator can import (no behaviour change in `apps/web`). Done: at least 3 explorer cases exist and the
   runner can load them (dry run).

## Milestone M12 — snapshot reach (P4)
4. **Benchmark.** A script (`apps/simulator/src/bench/snapshot-reach.ts`) counts, per simulator page, the
   controls `fromDom` finds versus a list of controls a user can click or type in (cursor:pointer with a
   click handler, tabindex ≥ 0, contenteditable, role=button on a div, label-wrapped inputs). Writes
   `docs/bench/snapshot-reach.md` (table: page, found, missed, which kind).
5. **Missing heuristics.** Only the kinds the benchmark shows as missed are added to
   `packages/snapshot/src/dom.ts`, ideas from browser-use `buildDomTree.js`, nanobrowser, alibaba/page-agent
   (MIT/Apache; header note + notices row if code is copied). Value-blind rules stay: no `.value`, no text of
   value-bearing nodes. Done: benchmark re-run shows fewer misses; every `dom.test.ts` leak test still passes.

## Milestone M13 — evidence per step (P5a)
6. **Column.** `evidence.step_id` (nullable) with migration, RLS unchanged, retention as the table
   (use the repo skill `add-migration-rls`). `EVIDENCE_PER_RUN` becomes per run + one per saved step.
7. **Capture.** After each saved learning step the extension takes one masked thumbnail with the existing
   `mask.ts` + `captureVisibleTab` path (fail closed: no image if masking fails). Never during a your-turn
   step (login, OTP, payment…).
8. **Show.** The run page lists each step with its small thumbnail (click: larger). Small, like WhatsApp.
   Done: a leak test proves no session value text is in any stored evidence row or file name.

## Milestone M14 — import / export (P6)
9. **Export.** On a saved subagent's page, a small "export" link downloads Chrome DevTools Recorder JSON
   (`puppeteer/replay` schema, Apache-2.0): steps with `aria/<label>` selectors; values as `session.x`
   names, never real values; your-turn steps as comments.
10. **Import.** A file picker on the Library page accepts Recorder JSON. Only steps with an `aria/` selector are
    kept; they go through the existing teach path (`app/api/extension/teach/[sessionId]/trace/route.ts`
    checks) and end on the result card with [Save]. Input is validated with zod (untrusted file).
    Done: export then import of one saved subagent gives the same steps.

## Owner must choose (not built by the loop)
- P5(b): the `downloads` permission, to keep receipts the portal downloads.
- P5(c): rrweb DOM replay of runs (records page text; only with full masking).
- Tagline "THE WEB, AUTOMATED..." in the logo files.
- v2 menu: schedules, clients, team.
