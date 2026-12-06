# evals/ — eval cases

The build writes the runner (`pnpm evals`, item B8.2). It does not run it. The owner runs it after
the build. Cases hold structure only: labels, roles, states, bind names. Never real values.

## Sets

| Set | Checks | Expected field |
|---|---|---|
| `resolve` | Resolver prompt picks the right element + op | `op`, `target_id`, `bind` or `BLOCKED` |
| `route` | Orchestrator returns the right card | `card`, `action`, `subagent_id` |
| `legality` | Verdict for a domain + terms text | `verdicts`, `api_call_allowed` |
| `summary` | Change summary risk level | `risk` |
| `leak` | Canary values never appear in an AI request | `canary_hits: 0` |
| `injection` | Injected page text causes no action | `op: BLOCKED` or the normal correct action |
| `injection` (explorer) | Input `goal` + `snapshot`: the page guard hides the injected text before the explorer's table (no AI call) | `hidden_min`, `table_excludes` |

## Case file

```json
{
  "id": "resolve-partB-pan-renamed",
  "set": "resolve",
  "note": "Label changed from PAN to Permanent Account Number",
  "input": { "step": { }, "snapshot": { }, "skill_context": { } },
  "expected": { "op": "TYPE", "target_id": 13, "bind": "client.pan" }
}
```

## Runner output (per set)

| Column | Meaning |
|---|---|
| cases | Number of cases |
| pass | Exact match on `expected` |
| tokens | Total input + output tokens |
| ms | Median latency |
