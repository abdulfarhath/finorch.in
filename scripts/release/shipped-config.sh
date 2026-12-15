#!/usr/bin/env bash
# Prints the shipped default app config (models per step role, tier, switches, model env) as JSON: the app's own code
# read with .env.example, which is the env a release ships with. Never a key: model names and switches only.
set -euo pipefail
cd "$(dirname "$0")/../.."
TSX_TSCONFIG_PATH=apps/web/tsconfig.json env -i PATH="$PATH" HOME="$HOME" npx --no-install tsx --env-file=.env.example apps/simulator/src/live/app-config.ts "$PWD" | tail -1
