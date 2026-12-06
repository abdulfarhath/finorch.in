#!/usr/bin/env bash
# Owner, 6 Dec 2026: "no review stops, no tests". Build gate without tests: typecheck, lint, build (one at a time).
cd "$(dirname "$0")/.." && exec flock "$HOME/.cache/orchesh-gate.lock" sh -c 'pnpm typecheck && pnpm lint && pnpm build'
