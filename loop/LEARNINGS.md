# Learnings

Gotchas found while building. Read at the start of every turn so a fresh context does not repeat a mistake.
One line each: date, what happened, what to do instead.


- 2026-12-06: the snapshot commit was never linted; run the whole gate (not only typecheck) before calling a lane done.
- 2026-12-06: since D-146 a PAN sample needs a valid 4th letter (P C H F A T B L J G), e.g. ABCPE1234F; "ABCDE1234F" is no longer a PAN.
- 2026-12-06: never put invisible Unicode characters literally in source; write them as \uXXXX (eslint no-irregular-whitespace).
- 2026-12-06: canary Aadhaar values changed in M11.1; a dev DB seeded before that still holds the old (bad-checksum) values until it is re-seeded.
- 2026-12-06: `pnpm install --offline` (not frozen) rewrote ~1500 lockfile lines; to add a workspace dep, hand-add the importer's 3 lines in pnpm-lock.yaml, then `pnpm install --offline --frozen-lockfile` to relink.
- 2026-12-06: jsdom getComputedStyle inherits `cursor` (a child of a cursor:pointer element reads pointer too); compare with the parent to find the element that sets it.
- 2026-12-06: Tailwind preflight sets `margin: 0` on `<dialog>`, so a modal sticks to the top left; give the dialog `margin: auto`. Headless screenshots of file:// CSS need page.goto(file://...), not setContent.
- 2026-12-06: the running dev server (Turbopack) did not pick up a NEW route folder (404 HTML) though the build lists it; check new routes in the build output, do not restart a server you did not start.
