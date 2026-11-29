# Fix plan: lane C

Parallel lane of the UI refresh loop. Worktree `~/Documents/orchesh/orchesh-lane-c`, branch
`loop/lane-c`. The orchestrator merges this branch into `loop/ui-refresh`; never merge or rebase yourself.
The loop takes the first open item. One item per turn. No milestone stops (D-122).

Ledger ids for this lane: decisions D-115, D-116 (reserved for these items), then D-150 to D-159, shortcut rows 250 to 259. Never use another id.
Stay inside the files your item needs. Do not edit `packages/shared/src/terms.ts`, `enums.ts`,
`apps/web/src/app/(app)/chat/actions.ts` or `SideNav.tsx` (the main lane owns them).
Record each turn in `loop/PROGRESS.md` as usual.

## Lane C: Flowprint milestones 2 and 3 (spec: SPEC.md)

- [x] 2.1 Shadow DOM in `apps/extension/src/page/mask.ts` (Flowprint `queryDeep`). Close SHORTCUTS #27. Test: `mask.test.ts` proves a field and a value-like text two shadow roots deep are found.
- [x] 2.2 `packages/ai-proxy/src/scan.ts`: lookaround boundaries for GSTIN and PAN, new `ifsc` rule. Log D-115 (DIN and passport not taken). Test: `scan.test.ts` proves `AST_ABCDE1234F_Notice.pdf` hits `pan`, an IFSC hits `ifsc`, a UUID and a 16-hex page signature pass.
- [x] 3.1 New `packages/snapshot/src/stable.ts`: the "is this id stable?" filters from Flowprint `selectors.js:14-54`. Test: `stable.test.ts` proves `mat-input-3`, `:r1:`, a UUID and a hash are rejected; `submitBtn` and `pan-field` are kept.
- [ ] 3.2 `key` on an unlabeled control in `dom.ts` + `core.ts`. Test: `dom.test.ts` / `core.test.ts` prove the key is set only without a label, a value-like id gives no key, the page signature of a labelled page does not change.
- [ ] 3.3 `apps/web/src/lib/engine/step-saver.ts` saves `#<key>` before the positional label. Test: `step-saver.test.ts` proves `#submitBtn` is saved, and `button 3` without a key.
- [ ] 3.4 `packages/resolver/src/index.ts` matches a `#<key>` label. Log D-116. Mark SHORTCUTS #188 partly closed. Test: `resolver.test.ts` proves `#submitBtn` finds the button after two new buttons are added before it.
