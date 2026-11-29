#!/usr/bin/env bash
# One unattended loop turn: reads the prompt on stdin. Edits are allowed; shell commands only from this list.
exec claude -p --permission-mode acceptEdits \
  --allowedTools "Read" "Edit" "Write" "Grep" "Glob" "Skill" "WebSearch" \
  "Bash(pnpm:*)" "Bash(git:*)" "Bash(node:*)" "Bash(npx:*)" "Bash(tsx:*)" "Bash(python3:*)" \
  "Bash(pg_dump:*)" "Bash(docker:*)" "Bash(mkdir:*)" "Bash(mv:*)" "Bash(cp:*)" "Bash(ls:*)" \
  "Bash(cat:*)" "Bash(grep:*)" "Bash(rg:*)" "Bash(find:*)" "Bash(sed:*)" "Bash(head:*)" "Bash(tail:*)" \
  "Bash(wc:*)" "Bash(diff:*)" "Bash(test:*)" "Bash(echo:*)" "Bash(date:*)" "Bash(flock:*)" "Bash(./loop/gate.sh)" "Bash(./loop/gate.sh:*)" "Bash(loop/gate.sh)"
