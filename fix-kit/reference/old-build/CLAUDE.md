# CLAUDE.md — Orchesh build kit (plan v2.1, autonomous build)

> **Build finished 2026-11-21. Continuing work: read `docs/HANDOFF.md` first.** The build-mode rules in §1 applied to the build; the owner now allows running and testing.

You are the builder. Build all of Orchesh v1 from this kit, alone, start to end.
Start with `BUILD.md`. It tells you the steps. This file holds the rules.

## 1. Build mode (read twice)

| # | Rule |
|---|---|
| B1 | **No questions, no approvals.** The owner is not present. Never stop to ask. |
| B2 | **Decide and log.** When a choice is open, pick the simplest option that keeps rules R1–R16, then add an entry to `DECISIONS_TAKEN.md` — only for major choices (see that file). |
| B3 | **No testing.** Do not write tests. Do not run tests, evals, the simulator or the app to check behaviour. The owner tests and refactors after the build. |
| B4 | **"Built" means:** code exists for the item, it is wired in, and `pnpm typecheck && pnpm build` pass. Nothing more. |
| B5 | **Ponytail style** (§2). Write only what the item needs. |
| B6 | **Track progress** in `PROGRESS.md`: tick each item when it is built. A new session reads it and continues. |
| B7 | **No real data, no real services.** No real PAN/Aadhaar/GSTIN anywhere. No deploy, no publish, no emails, no calls to government portals, no paid API calls. |
| B8 | **Stay inside this folder.** Do not change files outside the repo. Commit after each phase (`git commit`), never push. |

## 2. Ponytail style (lazy, not negligent)

Before you write code for an item, stop at the first step that holds:

| Step | Question |
|---|---|
| 1 | Does this need to exist for v1 (`PROGRESS.md`)? If not, skip it. |
| 2 | Is it already in this repo? Reuse it. |
| 3 | Does the standard library or the platform do it? Use that. |
| 4 | Does an installed dependency do it? Use that. |
| 5 | Can it be a few lines? Write those. |
| 6 | Else: write the minimum that works. |

| Never cut | Detail |
|---|---|
| Trust-boundary validation | zod on every API route, WebSocket message, AI output, extension message |
| Security and privacy rules | R1–R16, RLS, vault, value-blind snapshots |
| Data-loss handling | Transactions, idempotent steps, resume at last confirmed step |
| Accessibility | Labels, focus, keyboard, state = icon + word + colour |

| Convention | Detail |
|---|---|
| Shortcut marker | Every deliberate shortcut gets a code comment `// shortcut: <what> — upgrade: <how>` |
| Ledger | Add each shortcut to `SHORTCUTS.md` (one row) in the same change |
| No extras | No abstractions for later, no unused options, no v2 code, no dead files |
| Read first | Read the docs section and the code you touch before writing. Lazy about the solution, never about reading. |

## 3. Product rules R1–R16 (build these into the code)

