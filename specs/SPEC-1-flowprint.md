# SPEC: port six Flowprint pieces into Orchesh

Frozen. Approved by the owner on 2026-11-29. The loop reads this file and never edits it.
A change to this file needs the owner.

Source (read-only): `~/Documents/flowprint/src`. Nothing in that folder changes.
Gate: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`.
Decisions file: `docs/log/DECISIONS_LOG.md` (next id D-114). Shortcut ledger: `docs/log/SHORTCUTS.md`.

Rules for every port:

- Port to TypeScript. Do not copy plain JavaScript.
- R2 + R3: no real value reaches the AI. Read text with `safeText`, never `innerText`.
- Each shortcut gets a `// shortcut: <what> — upgrade: <how>` comment and a `docs/log/SHORTCUTS.md` row.
- Never push. Never deploy. Never call a real portal.


### Milestone 1: items Orchesh already lists

```
+-----+-------------------------+----------------------------------+--------------------------------------+
| #   | Take from Flowprint     | Change in Orchesh                | Test                                 |
+-----+-------------------------+----------------------------------+--------------------------------------+
| 1.1 | Decoration filter       | `apps/extension/src/page/        | `settle.test.ts`: a record inside a  |
|     | `ANIM_SEL`,             | settle.ts`: move the "is this    | spinner does not count; a record     |
|     | observe.js:27, :468-479 | record structural" check to a    | outside does; characterData never    |
|     |                         | pure function. A record whose    | counts.                              |
|     |                         | target is inside `ANIM_SEL` does |                                      |
|     |                         | not reset the quiet timer.       |                                      |
+-----+-------------------------+----------------------------------+--------------------------------------+
| 1.2 | Volume breaker,         | Same file. Pure counter: more    | `settle.test.ts`: 501 records in one |
|     | observe.js:13-14,       | than 500 records in one second   | second trips; records are ignored    |
|     | :450-466                | trips; mutations are ignored for | until the cooldown ends.             |
|     |                         | 10 s, so a busy page stops       |                                      |
|     |                         | holding every step for 2.5 s.    |                                      |
|     |                         | Closes SHORTCUTS #209.           |                                      |
+-----+-------------------------+----------------------------------+--------------------------------------+
| 1.3 | Container-label rule,   | `packages/snapshot/src/dom.ts`:  | `dom.test.ts`: label found in a      |
|     | labels.js:9-10, :85-91  | add optional `closest` and       | `.form-group`; no label when the     |
|     |                         | `querySelector(All)` to          | container holds two fields; sibling  |
|     |                         | `DomLike`; new `containerLabel`  | label still wins; a nested field's   |
|     |                         | built on `safeText`.             | value never appears in the label.    |
|     |                         | Closes SHORTCUTS #210.           |                                      |
+-----+-------------------------+----------------------------------+--------------------------------------+
| 1.4 | History hook,           | New `apps/extension/src/page/    | `history-hook.test.ts`: the wrapper  |
|     | hooks.js:789-801        | history-hook.ts`, built as a     | calls the original, returns its      |
|     |                         | fourth esbuild entry             | result and posts one message. Manual |
|     |                         | (`build.mjs`), injected with     | check on the simulator: a pushState  |
|     |                         | `world: "MAIN"` beside           | page gives a NAVIGATE event at once. |
|     |                         | `content.js` at                  |                                      |
|     |                         | `background.ts:109`. It posts a  |                                      |
|     |                         | data-free message. The content   |                                      |
|     |                         | script then calls `armSettle()`  |                                      |
|     |                         | and the recorder checks the URL  |                                      |
|     |                         | (`recorder.ts:108` shortcut).    |                                      |
|     |                         | Closes E2E_FINDINGS N1.          |                                      |
+-----+-------------------------+----------------------------------+--------------------------------------+
```

Design notes for Milestone 1:

- 1.3 order: own label, then previous sibling, then container. Flowprint checks the container
  before the sibling. Orchesh keeps the sibling first so labels saved in old skills do not
  change. The container rule only gives a label to a field that had none.
- 1.3 guard: use the container label only when the container holds exactly one value field.
  Flowprint has no such guard; without it the second field of a group gets the first label.
- 1.3 side effect: a field that gains a label changes the page signature once. The resolver
  cache misses once and the label rules (tier T2) take over. Log this in D-114.
- 1.4 security: the page can fake the message. The message carries no data and only says
  "look again", so a fake one costs one extra snapshot. No new permission is needed
  (`scripting` is already in the manifest).

Milestone 1 ends with an owner review.

### Milestone 2: privacy hardening

```
+-----+-------------------------+----------------------------------+--------------------------------------+
| #   | Take from Flowprint     | Change in Orchesh                | Test                                 |
+-----+-------------------------+----------------------------------+--------------------------------------+
| 2.1 | `queryDeep`,            | `apps/extension/src/page/        | `mask.test.ts`: fake tree with a     |
|     | fields.js:45-66         | mask.ts`: `boxes()` finds fields | shadow root two levels deep; the     |
|     |                         | and value-like text inside open  | field and the text inside are found. |
|     |                         | shadow roots too (depth cap as   |                                      |
|     |                         | in Flowprint). Closes            |                                      |
|     |                         | SHORTCUTS #27.                   |                                      |
+-----+-------------------------+----------------------------------+--------------------------------------+
| 2.2 | India pack boundaries   | `packages/ai-proxy/src/scan.ts`: | `scan.test.ts`:                      |
|     | and IFSC rule,          | GSTIN and PAN use lookaround     | `AST_ABCDE1234F_Notice.pdf` now hits |
|     | packs/india.js:10-17    | boundaries, not `\b` (`_` is a   | `pan`; an IFSC hits `ifsc`; a UUID   |
|     |                         | word character, so `\b` misses   | and a 16-hex page signature still    |
|     |                         | an id inside a file name). Add   | pass (the MACHINE_IDS rule stays).   |
|     |                         | `ifsc`.                          |                                      |
+-----+-------------------------+----------------------------------+--------------------------------------+
```

