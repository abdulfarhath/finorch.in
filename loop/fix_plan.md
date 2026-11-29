# Fix plan

The loop takes the first open item. One item per turn. Spec: `loop/SPEC.md`.

## Owner must choose

(Differences between the spec and the code. Empty when none.)

## Milestone 0: loop setup (review: not yet)

- [x] 0.1 Branch `loop/flowprint-port`, `loop/` folder, frozen spec, prompts, `pnpm test` script, first test. Test: `packages/snapshot/src/dom.test.ts` proves the two D-109 label fallbacks.

## Milestone 1: items Orchesh already lists (review: not yet)

- [x] 1.1 Decoration filter in `apps/extension/src/page/settle.ts` (Flowprint `ANIM_SEL`). Test: `apps/extension/src/page/settle.test.ts` proves a record inside a spinner does not count, a record outside does, characterData never counts.
- [x] 1.2 Volume breaker in `settle.ts`. Close SHORTCUTS #209. Test: `settle.test.ts` proves 501 records in one second trip the breaker and records are ignored until the cooldown ends.
- [ ] 1.3 Container-label rule in `packages/snapshot/src/dom.ts`. Close SHORTCUTS #210. Log D-114. Test: `dom.test.ts` proves a label is found in a `.form-group`; none when the container holds two fields; the sibling label still wins; a nested field's value never appears.
- [ ] 1.4 MAIN-world history hook: new `apps/extension/src/page/history-hook.ts`, fourth esbuild entry, injected beside `content.js`; content script arms settle and the recorder checks the URL. Close E2E_FINDINGS N1 and the `recorder.ts` shortcut. Test: `history-hook.test.ts` proves the wrapper calls the original, returns its result and posts one message.
- [ ] 1.5 Milestone check: `pnpm evals` result equals the result on `fix-kit-v3`. Write the result in `loop/PROGRESS.md`. The real-browser e2e needs the owner (app and Postgres up).

## Milestone 2: privacy hardening (review: not yet)

- [ ] 2.1 Shadow DOM in `apps/extension/src/page/mask.ts` (Flowprint `queryDeep`). Close SHORTCUTS #27. Test: `mask.test.ts` proves a field and a value-like text two shadow roots deep are found.
- [ ] 2.2 `packages/ai-proxy/src/scan.ts`: lookaround boundaries for GSTIN and PAN, new `ifsc` rule. Log D-115 (DIN and passport not taken). Test: `scan.test.ts` proves `AST_ABCDE1234F_Notice.pdf` hits `pan`, an IFSC hits `ifsc`, a UUID and a 16-hex page signature pass.

## Milestone 3: stable key for an element with no label (review: not yet)

- [ ] 3.1 New `packages/snapshot/src/stable.ts`: the "is this id stable?" filters from Flowprint `selectors.js:14-54`. Test: `stable.test.ts` proves `mat-input-3`, `:r1:`, a UUID and a hash are rejected; `submitBtn` and `pan-field` are kept.
- [ ] 3.2 `key` on an unlabeled control in `dom.ts` + `core.ts`. Test: `dom.test.ts` / `core.test.ts` prove the key is set only without a label, a value-like id gives no key, the page signature of a labelled page does not change.
- [ ] 3.3 `apps/web/src/lib/engine/step-saver.ts` saves `#<key>` before the positional label. Test: `step-saver.test.ts` proves `#submitBtn` is saved, and `button 3` without a key.
- [ ] 3.4 `packages/resolver/src/index.ts` matches a `#<key>` label. Log D-116. Mark SHORTCUTS #188 partly closed. Test: `resolver.test.ts` proves `#submitBtn` finds the button after two new buttons are added before it.
