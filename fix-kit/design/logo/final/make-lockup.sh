#!/usr/bin/env bash
# F-24: renders tagline.html to finorch-lockup-on-dark.png and finorch-lockup-on-light.png (transparent background).
# Needs google-chrome and the repo's node_modules (Geist font from next). Run from this folder.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
font="$(find "$here/../../../../node_modules/.pnpm" -path '*next-devtools/server/font/geist-latin.woff2' | head -1)"
tmp="$(mktemp -d)"
cp "$here/tagline.html" "$here"/finorch-wordmark-on-*.png "$font" "$tmp/"
for t in dark light; do
  google-chrome --headless=new --disable-gpu --hide-scrollbars --default-background-color=00000000 \
    --window-size=897,204 --screenshot="$here/finorch-lockup-on-$t.png" "file://$tmp/tagline.html#$t" 2>/dev/null
done
rm -rf "$tmp"
