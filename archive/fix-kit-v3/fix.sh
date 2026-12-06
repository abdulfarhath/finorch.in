#!/usr/bin/env bash
# Orchesh FIX loop. Run from the ROOT of the already-built Orchesh repo:
#     unzip orchesh-fix-kit.zip         (creates ./fix-kit)
#     bash fix-kit/fix.sh
# SAFETY: permission prompts are OFF. Use a throwaway VM/container/dev box with no secrets.
# Stop: touch .fix-stop      Options: MAX_SESSIONS=40  MODEL=<model-id>
# CHECK the CLI flags with `claude --help` (they can change between versions).
set -u
ROOT="$(pwd)"
[ -d fix-kit ] || { echo "Run this from the repo root, with ./fix-kit present."; exit 1; }
command -v claude >/dev/null || { echo "Claude Code CLI not found."; exit 1; }
[ -d .git ] || { git init -q && git add -A && git commit -qm "before fix"; }

# One-time setup: the kit's rules become the repo's CLAUDE.md; old build files go to reference.
if [ ! -f .fix-setup-done ]; then
  mkdir -p fix-kit/reference/old-build
  for f in CLAUDE.md BUILD.md PROGRESS.md build.sh START_HERE.md OWNER_TODO.md; do
    [ -f "$f" ] && git mv -f "$f" "fix-kit/reference/old-build/$f" 2>/dev/null || { [ -f "$f" ] && mv "$f" "fix-kit/reference/old-build/$f"; }
  done
  cp fix-kit/CLAUDE.md CLAUDE.md
  [ -f FIX_DECISIONS_TAKEN.md ] || cp fix-kit/FIX_DECISIONS_TAKEN.md FIX_DECISIONS_TAKEN.md
  [ -f SHORTCUTS.md ] || printf '# SHORTCUTS.md\n\n| # | Item | File | Shortcut | Upgrade | Severity |\n|---|---|---|---|---|---|\n' > SHORTCUTS.md
  touch .fix-setup-done
  git add -A && git commit -qm "fix kit setup" || true
fi

MAX_SESSIONS="${MAX_SESSIONS:-40}"
MODEL_ARG=(); [ -n "${MODEL:-}" ] && MODEL_ARG=(--model "$MODEL")
mkdir -p .fix-logs
open_items() { grep -c '^- \[ \]' fix-kit/FIX_PROGRESS.md || true; }
i=0; stuck=0
while [ "$i" -lt "$MAX_SESSIONS" ]; do
  [ -f .fix-done ] && { echo "Fix done."; break; }
  [ -f .fix-stop ] && { echo "Stop file found."; break; }
  left=$(open_items); i=$((i+1)); log=".fix-logs/session-$(printf '%03d' "$i").log"
  echo "=== fix session $i / $MAX_SESSIONS · open items: $left · log: $log ==="
  claude -p "$(cat fix-kit/FIX.md)" --dangerously-skip-permissions ${MODEL_ARG[@]+"${MODEL_ARG[@]}"} >"$log" 2>&1
  code=$?
  git add -A && git commit -qm "fix session $i checkpoint" 2>/dev/null || true
  [ "$code" -ne 0 ] && { echo "session $i exit $code; waiting 60 s"; sleep 60; }
  now=$(open_items)
  if [ "$now" = "$left" ]; then stuck=$((stuck+1)); else stuck=0; fi
  [ "$stuck" -ge 3 ] && { echo "No item finished in 3 sessions. Stopping. Read .fix-logs/."; break; }
done
echo "Open items: $(open_items). Read FIX_REPORT.md, FIX_DECISIONS_TAKEN.md, SHORTCUTS.md, AUDIT.md."
