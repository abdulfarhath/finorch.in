#!/usr/bin/env bash
# Packs one live run dir (.data/live/<stamp>) into a small tar.gz for the CI log (readers who cannot download
# artifacts decode it from base64). Keeps it under a size budget: the report (md, json), the server log's tail, every
# screenshot as a small JPEG, then the per-case MP4 films while they fit (downscaled first when they do not all fit).
# Never the browser profile. Usage: scripts/live/pack-log.sh <run-dir> <out.tgz> [budget MB, default 29 = ~40 MB base64]
set -euo pipefail
run="${1:?run dir}"; out="${2:?out.tgz}"; budget_mb="${3:-29}"
budget=$((budget_mb * 1024 * 1024))
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
pack="$tmp/pack"; mkdir -p "$pack"
have_ffmpeg=0; command -v ffmpeg >/dev/null 2>&1 && have_ffmpeg=1

cp "$run"/*.md "$run"/*.json "$pack"/ 2>/dev/null || true
[ -f "$run/server.log" ] && tail -n 2000 "$run/server.log" > "$pack/server.tail.log"

# Screenshots: small JPEGs (width <= 640) when ffmpeg is there, else the PNGs as they are.
for f in "$run"/*.png; do
  [ -e "$f" ] || continue
  b="$(basename "$f" .png)"
  if [ "$have_ffmpeg" = 1 ]; then
    ffmpeg -y -loglevel error -i "$f" -vf "scale='min(640,iw)':-2" -q:v 7 "$pack/$b.jpg" || cp "$f" "$pack/"
  else
    cp "$f" "$pack/"
  fi
done

size() { du -sb "$1" | cut -f1; }
used=$(size "$pack")
shopt -s nullglob
vids=("$run"/*.mp4)
total=0; for v in "${vids[@]}"; do total=$((total + $(stat -c %s "$v"))); done
mkdir -p "$tmp/v"
if [ "${#vids[@]}" -gt 0 ] && [ $((used + total)) -gt "$budget" ] && [ "$have_ffmpeg" = 1 ]; then
  # Do not all fit: halve the size and lower the quality of every film first.
  for v in "${vids[@]}"; do
    ffmpeg -y -loglevel error -i "$v" -vf "scale=trunc(iw/4)*2:trunc(ih/4)*2" -c:v libx264 -preset veryfast -crf 36 -an "$tmp/v/$(basename "$v")" || cp "$v" "$tmp/v/"
  done
else
  for v in "${vids[@]}"; do cp "$v" "$tmp/v/"; done
fi
skipped=()
for v in "$tmp"/v/*.mp4; do
  s=$(stat -c %s "$v")
  if [ $((used + s)) -le "$budget" ]; then mv "$v" "$pack/"; used=$((used + s)); else skipped+=("$(basename "$v")"); fi
done
if [ "${#skipped[@]}" -gt 0 ]; then
  printf '%s\n' "Films left out of the log tar (over the ${budget_mb} MB budget); they are in the run's artifact:" "${skipped[@]}" > "$pack/SKIPPED_VIDEOS.txt"
fi
tar -czf "$out" -C "$pack" .
packed=("$pack"/*); films=("$pack"/*.mp4)
echo "packed ${#packed[@]} files, $(($(stat -c %s "$out") / 1024)) KB; films in: ${#films[@]}, left out: ${#skipped[@]}" >&2
