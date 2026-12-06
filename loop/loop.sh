#!/usr/bin/env bash
# The build loop. Each turn is a fresh agent session that reads its state from files.
#
#   GATE="npm run check" MODE=plan  ./loop/loop.sh
#   GATE="npm run check" MODE=build MAX_TURNS=5 ./loop/loop.sh
#   MODE=review ./loop/loop.sh
#   MODE=status ./loop/loop.sh        (prints done / left per milestone; no agent call, no cost)
#
# Stops when: turn limit, total budget, loop/STOP exists, all items pass (and agent says DONE),
# agent says BLOCKED or NEEDS_OWNER, 2 red gates in a row, or 3 turns with no new commit.
set -euo pipefail

LOOP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODE="${MODE:-build}"
MAX_TURNS="${MAX_TURNS:-5}"
MAX_BUDGET_USD="${MAX_BUDGET_USD:-5}"          # per turn
TOTAL_BUDGET_USD="${TOTAL_BUDGET_USD:-25}"     # whole run
TURN_TIMEOUT="${TURN_TIMEOUT:-45m}"
AGENT="${AGENT:-claude}"
# Safer than skipping permissions. Run unattended loops in a worktree or sandbox regardless.
AGENT_FLAGS="${AGENT_FLAGS:---permission-mode auto}"
LOG_DIR="$LOOP_DIR/logs"; mkdir -p "$LOG_DIR"

if [ "$MODE" = "status" ]; then
  python3 - "$LOOP_DIR/fix_plan.json" <<'PY'
import json, sys
try:
    p = json.load(open(sys.argv[1]))
except Exception as e:
    print(f"Cannot read fix_plan.json: {e}"); sys.exit(1)
ms = p.get("milestones", [])
print(f"{'Milestone':<28} {'Done':>5} {'Left':>5}  {'Reviewed':<8}  Next item")
td = tl = 0
for m in ms:
    items = m.get("items", [])
    done = sum(1 for i in items if i.get("passes"))
    left = len(items) - done
    td += done; tl += left
    nxt = next((f"{i.get('id', '')} {i.get('item', '')}" for i in items if not i.get("passes")), "-")
    name = f"{m.get('id', '')} {m.get('name', '')}"[:28]
    print(f"{name:<28} {done:>5} {left:>5}  {'yes' if m.get('reviewed') else 'no':<8}  {nxt[:60]}")
print(f"{'TOTAL':<28} {td:>5} {tl:>5}")
for m in ms:
    for i in m.get("items", []):
        if not i.get("passes") and i.get("notes"):
            print(f"BLOCKED {i.get('id', '')}: {str(i['notes'])[:100]}")
for c in p.get("owner_must_choose", []):
    print(f"OWNER MUST CHOOSE: {str(c)[:100]}")
PY
  exit $?
fi

PROMPT="$LOOP_DIR/PROMPT.$MODE.md"
[ -f "$PROMPT" ] || { echo "Missing $PROMPT"; exit 1; }
command -v python3 >/dev/null || { echo "python3 is needed to read JSON."; exit 1; }

if [ "$MODE" = "build" ]; then
  GATE="${GATE:?Set GATE to the command that runs the tests, for example GATE=\"npm run check\"}"
  if [ -n "$(git status --porcelain)" ]; then echo "Working tree is not clean. Commit or stash first."; exit 1; fi
fi

total_cost=0

run_turn() {  # $1 = turn label; prints status line, adds cost
  local log="$LOG_DIR/$(date +%Y%m%d-%H%M%S)-$MODE-$1.json"
  timeout "$TURN_TIMEOUT" $AGENT -p --output-format json --max-budget-usd "$MAX_BUDGET_USD" $AGENT_FLAGS \
    < "$PROMPT" > "$log" || echo "Agent session ended with an error or timeout. Log: $log" >&2
  python3 - "$log" <<'PY'
import json, re, sys
try:
    d = json.load(open(sys.argv[1]))
except Exception:
    print("0 UNKNOWN"); sys.exit()
cost = d.get("total_cost_usd") or 0
m = re.findall(r"STATUS:\s*(PROGRESS|DONE|BLOCKED|NEEDS_OWNER)", d.get("result") or "")
print(f"{cost} {m[-1] if m else 'UNKNOWN'}")
PY
}

open_items() {
  python3 - "$LOOP_DIR/fix_plan.json" <<'PY'
import json, sys
p = json.load(open(sys.argv[1]))
print(sum(1 for m in p["milestones"] for i in m["items"] if not i.get("passes")))
PY
}

if [ "$MODE" != "build" ]; then
  read -r cost status < <(run_turn 1)
  echo "$MODE turn done. Status: $status. Cost: \$$cost. Read loop/fix_plan.json."
  exit 0
fi

red_in_a_row=0; still=0; last_head="$(git rev-parse HEAD)"
for turn in $(seq 1 "$MAX_TURNS"); do
  [ -f "$LOOP_DIR/STOP" ] && { echo "STOP file found. Stopping."; exit 0; }
  [ "$(open_items)" -eq 0 ] && { echo "Every item passes. Run MODE=review."; exit 0; }

  echo "== Turn $turn of $MAX_TURNS (spent \$$total_cost of \$$TOTAL_BUDGET_USD) =="
  read -r cost status < <(run_turn "$turn")
  total_cost=$(python3 -c "print(round($total_cost + $cost, 2))")
  echo "Status: $status. Turn cost: \$$cost."

  if bash -c "$GATE"; then red_in_a_row=0; else
    red_in_a_row=$((red_in_a_row + 1)); echo "Gate is red ($red_in_a_row in a row)."
    [ "$red_in_a_row" -ge 2 ] && { echo "Two red turns. Fix the prompt or spec, not the output."; exit 1; }
  fi

  head="$(git rev-parse HEAD)"
  if [ "$head" = "$last_head" ]; then still=$((still + 1)); else still=0; last_head="$head"; fi
  [ "$still" -ge 3 ] && { echo "Three turns with no new commit. Stuck. Stopping."; exit 1; }

  case "$status" in
    DONE) [ "$(open_items)" -eq 0 ] && { echo "Done: agent says DONE and every item passes."; exit 0; }
          echo "Agent said DONE but items are still open. Continuing." ;;
    BLOCKED|NEEDS_OWNER) echo "Agent needs the owner ($status). See the last log in $LOG_DIR."; exit 0 ;;
  esac

  python3 -c "import sys; sys.exit(0 if $total_cost < $TOTAL_BUDGET_USD else 1)" \
    || { echo "Total budget reached."; exit 0; }
done
echo "Turn limit reached."
