#!/usr/bin/env bash
# Orchesh autonomous build loop.
# Runs Claude Code headless, again and again, until PROGRESS.md has no open item.
# When one Claude account hits its usage limit, the next session runs on the other
# account. When both are limited, the loop sleeps and tries again.
#
# SAFETY: this loop runs with all permission prompts OFF. Run it only inside a
# throwaway container, VM or dev box that holds no secrets and no other projects.
#
# Usage:   ./build.sh            (default: up to 80 sessions)
#          MAX_SESSIONS=20 ./build.sh
#          MODEL=<model-id> ./build.sh               (default: claude-fable-5-2 on every account)
#          ACCOUNTS="cvcfo cfarhath" ./build.sh   (order = which account goes first)
#          LIMIT_SLEEP=1800 ./build.sh            (seconds to wait when all accounts are limited)
# Stop:    touch .build-stop     (the loop ends after the current session)
# Needs:   git, node 22+, pnpm, jq, docker (for later local runs), Claude Code CLI (`claude`),
#          logged in on every account in ACCOUNTS. For unattended runs prefer a long-lived token:
#          run `claude setup-token` as that account and save it (chmod 600) in
#          ~/.config/orchesh/<account>.token — it is used instead of the normal login.
# CHECK:   flag names with `claude --help` — they can change between CLI versions.
#          The limit text match in is_limited() — check it against the first real limit log.

set -u
cd "$(dirname "$0")"

MAX_SESSIONS="${MAX_SESSIONS:-80}"
LIMIT_SLEEP="${LIMIT_SLEEP:-1800}"
read -r -a ACCOUNTS <<<"${ACCOUNTS:-cfarhath cvcfo}"
MODEL_ARG=(--model "${MODEL:-claude-fable-5-2}")
mkdir -p .build-logs

command -v claude >/dev/null || { echo "Claude Code CLI not found. Install it and log in first."; exit 1; }
command -v jq >/dev/null || { echo "jq not found. Install it first."; exit 1; }
[ -d .git ] || { git init -q && git add -A && git commit -qm "build kit"; }

open_items() { grep -c '^- \[ \]' PROGRESS.md || true; }

# Account -> Claude settings folder. cvcfo uses the default ~/.claude, so
# CLAUDE_CONFIG_DIR must be unset for it (see ~/.local/bin/cteam acct_env).
run_session() {
  local acct="$1"
  local env_args=(-u CLAUDE_CONFIG_DIR)
  [ "$acct" = cfarhath ] && env_args=(CLAUDE_CONFIG_DIR="$HOME/.claude-account2")
  local tok="$HOME/.config/orchesh/$acct.token"
  [ -s "$tok" ] && env_args+=(CLAUDE_CODE_OAUTH_TOKEN="$(tr -d '[:space:]' <"$tok")")
  env "${env_args[@]}" claude -p "$(cat BUILD.md)" \
    --dangerously-skip-permissions \
    --output-format json \
    "${MODEL_ARG[@]}"
}

# A session counts as "limited" only when it failed AND its error text talks about a limit.
# A normal session that mentions "limit" in its summary is not treated as limited.
is_limited() {
  local log="$1" code="$2" err
  err=$(jq -r 'select(.is_error == true) | .result // empty' "$log" 2>/dev/null)
  [ "$code" -eq 0 ] && [ -z "$err" ] && return 1
  { [ -n "$err" ] && echo "$err" || cat "$log"; } | grep -qiE 'usage limit|limit reached|hit your limit|rate limit|resets? (at|in)'
}

# Login problems (expired or missing login) take the account out of the rotation.
is_auth_error() {
  grep -qiE 'failed to authenticate|not logged in|please run .?/?login|invalid api key|token (has )?expired' "$1"
}

drop_account() {
  local keep=() x
  for x in "${ACCOUNTS[@]}"; do [ "$x" != "$1" ] && keep+=("$x"); done
  ACCOUNTS=("${keep[@]+"${keep[@]}"}")
}

a=0          # index into ACCOUNTS
limited=0    # accounts found limited in a row
i=0
while [ "$i" -lt "$MAX_SESSIONS" ]; do
  [ -f .build-done ] && { echo "Build done."; break; }
  [ -f .build-stop ] && { echo "Stop file found. Stopping."; break; }
  left=$(open_items)
  [ "$left" = "0" ] && [ -f BUILD_REPORT.md ] && { touch .build-done; echo "All items ticked."; break; }

  acct="${ACCOUNTS[$a]}"
  i=$((i + 1))
  log=".build-logs/session-$(printf '%03d' "$i")-$acct.log"
  echo "=== session $i / $MAX_SESSIONS · account $acct · open items: $left · log: $log ==="

  run_session "$acct" >"$log" 2>&1
  code=$?

  # Safety net: keep whatever the session built, even if it forgot to commit or was cut off.
  git add -A && git commit -qm "session $i checkpoint ($acct)" 2>/dev/null || true

  failed=0
  { [ "$code" -ne 0 ] || jq -e '.is_error == true' "$log" >/dev/null 2>&1; } && failed=1
  if [ "$failed" = 1 ] && is_auth_error "$log"; then
    echo "account $acct cannot log in (see $log). Removing it from this run."
    echo "  fix: run 'claude setup-token' as $acct and save it in ~/.config/orchesh/$acct.token"
    i=$((i - 1))
    drop_account "$acct"
    [ "${#ACCOUNTS[@]}" -eq 0 ] && { echo "No account can log in. Stopping."; break; }
    a=$(( a % ${#ACCOUNTS[@]} ))
    continue
  fi

  if is_limited "$log" "$code"; then
    echo "account $acct is at its usage limit."
    i=$((i - 1))                      # a limited session does not use up MAX_SESSIONS
    a=$(( (a + 1) % ${#ACCOUNTS[@]} ))
    limited=$((limited + 1))
    if [ "$limited" -ge "${#ACCOUNTS[@]}" ]; then
      echo "All accounts are limited. Sleeping $LIMIT_SLEEP s, then trying again."
      sleep "$LIMIT_SLEEP"
      limited=0
    fi
    continue                          # a limit hit does not count toward the "stuck" stop
  fi
  limited=0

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
