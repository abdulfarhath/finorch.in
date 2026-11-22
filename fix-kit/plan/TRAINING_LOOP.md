# TRAINING_LOOP.md — the AI does a new task and saves its steps

This is the core feature the first build missed. Build it exactly.

## 1. Run modes

| Mode | When | Who acts | Saves steps? |
|---|---|---|---|
| `training` | No soldier for the order; user pressed **start training** | Explorer AI (+ user on gates / stuck steps) | **Yes, each working step at once** |
| `replay` | Soldier exists | Saved steps; resolver; AI only for repair | Only repairs (cache or new version) |
| `demo` (option) | User pressed **i will show you** | User does it all; recorder | Yes (old recorder path, kept as option) |
| `prepare` | Government portal and `ORCHESH_GOV_AUTOMATION=off` | User, with copy buttons | No |

## 2. Training loop (code owns it)

```
 start(order, session, start_url?)
   start_url: from the order, the guide, or the explorer's first OPEN
   (must be on a site with an allow rule; new site -> rule_confirm first)
 |
 v
 LOOP (max 60 steps, max token cap per run from settings)
   snap = extension.snapshot()                     // value-blind
   if gateDetector(snap) -> GATE flow (section 4), continue
   turn = 0
   repeat:
     act = explorer(goal, done_steps, snap, session_field_names, allowed_sites, last_error)
     validate(act)            // op known, target id in snap, value name known or ASK, site allowed
     switch act.op:
       DONE  -> verify goal hint (result page / text) -> finish()
       ASK   -> missing_data card -> wait -> value saved in session -> continue loop
       GATE  -> GATE flow
       STUCK -> HUMAN STEP (section 5)
       else  -> result = extension.do(act, value from session)
                after = extension.snapshot()
                ok = expectCheck(act, snap, after)   // field filled / page changed / no new error
                if ok: saveStep(act, snap, after); break
                else turn++, last_error = reason
   until turn == 3  -> HUMAN STEP
 finish():
   tidy (small AI call: step names, merge focus/scroll noise, mark idempotent)
   -> save_subagent card (name, officer placement, steps, gates)
   -> user: save and sign -> skill v1
```

## 3. What a saved step holds

```json
{
  "id": "s07",
  "intent": "choose financial year",
  "page": "sig:lut_form",
  "target": { "role": "combobox", "label": ["Financial Year"] },
  "op": "SELECT",
  "value": "session.lut_year",
  "expect": { "state": "filled", "no_field_error": true },
  "gate": null,
  "by": "ai"
}
```

| Field | Built by | Rule |
|---|---|---|
| intent | explorer `reason` (tidied) | Short, plain |
| page | code (page signature) | Hash of static labels + form shape + URL pattern |
| target | code, from the snapshot element the AI chose | Role + label variants. No CSS, no XPath |
| value | explorer `value` name | Never a real value |
| expect | code, from before/after snapshots | Must be checkable from a snapshot |
| by | code | `ai`, `you` (manual step) or `gate` |

## 4. Gate flow

```
 gate found (detector or explorer GATE op)
   -> run status waiting_human, AI off, no snapshot sent, no screenshot
   -> your_turn card (chat + right panel + side panel)
   -> user acts in the tab, presses "i entered it, continue"
   -> code checks the next page signature
   -> save as gate step {gate: "OTP"} (training) and go on
```

## 5. Human step (AI stuck)

```
 3 failed tries or STUCK
   -> side panel: "I could not do <intent>. Do this one step yourself. I will save it."
   -> extension records ONE action (click / select / type matched to a session value name)
   -> typed value: if it equals a session value -> that name; else ASK the user to name it
   -> saved as {by: "you"} step; on replay it is a normal step
   -> AI continues from the new page
```

## 6. Explorer AI

| Item | Value |
|---|---|
| Prompt | `prompts/system/explorer.md` |
| Output | Tool call `act` (`prompts/schemas/explore-act.schema.json`) |
| Model | Large model (Sonnet-class) for training; small for repair (resolver prompt) |
| Input | Goal text; done steps (intents only); current snapshot; session value names with labels; file names; allowed sites |
| Never input | Values, passwords, OTPs, cookies, screenshots (v1) |
| Caching | System prompt + goal + value names first (cached); snapshot last |
| Cost note | ~200–600 tokens per step; a 10-step training run is about 3–6k tokens; replay after that ~0–2k |

## 7. Replay and repair (after training)

```
 saved step -> resolver: cache hit? act : label rules? act : AI repair (resolver prompt, max 3)
   repair OK, same intent/value/gate -> update cache only
   repair needs a new field / gate / site -> draft new version -> save_subagent (diff) -> user saves
```

## 8. Acceptance (the owner will test this)

| # | Check |
|---|---|
| A1 | Order for an unknown task shows the teach card with **start training** first |
| A2 | After start, the AI opens the site in the user's tab and acts without the user doing steps |
| A3 | Each successful step appears in the run as "done, saved" at once |
| A4 | Login / OTP / submit stop the AI and show "your turn" |
| A5 | AI stuck 3 times → user does one step → it is saved → AI goes on |
| A6 | End → save_subagent card with placement → save and sign → soldier listed under the officer |
| A7 | Same order again → replay with 0 AI calls on unchanged pages |
| A8 | No real value appears in any AI request (canary check) |
