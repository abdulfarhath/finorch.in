# REG-01 seed skill (B8.3)

Seed skill "GST › Registration (REG-01)" for the portal simulator (`apps/simulator`, domain `localhost`).
`src/seed.ts` loads these three files, runs `writeSkillVersion` (zod + cross-file checks) for the
GST › Registration sub-agent, then `approveAndSign` as the demo user (dev seed only, R8). Autonomy is
`suggest`, so a run is watch mode (A-45): no acts, the human fills, code ticks steps when it sees `expect`.

| File | Content |
|---|---|
| `recipe.json` | 146 steps, 35 branches: login (LOGIN, CAPTCHA, OTP gates), Part A, Part A OTP, TRN login (LOGIN, CAPTCHA, OTP gates), the 7 Part B tabs with up to 3 promoter rows, review, SUBMIT gate (declaration + signing choice), DSC / EVC gates, AADHAAR gate, GSK gate, acknowledgement |
| `fieldmap.json` | 74 value names (`session.<name>`, v3 format, TRAINING_LOOP §3; steps carry `value` and `by`): label, role, required, validator |
| `gates.json` | 13 gates, one per recipe gate step |

A run goes through 87 (1 promoter), 105 (2) or 119 (3) of the steps. Code fills every field of
Part A and Part B, clicks every Save & Continue, Add New and Proceed; the human does the gates only:
login, captchas, OTPs, TRN, the declaration with Submit with DSC / EVC, signing, Aadhaar, GSK (R1, A-67).

## Branches (`when`)

A step listed in a branch runs only when its `when` holds for the run's session values. Grammar (checked by `zRecipe`,
evaluated by `activeSteps` / `evalWhen` in `packages/shared/src/skill-files.ts`): conditions joined by ` && `,
each `<bind> in [<JSON strings>]` or `<bind> not in [<JSON strings>]`. A condition on a missing value is false
(fail closed: the human sees the field). Used for:

| What | `when` on |
|---|---|
| Promoter rows 2 and 3, Add New, the right Save & Continue | `session.promoter_count` |
| DIN (directors) | `session.constitution` |
| Radio buttons (composition, gender) and the activity check box: one CLICK step per option | the profile value (`session.promoter2_gender in ["Female"]`) |
| DSC or EVC | `session.constitution` |

## Promoter rows

The promoter tab is the portal's shape: one entry form, saved rows listed above it with Edit / Delete.
Row 1 is filled on the no-saved-rows page; **Add New** saves it and opens row 2 on the saved-rows page
(a second signature; `expect.visible_label` "Promoter / Partner 2" proves the form moved on). Rows 2 and 3 use
the same labels with `session.promoter<n>_*` binds. Up to `PROMOTER_SLOTS` = 3 rows.

## Page signatures

`page` and `expect.next_page` hold the page signature that `@orchesh/snapshot` computes for the
undrifted simulator page: `fnv64(url_path + sorted unique "role:label" of every control)`.

Check: with the simulator up, `pnpm --filter @orchesh/simulator run sigs` walks every page state with the real
snapshot code and fails if a `page`, `next_page`, target, `visible_label`, gate page, fieldmap label or bind here
does not match (`apps/simulator/src/sigs.ts`). Then `pnpm --filter @orchesh/simulator run autofill` runs the
recipe for all 20 canary clients with the real resolver (T2 rules, no AI) and a human at gates only
(`apps/simulator/src/autofill.ts`). Both take `SIM_PORT`. Last run 2026-11-21: 25 page states match; 20 of 20
clients reach the acknowledgement, every code act an exact label match.

| Signature | Path |
|---|---|
| `12e632535359a6c9` | `/login` |
| `eba1e1fe89c99fc7` | `/login/otp` |
| `c7e3da3a4c82a7fe` | `/dashboard` |
| `b849b857e027e47c` | `/registration/partA` |
| `9d00d0d832691bbe` | `/registration/partA/otp` |
| `d0e84b321338be5d` | `/registration/partA/trn` |
| `3239f6f24686e066` | `/registration/trn` |
| `4b9d49268c19816c` | `/registration/trn/otp` |
| `3a39b6cb9f78e3b5` | `/registration/applications` |
| `11371cdade3763f8` | `/registration/partB/business` |
| `ed0d739a7c7a6cca` | `/registration/partB/promoters` (no saved row) |
| `61e4ca273e9ae137` | `/registration/partB/promoters` (1 or more saved rows) |
| `67dd13e604cb0854` | `/registration/partB/signatory` |
| `8ddfb74b4e321061` | `/registration/partB/place` |
| `aaabf53e721583c3` | `/registration/partB/bank` |
| `1cb47960d0200fec` | `/registration/partB/goods` |
| `d78754478f42ed63` | `/registration/partB/verification` |
| `fe0f95f4a8fb9b12` | `/registration/review` |
| `0bda054b2b23742d` | `/registration/submit` |
| `44942e41c863c1ca` | `/registration/submit/dsc` |
| `7969d851a2c11f2b` | `/registration/submit/evc` |
| `3074f3890fbeab70` | `/registration/aadhaar` (synthetic) |
| `a8b84a7af0f06ada` | `/registration/gsk` (synthetic) |
| `60dd04cfe38efc5d` | `/registration/ack` |

## New version for an existing user

`pnpm --filter @orchesh/db run reseed-skill -- <user email>` writes these files as a new draft version of the
user's GST › Registration skill (`writeSkillVersion`; nothing is written when that content hash exists) and adds
the missing synthetic profile fields to the user's "... canary client <n>" clients. `--sign-dev` also approves and
signs it on the user's behalf, for `e2e-…@example.invalid` test users only (local dev only, logged, A-82). The demo
user and real users approve the draft in the UI (R8).

## Shortcuts

JSON has no comments, so the recipe's shortcuts are listed here.

```
// shortcut: 3 promoter rows (PROMOTER_SLOTS); rows 4..10 are added by the human — upgrade: more slots, or a repeat construct in recipe.schema.json
// shortcut: radio buttons and the activity check box are one `when`-branched CLICK step per option, because the executor's SELECT takes a native <select> only — upgrade: SELECT by bind on a radio group / check box list in the executor
// shortcut: one business activity per profile (`session.place_activity`); more boxes are ticked by the human — upgrade: a list value and an `includes` condition
// shortcut: every person's photograph uploads `file.photo` — upgrade: per-person document keys (file.promoter2_photo …)
// shortcut: goods only (`session.goods_hsn`); SAC codes for services are left to the human — upgrade: `session.goods_sac` with a `when`
// shortcut: optional fields are not bound (middle name, citizen, also signatory, primary signatory, premises, floor, landmark, office phone, constitution proof)
// shortcut: the simulator always asks Aadhaar authentication and then a GSK appointment (the portal asks GSK only when biometric verification is needed) — upgrade: a profile flag and a `when` on gsk.book
```

Near text: the recipe schema's `target` holds only role + label variants, so the section a field sits in
("in Promoter / Partner 1", "of principal place") is in the step `intent`.

Gates: on pages where a gate is the last thing before the page's button (login, captcha, OTP, TRN, submit), the
gate step tells the human to press that button too, so code never clicks a submit button next to a
gate the human just did (R1).
