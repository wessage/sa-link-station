# Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
# Adds a <queries> block to the Android manifest so SA LINK STATION can find and open emulator apps
# that it hands games to (see android-src/ExternalPlayPlugin.java and "external" in www/js/consoles.js).
import re, sys
PACKAGES = [
    'org.citron.citron_emu',      # Citron (Switch)
    'dev.eden.eden_emulator',     # Eden (Switch)
    'org.sudachi.sudachi_emu',    # Sudachi (Switch)
    'org.yuzu.yuzu_emu',          # yuzu (Switch)
    'org.dolphinemu.dolphinemu',  # Dolphin (GameCube, Wii)
]
path = sys.argv[1]
s = open(path, encoding='utf-8').read()
if '<queries>' not in s:
    block = '    <queries>\n' + ''.join(f'        <package android:name="{p}" />\n' for p in PACKAGES) + '    </queries>\n\n'
    s = re.sub(r'(\s*)<application', lambda m: '\n' + block + '    <application', s, count=1)
    open(path, 'w', encoding='utf-8').write(s)
print('queries:', ', '.join(PACKAGES))
