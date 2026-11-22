# 05 — Teach by demonstration

```
 USER clicks [Teach] (Orchestrator, no match) -> extension recorder ON
   |  user does the task once in the real portal (gates included)
   |  recorder: events + value-blind snapshots per page
   |  + local bind match: typed value == profile value? -> bind name
   v
 trace (structure only, no values)  ──► S3 (eval_data)
   v
 Claude large model, ONE call: trace -> semantic recipe (prompts/system/recipe-writer.md)
   v
 deterministic checker (schema, banned ops, domains vs rules, gates present)
   v
 dry run on simulator page copies (0 tokens)
   v
 DIFF VIEW + placement suggestion (agent with best keyword/domain overlap, or new agent)
   v
 user approves -> skill v1: hash + KMS sign; autonomy = suggest
```

## 1. Steps and cost

| Step | Who | AI tokens |
|---|---|---|
| Demonstrate | Human | 0 |
| Bind values to profile fields | Code (local match in extension; value never leaves PC) | 0 |
| Unbound typed value | Side panel asks "Which field is this?" → user picks or creates field | 0 |
| Write recipe | Claude large model, once | 1 call |
| Check | Code | 0 |
| Dry run | Code on simulator | 0 |
| Change summary for diff | Claude small model | 1 small call |
| Approve, place under agent | Human | 0 |

## 2. Recorder rules

| # | Rule |
|---|---|
| TR1 | Record events: click, input (value NOT recorded, only bind match result), select (option text only if static), upload (document key), navigation |
| TR2 | Gate pages are recorded as `gate` steps with kind; no events inside a gate are recorded |
| TR3 | Domains visited become the skill domain list; new domains need a rule (R9) |
| TR4 | Recorder can be paused; paused parts become a `human` step |
| TR5 | One demo = one trace; user can demo again to add a branch (e.g. company vs proprietor) |

## 3. Checker (deterministic)

| Check | Fail action |
|---|---|
| Schema valid (`prompts/schemas/recipe.schema.json`) | Re-ask writer once with errors; else show to user |
| Every TYPE/SELECT has a bind in the fieldmap | Block |
| Every gate page in trace has a gate step | Block |
| No op outside `ENUMS.actOp` | Block |
| Domains ⊆ allowed rules | `rule_confirm` cards |
| SUBMIT / PAYMENT steps are gates | Block |

## 4. v2

| Teach input | Version |
|---|---|
| Demonstrate in browser | v1 |
| Tell steps in chat | v2 |
| Upload guide PDF | v2 |
