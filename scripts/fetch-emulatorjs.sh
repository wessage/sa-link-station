#!/usr/bin/env bash
# Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
# Downloads EmulatorJS (GPL-3.0, https://github.com/EmulatorJS/EmulatorJS) and the emulator cores
# SA LINK STATION uses into www/ejs. Runs on the GitHub build machines; nothing here is committed.
set -uo pipefail
VER="${EJS_VERSION:-4.2.3}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/www/ejs"
TMP="$(mktemp -d)"
CORES="fceumm snes9x mupen64plus_next gambatte mgba melonds genesis_plus_gx smsplus picodrive yabause pcsx_rearmed ppsspp mednafen_pce mednafen_ngp beetle_vb handy mednafen_wswan stella2014 prosystem virtualjaguar opera fbneo mame2003_plus a5200 gearcoleco mednafen_pcfx puae vice_x64sc vice_x128 vice_xvic vice_xpet vice_xplus4 dosbox_pure"
# second-choice emulators a game can be switched to; no WebGL1 "legacy" copies of these, to keep the app smaller
ALT_CORES="nestopia parallel_n64 desmume desmume2015 mednafen_psx_hw mame2003 fbalpha2012_cps1 fbalpha2012_cps2"
rm -rf "$OUT"; mkdir -p "$OUT"

echo "== EmulatorJS $VER release assets"
gh release view "v$VER" -R EmulatorJS/EmulatorJS --json assets -q '.assets[] | "\(.name) \(.size)"' || echo "(could not list assets)"
mkdir -p "$TMP/rel" "$TMP/x"
gh release download "v$VER" -R EmulatorJS/EmulatorJS -D "$TMP/rel" -p '*.7z' || gh release download "v$VER" -R EmulatorJS/EmulatorJS -D "$TMP/rel" -p '*.zip' || echo "release download failed"
for a in "$TMP"/rel/*; do
  [ -f "$a" ] || continue
  echo "extracting $(basename "$a")"
  7z x -y -o"$TMP/x" "$a" > /dev/null || echo "could not extract $a"
done
LOADER="$(find "$TMP/x" -type f -path '*data/loader.js' 2>/dev/null | head -1)"
[ -z "$LOADER" ] && LOADER="$(find "$TMP/x" -type f -name loader.js 2>/dev/null | head -1)"
if [ -n "$LOADER" ]; then
  echo "using $(dirname "$LOADER")"
  cp -r "$(dirname "$LOADER")"/. "$OUT"/
fi

# anything the archive didn't have comes from the EmulatorJS CDN
BASE="https://cdn.emulatorjs.org/$VER/data"
get() { mkdir -p "$(dirname "$OUT/$1")"; curl -fsSL -o "$OUT/$1" "$BASE/$1" 2>/dev/null && echo "cdn: $1" || { rm -f "$OUT/$1"; return 1; }; }
for f in loader.js emulator.min.js emulator.min.css version.json compression/extract7z.js compression/extractzip.js compression/libunrar.js compression/libunrar.wasm; do
  [ -f "$OUT/$f" ] || get "$f" || echo "missing: $f"
done
for c in $CORES; do
  [ -f "$OUT/cores/$c-wasm.data" ] || get "cores/$c-wasm.data" || echo "missing core: $c"
  [ -f "$OUT/cores/$c-legacy-wasm.data" ] || get "cores/$c-legacy-wasm.data" || true
  case "$c" in ppsspp|dosbox_pure) [ -f "$OUT/cores/$c-thread-wasm.data" ] || get "cores/$c-thread-wasm.data" || true ;; esac
  [ -f "$OUT/cores/reports/$c.json" ] || get "cores/reports/$c.json" || true
done
for c in $ALT_CORES; do
  [ -f "$OUT/cores/$c-wasm.data" ] || get "cores/$c-wasm.data" || echo "missing core: $c"
  [ -f "$OUT/cores/reports/$c.json" ] || get "cores/reports/$c.json" || true
done

# keep only the cores the app uses (WebGL1 'legacy' builds stay for older phones)
if [ -d "$OUT/cores" ]; then
  for f in "$OUT"/cores/*; do
    n="$(basename "$f")"; keep=0
    [ -d "$f" ] && keep=1
    for c in $CORES; do case "$n" in "$c"-*|"$c".*) keep=1 ;; esac; done
    for c in $ALT_CORES; do case "$n" in "$c"-wasm.data|"$c".*) keep=1 ;; esac; done
    case "$n" in *thread*) case "$n" in ppsspp*|dosbox_pure*) ;; *) keep=0 ;; esac ;; esac
    [ "$keep" = 1 ] || rm -rf "$f"
  done
fi
{ echo "EmulatorJS $VER"; du -sh "$OUT"; (cd "$OUT" && find . -type f -printf '%10s %p\n' | sort -k2); } > "$ROOT/www/ejs-manifest.txt"
cat "$ROOT/www/ejs-manifest.txt" | head -80
[ -f "$OUT/loader.js" ] || { echo "EmulatorJS loader missing"; exit 1; }