Not taken from the India pack, logged as D-115:

```
+-----------+---------------------------+---------------------------------------------------+
| Pattern   | Flowprint rule            | Why not                                           |
+-----------+---------------------------+---------------------------------------------------+
| DIN       | any 8 digits              | A hit blocks the AI call. Dates (20261129) and    |
|           |                           | many ids are 8 digits. The snapshot guard already |
|           |                           | drops any run of 6 or more digits                 |
|           |                           | (`core.ts` VALUE_RE).                             |
+-----------+---------------------------+---------------------------------------------------+
| Passport  | one letter + 7 digits     | Same snapshot guard covers it. Low value, some    |
|           |                           | false blocks.                                     |
+-----------+---------------------------+---------------------------------------------------+
| Aadhaar,  | already in `scan.ts`      | The Orchesh rules are equal or stricter.          |
| phone     |                           |                                                   |
+-----------+---------------------------+---------------------------------------------------+
```

Milestone 2 ends with an owner review.

### Milestone 3: stable key for an element with no label (SHORTCUTS #188, high)

Flowprint `selectors.js` builds CSS and XPath selectors. Orchesh does not replay by selector.
It finds an element by role, label and near text (`packages/resolver/src/index.ts:49-95`).
So the selector builders are **not** ported. Only the "is this id stable?" filters are:
`AUTOGEN_PREFIX_RE`, `TRAILING_COUNTER_RE`, `UUID_RE`, `HASH_RE`, `looksAutoGenerated`,
`looksRandomAlnum` (selectors.js:14-54, about 45 lines).

```
+-----+-----------------------------------------------+----------------------------------------+
| #   | Change in Orchesh                             | Test                                   |
+-----+-----------------------------------------------+----------------------------------------+
| 3.1 | New `packages/snapshot/src/stable.ts`: the    | `stable.test.ts`: `mat-input-3`,       |
|     | filters, in TypeScript.                       | `:r1:`, a UUID and a hash are          |
|     |                                               | rejected; `submitBtn` and `pan-field`  |
|     |                                               | are kept.                              |
+-----+-----------------------------------------------+----------------------------------------+
| 3.2 | `core.ts` + `dom.ts`: a control with no label | `dom.test.ts` / `core.test.ts`: key is |
|     | gets `key` = first stable one of              | set only when there is no label; a     |
|     | `data-testid`, `id`, `name`. Dropped when     | value-like id gives no key; the page   |
|     | `looksLikeValue(key)` is true. `key` is not   | signature of a labelled page does not  |
|     | part of the page signature.                   | change.                                |
+-----+-----------------------------------------------+----------------------------------------+
| 3.3 | `apps/web/src/lib/engine/step-saver.ts`       | `step-saver.test.ts`: saved label is   |
|     | `labelsOf`: when the element has a `key`,     | `#submitBtn`, not `button 3`; without  |
|     | save `#<key>` before the positional label.    | a key it is still `button 3`.          |
+-----+-----------------------------------------------+----------------------------------------+
| 3.4 | `packages/resolver/src/index.ts`: a saved     | `resolver.test.ts`: `#submitBtn`       |
|     | label that starts with `#` matches the        | finds the button after two new buttons |
|     | element with that `key` and role. The         | are added before it; `button 3` would  |
|     | positional rule stays as the last rule.       | have picked the wrong one.             |
+-----+-----------------------------------------------+----------------------------------------+
```

Design notes for Milestone 3:

- `#<key>` is stored in the existing `target.label` string array
  (`packages/shared/src/schemas.ts:59`). No schema change, no migration, old skills still load.
- The `key` is page markup (an attribute name the site wrote), not a user value. It still
  passes the value guard before it is kept. The planning turn must confirm how `key` reaches
  the explorer's table and whether the AI should see it; if the spec here does not answer
  that, the loop stops and asks (skill rule).
- Log as D-116. Change SHORTCUTS #188 to "partly closed" (elements with no label and no
  stable attribute still get a positional label).

Milestone 3 ends with an owner review.

## Not ported (out of scope)

Zip export, the document builders (recipes, brief, site map, routes, API catalogue, HAR,
Playwright skeleton), the side panel, `store.js`, `nav.js`, `lists.js`, the fetch/XHR hooks,
and the CSS/XPath selector builders. They depend on Flowprint record shapes, or they capture
network data that Orchesh rule R2/R3 forbids.

## Verification

1. Each turn: the gate `pnpm typecheck && pnpm lint && pnpm test && pnpm build` is green
   before the commit. The new test is seen to fail first, then pass.
2. End of Milestone 1: `pnpm evals` (dry-run eval cases) gives the same result as before the
   branch. Then the real-browser run `pnpm --filter @orchesh/simulator run e2e`, compared
   with the 9 passing scenarios in `pre-cleanup-2026-12-06:archive/history/E2E_FINDINGS.md`. This run needs the local app and
   Postgres up; the owner starts them or approves the start.
3. End of Milestone 2: the leak-canary and injection eval cases in `evals/cases` still pass.
4. End of Milestone 3: train one soldier on the simulator, add a button before the target in
   the fixture, replay, and confirm the step still finds its element.
5. `grep -c "// shortcut:"` in code equals the row count in `docs/log/SHORTCUTS.md` (rule B4).
6. `git -C ~/Documents/flowprint status` shows no new change from this work.

