#!/usr/bin/env bash
# The build loop. Each turn is a fresh agent session that reads its state from files.
#
#   GATE="npm run check" MAX_TURNS=5 MODE=build ./loop/loop.sh
#
# MODE=plan   one planning turn (writes loop/fix_plan.md, no product code)
# MODE=build  building turns, one fix-plan item each
#
# The loop stops when: the turn limit is reached, loop/STOP exists, no open item is left,
# or two turns in a row end with a red gate.
set -euo pipefail

LOOP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODE="${MODE:-build}"
MAX_TURNS="${MAX_TURNS:-5}"
GATE="${GATE:?Set GATE to the command that runs the tests, for example GATE=\"npm run check\"}"
AGENT="${AGENT:-claude -p}"

PROMPT="$LOOP_DIR/PROMPT.$MODE.md"
[ -f "$PROMPT" ] || { echo "Missing $PROMPT"; exit 1; }

if [ "$MODE" = "plan" ]; then
  $AGENT < "$PROMPT"
  echo "Planning turn done. Read $LOOP_DIR/fix_plan.md before a build run."
  exit 0
fi

red_in_a_row=0
for turn in $(seq 1 "$MAX_TURNS"); do
  if [ -f "$LOOP_DIR/STOP" ]; then echo "STOP file found. Stopping."; exit 0; fi
  if ! grep -q '^- \[ \]' "$LOOP_DIR/fix_plan.md"; then echo "No open item left."; exit 0; fi

  echo "== Turn $turn of $MAX_TURNS =="
  $AGENT < "$PROMPT" || echo "The agent session ended with an error."

  if bash -c "$GATE"; then
    red_in_a_row=0
  else
    red_in_a_row=$((red_in_a_row + 1))
    echo "Gate is red ($red_in_a_row in a row)."
    if [ "$red_in_a_row" -ge 2 ]; then
      echo "Two red turns in a row. Fix the prompt or the spec, not the output. Stopping."
      exit 1
    fi
  fi
done
echo "Turn limit reached."
