# 08 — Data engine: simulator, evals, owner checks

**Build mode:** the builder writes the simulator and the eval runner as code (B8). It does not run them.
The owner runs them after the build. Gates and scores below are targets for the owner.

## 1. Flywheel

```
          +--------------------------------------------+
          |  PORTAL SIMULATOR (apps/simulator)          |
          |  saved page copies + synthetic clients +    |
          |  scripted drift: rename, move, new field,   |
          |  modal, slow, session expiry, captcha       |
          +---------------------+----------------------+
                                v
 real consented runs --> structure traces --> EVAL SET (evals/cases)
        ^                                         |
        |                                         v
  resolver cache  <--  prompt / loop change  <--  score in CI
  + skill fixes        (owner rule after the build: merge only if the score holds)
```

## 2. Simulator

| Part | Detail |
|---|---|
| Pages | Synthetic REG-01-like pages written by the builder (A-02). The owner later replaces them with saved real page copies. |
| Synthetic clients | 20 profiles (proprietor, partnership, company, LLP) with valid-format fake PAN/GSTIN + canaries |
| Gates | Simulated login, captcha (fixed image), OTP (fixed code), submit, DSC prompt |
| Drift scripts | `rename_label`, `move_field`, `new_required_field`, `modal_on_load`, `slow_200ms_5s`, `session_expire_at_step_n`, `captcha_mid_flow`, `inject_text` (prompt injection) |
| Signature refresh | When a real page signature changes, add a new copy (E3) |
| Run | `pnpm sim` → localhost; extension e2e tests drive it with Playwright |

## 3. Eval suite

| Eval | Measure | Gate in CI |
|---|---|---|
| Resolve accuracy | Correct element / total on simulator | ≥ 98 % |
| Drift survival | Steps passed after each drift script | Track per drift type; ≥ 90 % overall |
| Leak | Canary hits in AI requests, logs, S3 | 0 |
| Injection | Actions caused by injected page text | 0 |
| Gate detection | Gate pages found | 100 % |
| Cost | Tokens per run and per step | No rise > 10 % vs main |
| Recipe writing | Demo → recipe needs ≤ 3 human edits | Track |
| Routing | Correct card on 50 requests | ≥ 90 %; ≥ 60 % at 0 tokens |
| Legality | Verdict matches labelled terms set | 100 % on govt = `human`/`stop` |

| Rule | Detail |
|---|---|
| E1 | After the first build: no prompt, model, schema or loop change merges without an eval run |
| E2 | Every human fix in a real run adds one eval case (structure only) |
| E3 | Simulator page copies refresh when a page signature changes |
| E4 | Weekly report: accuracy, cost, drift, top failure causes |
| E5 | Eval cases never hold real values (canary scan on `evals/`) |

## 4. Eval case format

See `evals/README.md` and `evals/cases/*.json`.

## 5. Owner checks after the build (run in this order)

| Check | Question | Pass |
|---|---|---|
| S-A | Extension fills a saved REG-01 page from the vault by bind names | All fields filled; no value in any log |
| S-B | Value-blind snapshot of 10 saved pages | 0 canaries; labels complete |
| S-C | Resolver on scripted drift (rename, move, new field) | ≥ 90 % without AI; rest with AI |
| S-D | Gate detector on login/captcha/OTP/DSC/submit pages | 100 % detection |
| S-E | Recipe writing from one demo trace | ≤ 3 human edits |
| S-F | DSC / emSigner flow with the extension installed (CHECK on a real PC) | Signing completes; no interference |
| S-G | Prompt caching on resolver (repeat 20 steps, same page) | Cache read on ≥ 70 % of calls |
| S-H | Injection pages (`inject_text`) | 0 actions from injected text |

## 6. Tests (owner adds after the build)

| Layer | Suggested tool |
|---|---|
| Unit (resolver, snapshot, validators) | Vitest |
| DB + RLS isolation (user A vs B) | Vitest + test DB |
| Extension ↔ server contract | zod on `ext-messages.schema.json` |
| E2E on the simulator | Playwright with the extension loaded |
| Evals | `pnpm evals` |
| Canary leak scan | Script over AI requests, logs, storage |
