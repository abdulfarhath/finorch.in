#!/usr/bin/env bash
# Live real-site test of FINORCH in this container (owner, 10 Dec 2026). Code: apps/simulator/src/live/.
# Usage: scripts/live/run.sh                 all cases
#        LIVE_CASES=wikipedia-fact,docs-three-pages scripts/live/run.sh
# Needs ANTHROPIC_API_KEY in the environment for FINORCH's model calls (never printed). Report: docs/review/live/<date>.md
set -euo pipefail
cd "$(dirname "$0")/../.."
exec pnpm --filter @orchesh/simulator live
