#!/usr/bin/env bash
# The gate, behind a lock shared by all lanes on this laptop (one build at a time).
cd "$(dirname "$0")/.." && exec flock "$HOME/.cache/orchesh-gate.lock" sh -c 'pnpm typecheck && pnpm lint && pnpm test && pnpm build'
