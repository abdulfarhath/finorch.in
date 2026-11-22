# 06 — Loop engineering (runtime)

## 1. Two loops

```
 OUTER LOOP (run state machine, CODE)                 owner: packages/resolver + apps/web
 for step in recipe:
   if step.gate or gate detected:  HUMAN -> verify page signature -> next
   resolve: cache -> rules -> AI
   act (extension) -> expect (code)
     ok   -> log step (method, tier, ms, tokens) -> autonomy pause? -> next
     fail -> INNER LOOP

 INNER LOOP (AI resolve, max 3 turns)                 owner: packages/ai-proxy
   turn: value-blind table + step intent + last failure
         -> act(op, target_id, bind?) | blocked(reason) | done()
         -> code validates -> extension executes -> expect
   3 fails or BLOCKED -> HUMAN step -> recorder captures fix -> cache + eval case
```

## 2. Rules

| # | Rule |
|---|---|
| L1 | Code decides the next step. The model never chooses which step runs next. |
| L2 | Caps: 3 AI turns per step; per-run token cap (skill setting, default 30k); per-month cap (user setting). |
| L3 | Every action → `expect` check in code (R5). |
| L4 | Tools are few and typed: `act`, `blocked`, `done` (`prompts/schemas/act.schema.json`). |
| L5 | `bind` is a field name from the skill fieldmap. Unknown bind → reject. Model never outputs values. |
| L6 | `target_id` must exist in the current table; stale table (page changed) → reject, re-snapshot. |
| L7 | No free JS, selectors, URLs or coordinates from the model. Navigation only to skill domains (code enforces). |
| L8 | Each human fix becomes a cache entry and an eval case at once (`docs/08` E2). |
| L9 | Tool-call output only. Any text outside the tool call is ignored and logged. |
| L10 | Retries are code decisions (backoff on 429/5xx; max 2). Model errors never auto-retry with a larger model. |

## 3. Tool schema

```ts
type Op = "CLICK"|"TYPE"|"SELECT"|"UPLOAD"|"SCROLL"|"WAIT"|"DONE"|"BLOCKED";
interface Act {
  op: Op;
  target_id?: number;   // must exist in current snapshot table
  bind?: string;        // TYPE/SELECT: e.g. "client.pan" (from fieldmap)
  file?: string;        // UPLOAD: e.g. "docs.pan_card"
  reason: string;       // <= 120 chars, logged, shown in step detail
}
```

## 4. Models

| Job | Model class | Frequency | Prompt file |
|---|---|---|---|
| Resolve one element | Small (Haiku-class) | Often | `prompts/system/resolver.md` |
| Recipe from demo | Large (Opus-class), extended thinking on | Rare | `prompts/system/recipe-writer.md` |
| Legality proposal for a new site | Large, cites terms text | Rare | `prompts/system/legality.md` |
| Orchestrator (route, cards) | Small | Often | `prompts/system/orchestrator.md` |
| Skill change summary | Small | Per change | `prompts/system/change-summary.md` |

| Setting | Value |
|---|---|
| Model IDs | From env `MODEL_SMALL` / `MODEL_LARGE` (A-08), stored per purpose in `ai_models`. Owner upgrades only after an eval run. |
| Temperature | 0 (or model default if 0 not allowed) for resolve; default for writer |
| Output | Tool use / JSON schema only |
| Max tokens | Resolve 300; orchestrator 800; writer 8k; legality 2k |

## 5. Prompt caching (order matters)

```
 [system prompt (stable)] [skill context (stable per run)] [page signature few-shots]
   ↑ cache breakpoint            ↑ cache breakpoint
 [current snapshot table] [step intent + last failure]   <- changes every turn
```

| Rule | Detail |
|---|---|
| Stable first | System → skill → few-shots → volatile parts |
| Few-shots | Up to 3 past successful resolutions for the same page signature (structure only) |
| Measure | `ai_usage.cache_read` / `cache_write`; target cache hit ≥ 70 % on replays. CHECK pricing and TTL at build time. |

## 6. Autonomy and the loop

| Level | Outer loop behaviour |
|---|---|
| suggest | No act. Side panel lists each field + [Copy]; user types; snapshot ticks steps |
| fill_pause_page | Act all steps on a page; pause before "Save & Continue" |
| fill_all_review | Act all non-gate steps; stop at `field_review` before SUBMIT |

## 7. Observability per step

| Field | Source |
|---|---|
| step_id, tier, method, ms | Outer loop |
| ai turns, tokens (in/out/cache), model | AI proxy → `ai_usage` |
| expect result, failure class | Code |
| human time on gates | Side panel timestamps |
