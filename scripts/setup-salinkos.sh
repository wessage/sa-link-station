#!/usr/bin/env bash
# Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
# Adds SA LINK OS, the built-in emulation engine, to the Android project made by `npx cap add android`.
#   - the engine (android-src/salinkos: C frontend + Java activity and plugin)
#   - prebuilt libretro emulator cores for 64-bit ARM phones, downloaded from the libretro buildbot
#   - the system files those emulators ship with (fonts, shaders, game settings; no BIOS or keys)
#   - assets/os/cores.json, which tells the app which emulators made it in
# Run after `npx cap sync android` (sync rewrites the assets folder). Writes a report to ci-android/.
set -uo pipefail
APP=android/app
SRC=$APP/src/main
REPORT=ci-android/salinkos.txt
mkdir -p ci-android "$SRC/cpp" "$SRC/jniLibs/arm64-v8a" "$SRC/assets/os"
: > "$REPORT"
say() { echo "$@" | tee -a "$REPORT"; }

cp -r android-src/salinkos/cpp/. "$SRC/cpp/"
cp android-src/salinkos/*.java "$SRC/java/com/wessage/salinkstation/"

BOT=https://buildbot.libretro.com
# core id | file on the buildbot | system files zip (or -)
CORES=(
  "dolphin|dolphin_libretro_android.so|Dolphin.zip"
  "ppsspp|ppsspp_libretro_android.so|PPSSPP.zip"
  "flycast|flycast_libretro_android.so|-"
  # older consoles: native versions of the emulators the web app uses, much faster and cooler on phones
  "fceumm|fceumm_libretro_android.so|-"
  "snes9x|snes9x_libretro_android.so|-"
  "mupen64plus_next|mupen64plus_next_gles3_libretro_android.so|-"
  "gambatte|gambatte_libretro_android.so|-"
  "mgba|mgba_libretro_android.so|-"
  "genesis_plus_gx|genesis_plus_gx_libretro_android.so|-"
  "picodrive|picodrive_libretro_android.so|-"
  "pcsx_rearmed|pcsx_rearmed_libretro_android.so|-"
  "mednafen_pce_fast|mednafen_pce_fast_libretro_android.so|-"
  "mednafen_ngp|mednafen_ngp_libretro_android.so|-"
  "mednafen_wswan|mednafen_wswan_libretro_android.so|-"
  "mednafen_vb|mednafen_vb_libretro_android.so|-"
  "handy|handy_libretro_android.so|-"
  "stella|stella_libretro_android.so|-"
  "prosystem|prosystem_libretro_android.so|-"
  "a5200|a5200_libretro_android.so|-"
  "gearcoleco|gearcoleco_libretro_android.so|-"
)
NDK_LIB=""
if [ -n "${ANDROID_NDK_LATEST_HOME:-}" ]; then
  NDK_LIB="$ANDROID_NDK_LATEST_HOME/toolchains/llvm/prebuilt/linux-x86_64/sysroot/usr/lib/aarch64-linux-android/libc++_shared.so"
fi
SYSTEM_LIBS=" libc.so libm.so libdl.so liblog.so libGLESv1_CM.so libGLESv2.so libGLESv3.so libEGL.so libandroid.so libOpenSLES.so libz.so libvulkan.so libaaudio.so libmediandk.so libjnigraphics.so libOpenMAXAL.so libc++_shared.so "
json="["
tmp=$(mktemp -d)
missing=""
# When the buildbot doesn't answer, an emulator comes from the last released app instead, so a build never
# quietly drops a console (build 43 shipped without PSP that way). If that fails too, the build stops.
PREV_APK=""
prev_apk() {
  [ -n "$PREV_APK" ] && return 0
  curl -fsSL --retry 3 -o "$tmp/prev.apk" "https://github.com/wessage/sa-link-station/releases/latest/download/SA-LINK-STATION.apk" || return 1
  PREV_APK="$tmp/prev.apk"
}
from_prev() { # core lib sys: copy the emulator (and its system files) out of the last release
  prev_apk || return 1
  unzip -p "$PREV_APK" "lib/arm64-v8a/$2" > "$SRC/jniLibs/arm64-v8a/$2" 2>/dev/null && [ -s "$SRC/jniLibs/arm64-v8a/$2" ] || { rm -f "$SRC/jniLibs/arm64-v8a/$2"; return 1; }
  if [ "$3" != "-" ]; then
    unzip -p "$PREV_APK" "assets/os/$3" > "$SRC/assets/os/$3" 2>/dev/null && [ -s "$SRC/assets/os/$3" ] || { rm -f "$SRC/assets/os/$3"; return 1; }
  fi
}
for entry in "${CORES[@]}"; do
  IFS='|' read -r core file sys <<< "$entry"
  url="$BOT/nightly/android/latest/arm64-v8a/$file.zip"
  if ! curl -fsSL --retry 5 --retry-delay 10 --retry-all-errors -o "$tmp/$core.zip" "$url"; then
    lib="lib${core}_libretro_android.so"
    if from_prev "$core" "$lib" "$sys"; then
      say "core $core: the buildbot didn't answer; taken from the last released app"
      sysjson="[]"; [ "$sys" != "-" ] && sysjson="[\"$sys\"]"
      [ "$json" != "[" ] && json="$json,"
      json="$json{\"core\":\"$core\",\"lib\":\"$lib\",\"sys\":$sysjson}"
    else
      say "MISSING $core: couldn't download $url or take it from the last release"; missing="$missing $core"
    fi
    continue
  fi
  rm -rf "$tmp/$core" && mkdir -p "$tmp/$core" && unzip -q -o "$tmp/$core.zip" -d "$tmp/$core"
  so=$(find "$tmp/$core" -name '*.so' | head -1)
  if [ -z "$so" ]; then say "MISSING $core: no .so inside $file.zip"; continue; fi
  lib="lib${core}_libretro_android.so"
  cp "$so" "$SRC/jniLibs/arm64-v8a/$lib"
  say "core $core: $(du -h "$so" | cut -f1) from $url"
  needed=$(readelf -d "$so" 2>/dev/null | sed -n 's/.*Shared library: \[\(.*\)\]/\1/p' | tr '\n' ' ')
  say "  needs: $needed"
  for n in $needed; do
    case "$SYSTEM_LIBS" in *" $n "*) ;; *) say "  WARNING: $n is not part of Android" ;; esac
    if [ "$n" = "libc++_shared.so" ] && [ ! -f "$SRC/jniLibs/arm64-v8a/libc++_shared.so" ]; then
      if [ -f "$NDK_LIB" ]; then cp "$NDK_LIB" "$SRC/jniLibs/arm64-v8a/"; say "  added libc++_shared.so from the NDK"; else say "  WARNING: libc++_shared.so needed but not found in the NDK"; fi
    fi
  done
  readelf -Ws "$so" 2>/dev/null | grep -c ' retro_' | xargs -I{} say "  retro_ functions: {}"
  sysjson="[]"
  if [ "$sys" != "-" ]; then
    if curl -fsSL --retry 5 --retry-delay 10 --retry-all-errors -o "$SRC/assets/os/$sys" "$BOT/assets/system/$sys"; then
      say "  system files $sys: $(du -h "$SRC/assets/os/$sys" | cut -f1), top folders: $(unzip -Z1 "$SRC/assets/os/$sys" | cut -d/ -f1 | sort -u | head -5 | tr '\n' ' ')"
      sysjson="[\"$sys\"]"
    elif prev_apk && unzip -p "$PREV_APK" "assets/os/$sys" > "$SRC/assets/os/$sys" 2>/dev/null && [ -s "$SRC/assets/os/$sys" ]; then
      say "  system files $sys: the buildbot didn't answer; taken from the last released app"
      sysjson="[\"$sys\"]"
    else
      say "MISSING system files $sys for $core"; missing="$missing $sys"
    fi
  fi
  [ "$json" != "[" ] && json="$json,"
  json="$json{\"core\":\"$core\",\"lib\":\"$lib\",\"sys\":$sysjson}"
done
# SA LINK OS NES, our own core: built from android-src/salinkos/cpp/nes with the app (not downloaded)
[ "$json" != "[" ] && json="$json,"
json="$json{\"core\":\"salinknes\",\"lib\":\"libsalinknes_libretro_android.so\",\"sys\":[]}"
say "core salinknes: SA LINK OS NES, built from source"
json="$json]"
echo "$json" > "$SRC/assets/os/cores.json"
say "cores.json: $json"
if [ -n "$missing" ]; then
  say "Stopping: these emulators couldn't be downloaded or taken from the last release:$missing"
  exit 1
fi

python3 scripts/patch-android-salinkos.py "$APP" | tee -a "$REPORT"