| # | Rule |
|---|---|
| R1 | A human does every gate: login, captcha, OTP, Aadhaar, GSK, DSC, EVC, payment, final submit. At every autonomy level. |
| R2 | The AI never types, sees or stores a real value. It returns a `bind` name (`client.pan`); code swaps the value in at typing time. |
| R3 | The AI never sees field values. It sees roles, labels, states and static page text only (`docs/03`). |
| R4 | Code owns control flow. The AI makes one bounded choice per turn through typed tools. Max 3 AI turns per step. |
| R5 | Code checks every AI action (`expect`). The model never grades its own work. |
| R6 | Step order: T0 API (v2) → T1 resolver cache → T2 rule resolve → T3 AI resolve → H human. |
| R7 | A run executes one approved skill version in a bounded loop owned by code. One client per run. |
| R8 | Each skill version is content-hashed, approved by the user in the UI and signed. Resolver cache updates do not create a version. |
| R9 | Site legality: AI proposes a verdict with cited terms text; the user confirms once in the UI; saved as a rule. Unsure → `human`. |
| R10 | Real values stay in India (AWS ap-south-1 + user's PC). Only structure, labels and bind names reach the AI. |
| R11 | Government portals (`*.gov.in`, `*.nic.in`): automation is OFF by default (`ORCHESH_GOV_AUTOMATION=off`). With it off, only "Prepare + check" mode runs there. |
| R12 | Dependencies: well-known, permissive licence (MIT/Apache-2.0/BSD/ISC), not younger than 7 days, pinned versions. No AGPL/SSPL/ELv2/BSL. |
| R13 | Facts in the UI come from the database. AI output is schema-valid JSON only. |
| R14 | Every AI call writes one `ai_usage` row. No billing. |
| R15 | Build the simulator and eval runner as code. Do not run them. (After this build, prompt/loop changes need an eval run — the owner's job.) |
| R16 | Autonomy level is per skill. It drops one level on any repair or new page signature. |

The "approvals" in R8 and R9 are product features for the end user. They are not approvals for you.

## 4. Sources of truth

| Thing | File |
|---|---|
| What to build, in order | `PROGRESS.md` (items) + `docs/12-build-order.md` (detail) |
| Enums | `packages/shared/src/enums.ts` — generate pg enums + zod from it; never write enum literals elsewhere |
| Runtime prompts | `prompts/system/*.md` — load at runtime; do not rewrite them |
| Tool + message schemas | `prompts/schemas/*.json` — generate zod from them or mirror exactly |
| Design tokens | `docs/09-ui.md` §8 |
| Decisions already taken | `DECISIONS_TAKEN.md` |

If files disagree: this file > `enums.ts` > `DECISIONS_TAKEN.md` > `docs/` > `reference/`.
`reference/design/orchesh-home-dark.png` shows the approved look and layout of Home. Ignore the round
face mascot in that image: avatars are coloured tiles with an icon (A-07).

## 5. Docs map

| # | File | Content |
|---|---|---|
| 0 | `docs/00-decisions.md` | Why the plan is what it is |
| 1 | `docs/01-product.md` | Terms, scope v1/v2, autonomy slider, Prepare + check, flows |
| 2 | `docs/02-architecture.md` | Extension-first system, parts, repo layout |
| 3 | `docs/03-privacy-value-blind.md` | Snapshots, static text set, swap-in, evidence |
| 4 | `docs/04-execution-resolver.md` | Semantic recipes, resolver tiers, failure modes |
| 5 | `docs/05-teach-by-demo.md` | Recorder → recipe → checker → dry run → approve |
| 6 | `docs/06-loop-engineering.md` | Outer/inner loop, tools, caps, models, caching |
| 7 | `docs/07-prompts.md` | Prompt rules + variables to inject |
| 8 | `docs/08-evals-simulator.md` | Simulator + eval runner (build, do not run) |
| 9 | `docs/09-ui.md` | Screens, cards, UI rules, tokens |
| 10 | `docs/10-data-model.md` | Tables, RLS |
| 11 | `docs/11-security-legal.md` | Threat controls to build, extension checklist |
| 12 | `docs/12-build-order.md` | Build phases B0–B9 |
| 13 | `docs/13-cost-risks.md` | Cost model, risks (owner reading) |
| 14 | `docs/14-open-questions.md` | Open questions + the default you must use |
| 15 | `docs/15-glossary.md` | Terms |

## 6. Stack (fixed — do not re-decide)

| Part | Choice |
|---|---|
| Monorepo | pnpm workspaces, TypeScript strict, Node 22 |
| App + API | Next.js (App Router) + React, one service |
| DB | Postgres + Drizzle + RLS; run state machine in Postgres |
| Auth | better-auth, email + password + TOTP MFA, one role |
| Extension | Chrome/Edge MV3, TypeScript, side panel, WebSocket to app with per-run JWT |
| AI | `@anthropic-ai/sdk` through `packages/ai-proxy`; user's own key |
| Crypto / storage | `KeyProvider` (local AES-GCM for dev, AWS KMS for prod) · `BlobStore` (local folder for dev, S3 for prod) |
| UI | Tailwind + shadcn/ui components, dark default, tokens from `docs/09` §8, lucide icons |
| Infra as code | AWS CDK (TypeScript), ap-south-1 — write it, do not deploy |
| Local run | `docker compose` (Postgres) + `pnpm dev` + load unpacked extension |

## 7. End of build

When every box in `PROGRESS.md` is ticked: write `BUILD_REPORT.md` (what was built, how to run it,
what is not built, top 10 risks to test first), make sure `SHORTCUTS.md` and `DECISIONS_TAKEN.md`
are complete, commit, and stop.
