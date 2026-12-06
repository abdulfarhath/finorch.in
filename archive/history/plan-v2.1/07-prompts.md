# 07 — Prompts (runtime)

All runtime prompts live in `prompts/system/`. Output schemas live in `prompts/schemas/`.
The builder loads these files at runtime and does not rewrite them. After the build, a prompt change needs an eval run (owner).

## 1. Prompt design rules

| # | Rule | Reason |
|---|---|---|
| P1 | One job per prompt | Small, testable, cacheable |
| P2 | Fixed sections: Role · Inputs · Rules · Output · Examples | Same shape every time; easy review |
| P3 | Output = tool call / JSON schema only | R13; code validates |
| P4 | Rules written as short numbered lines, positive ("Return BLOCKED when…") | Models follow lists well |
| P5 | Say what the model cannot see ("You never see values") | Stops it asking for values |
| P6 | Untrusted page text is wrapped in `<page>` tags and declared as data | Prompt-injection defence (with fixed ops) |
| P7 | Examples are structure only, from our own eval data | No real values, matches real pages |
| P8 | Stable text first, variables last | Prompt caching |
| P9 | Every prompt has a version header and an eval set id | Traceability for later eval runs |
| P10 | No chain-of-thought text in output; use extended thinking only where listed (writer, legality) | Cost, clean output |

## 2. Index

| File | Purpose | Model | Schema | Eval set |
|---|---|---|---|---|
| `resolver.md` | Pick one action for one step | Small | `act.schema.json` | `evals/resolve` |
| `recipe-writer.md` | Demo trace → semantic recipe | Large | `recipe.schema.json` | `evals/recipe` |
| `legality.md` | Propose a site rule from terms text | Large | `legality.schema.json` | `evals/legality` |
| `orchestrator.md` | Route request → card JSON | Small | `card.schema.json` | `evals/route` |
| `change-summary.md` | Plain diff summary of a skill change | Small | `summary.schema.json` | `evals/summary` |

## 3. Variables injected by code

| Variable | Content | Never contains |
|---|---|---|
| `{{skill_context}}` | Skill name, domains, fieldmap bind names + labels, gate list | Values |
| `{{fewshots}}` | ≤ 3 past resolutions for this page signature | Values |
| `{{snapshot}}` | Value-blind table (`docs/03` §1) | Values, non-static text |
| `{{step}}` | intent, target hints, op, bind, expect, last failure | Values |
| `{{trace}}` | Recorder trace (structure + bind matches) | Values |
| `{{terms}}` | Site terms / robots text (fetched, hashed) | User data |
| `{{agents}}` | Agent + sub-agent names, keywords, examples | Client data |
| `{{fieldmap}}` | Bind names with their labels | Values |
| `{{request}}` | Domain + wanted actions (legality) | User data |
| `{{message}}` | The user's chat text (orchestrator) | — (scanned by the proxy; PII hit → blocked) |
| `{{diff}}` | Structure diff of two skill versions | Values |
