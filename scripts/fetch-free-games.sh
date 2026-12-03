#!/usr/bin/env bash
# Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
# Downloads free-to-share homebrew games (open licenses, see scripts/free-games.json) into www/free.
# A game that can't be downloaded is skipped; only games that arrive go into the catalog.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/www/free"; TMP="$(mktemp -d)"
rm -rf "$OUT"; mkdir -p "$OUT/licenses"
: > "$TMP/ok.txt"
n=$(jq length "$ROOT/scripts/free-games.json")
for i in $(seq 0 $((n - 1))); do
  g=$(jq -c ".[$i]" "$ROOT/scripts/free-games.json")
  id=$(jq -r .id <<< "$g"); repo=$(jq -r .repo <<< "$g"); ext=$(jq -r .ext <<< "$g"); tag=$(jq -r '.tag // empty' <<< "$g")
  echo "== $id from $repo"
  d="$TMP/$id"; mkdir -p "$d"
  for p in $(jq -r '.patterns[]' <<< "$g"); do
    # shellcheck disable=SC2086 — an empty $tag means the latest release
    gh release download $tag -R "$repo" -p "$p" -D "$d" --clobber > /dev/null 2>&1 && break
  done
  ls -la "$d"
  rom=$(find "$d" -type f -iname "*.$ext" | head -1)
  if [ -z "$rom" ]; then
    for z in "$d"/*.zip; do [ -f "$z" ] && unzip -o -q "$z" -d "$d/x" || true; done
    rom=$(find "$d" -type f -iname "*.$ext" ! -iname "*compat*" ! -iname "*slow*" | head -1)
  fi
  if [ -z "$rom" ]; then echo "   skipped: no .$ext in the latest release"; continue; fi
  cp "$rom" "$OUT/$id.$ext"
  gh api "repos/$repo/license" -q .content 2>/dev/null | base64 -d > "$OUT/licenses/$id.txt" || true
  [ -s "$OUT/licenses/$id.txt" ] || echo "See $(jq -r .source <<< "$g")" > "$OUT/licenses/$id.txt"
  echo "   ok: $(basename "$rom") ($(stat -c %s "$rom") bytes)"
  jq -c --arg f "$id.$ext" --argjson size "$(stat -c %s "$rom")" '. + {file: $f, size: $size} | del(.patterns, .repo, .tag)' <<< "$g" >> "$TMP/ok.txt"
done
jq -s '.' "$TMP/ok.txt" > "$OUT/catalog.json"
echo "== free games in this build:"; jq -r '.[] | "\(.console)\t\(.title)\t\(.file)"' "$OUT/catalog.json"
