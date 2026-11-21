# REG-01 seed skill (B8.3)

Seed skill "GST › Registration (REG-01)" for the portal simulator (`apps/simulator`, domain `localhost`).
`src/seed.ts` loads these three files, runs `writeSkillVersion` (zod + cross-file checks) for the
GST › Registration sub-agent, then `approveAndSign` as the demo user (dev seed only, R8). Autonomy is
`suggest`, so a run is watch mode (A-45): no acts, the human fills, code ticks steps when it sees `expect`.

| File | Content |
|---|---|
| `recipe.json` | 60 steps: login (LOGIN, CAPTCHA, OTP gates), Part A, Part A OTP, TRN login (LOGIN, CAPTCHA, OTP gates), the 7 Part B tabs, review, SUBMIT gate, DSC / EVC gates, acknowledgement |
| `fieldmap.json` | 13 binds (`client.<CanaryClient key>`): label, role, required, validator |
| `gates.json` | 11 gates, one per recipe gate step |

## Page signatures

`page` and `expect.next_page` hold the page signature that `@orchesh/snapshot` computes for the
undrifted simulator page: `fnv64(url_path + sorted unique "role:label" of every control)`. They were
worked out from the field lists in `apps/simulator/src/pages.ts`. If the simulator pages change,
recompute them (or teach the skill again by demo on the simulator).

Check: with the simulator up, `pnpm --filter @orchesh/simulator run sigs` prints the signature of every
page from the real snapshot code and fails if a `page`, `next_page`, target or fieldmap label here does
not match (`apps/simulator/src/sigs.ts`). Last run 2026-11-21: all 21 match.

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
| `ed0d739a7c7a6cca` | `/registration/partB/promoters` (1 promoter row) |
| `67dd13e604cb0854` | `/registration/partB/signatory` |
| `8ddfb74b4e321061` | `/registration/partB/place` |
| `aaabf53e721583c3` | `/registration/partB/bank` |
| `1cb47960d0200fec` | `/registration/partB/goods` |
| `1f63ae95535097aa` | `/registration/partB/verification` |
| `72b0d1b4fdcdc2c6` | `/registration/review` |
| `7340add7736a41cc` | `/registration/submit` |
| `44942e41c863c1ca` | `/registration/submit/dsc` |
| `7969d851a2c11f2b` | `/registration/submit/evc` |
| `60dd04cfe38efc5d` | `/registration/ack` |

## Shortcuts

JSON has no comments, so the recipe's shortcuts are listed here.

```
// shortcut: promoter rows — the recipe covers Promoter / Partner 1 only (the recipe schema has no loop); "Add New" rows 2..10 are left to the human, and 2+ rows change the promoters page signature (watch mode, slider -1) — upgrade: a repeat construct in recipe.schema.json, or per-row steps p2..pN with per-person binds
// shortcut: promoter and signatory personal fields (mobile, email, PAN, Aadhaar, address) bind to the business profile keys, as the simulator does — right for a proprietorship only — upgrade: per-person profile keys (client.promoter1.pan …) in CanaryClient and client_fields
// shortcut: fields with no CanaryClient key are not recipe steps; the human fills them (I am a, names, father's name, date of birth, gender, designation, DIN, citizen, composition, dates, reason, proof-type selects, possession, activity, account type, HSN / SAC, declaration, verification name and designation, constitution proof upload); above suggest, Save & Continue then fails its expect and hands the step to the human — upgrade: add profile keys for them and bind the steps
// shortcut: DSC vs EVC is in `branches`, but the outer loop does not evaluate `when`: it asks the signing gate whose page comes up and passes over the other branch's step (no run_steps row), so a signing gate done under the SUBMIT gate's "Your turn" is not logged as its own step — upgrade: the loop skips branch steps whose `when` is false
// shortcut: no Aadhaar authentication / GSK appointment step (docs/04 §6), because the simulator has none — upgrade: AADHAAR and GSK gate steps after submit when the simulator gets those pages
```

Near text: the recipe schema's `target` holds only role + label variants, so the section a field sits in
("in Promoter / Partner 1", "of principal place") is in the step `intent`. The T2 resolver still scores the
label variants against nearby text on the page.

Gates: on pages where a gate is the last thing before the page's button (login, captcha, OTP, TRN), the
gate step tells the human to press that button too, so code never clicks a submit button next to a
gate the human just did (R1).
