#!/usr/bin/env bash
# Orchesh autonomous build loop.
# Runs Claude Code headless, again and again, until PROGRESS.md has no open item.
#
# SAFETY: this loop runs with all permission prompts OFF. Run it only inside a
# throwaway container, VM or dev box that holds no secrets and no other projects.
#
# Usage:   ./build.sh            (default: up to 80 sessions)
#          MAX_SESSIONS=20 ./build.sh
#          MODEL=<model-id> ./build.sh
# Stop:    touch .build-stop     (the loop ends after the current session)
# Needs:   git, node 22+, pnpm, docker (for later local runs), Claude Code CLI (`claude`), logged in.
# CHECK:   flag names with `claude --help` — they can change between CLI versions.

set -u
cd "$(dirname "$0")"

MAX_SESSIONS="${MAX_SESSIONS:-80}"
MODEL_ARG=()
[ -n "${MODEL:-}" ] && MODEL_ARG=(--model "$MODEL")
mkdir -p .build-logs

command -v claude >/dev/null || { echo "Claude Code CLI not found. Install it and log in first."; exit 1; }
[ -d .git ] || { git init -q && git add -A && git commit -qm "build kit"; }

open_items() { grep -c '^- \[ \]' PROGRESS.md || true; }

i=0
while [ "$i" -lt "$MAX_SESSIONS" ]; do
  [ -f .build-done ] && { echo "Build done."; break; }
  [ -f .build-stop ] && { echo "Stop file found. Stopping."; break; }
  left=$(open_items)
  [ "$left" = "0" ] && [ -f BUILD_REPORT.md ] && { touch .build-done; echo "All items ticked."; break; }

  i=$((i + 1))
  log=".build-logs/session-$(printf '%03d' "$i").log"
  echo "=== session $i / $MAX_SESSIONS · open items: $left · log: $log ==="

  claude -p "$(cat BUILD.md)" \
    --dangerously-skip-permissions \
    ${MODEL_ARG[@]+"${MODEL_ARG[@]}"} \
    >"$log" 2>&1
  code=$?

  # Safety net: keep whatever the session built, even if it forgot to commit.
  git add -A && git commit -qm "session $i checkpoint" 2>/dev/null || true

  if [ "$code" -ne 0 ]; then
    echo "session $i ended with code $code (see $log). Waiting 60 s, then continuing."
    sleep 60
  fi

  # No progress in 3 sessions in a row -> stop, so tokens are not burned in a loop.
  now=$(open_items)
  if [ "$now" = "$left" ]; then stuck=$(( ${stuck:-0} + 1 )); else stuck=0; fi
  if [ "${stuck:-0}" -ge 3 ]; then
    echo "No item finished in 3 sessions. Stopping. Read the last logs in .build-logs/."
    break
  fi
done

echo "Open items: $(open_items). Read BUILD_REPORT.md, DECISIONS_TAKEN.md and SHORTCUTS.md."
