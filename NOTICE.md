# SA LINK STATION™ — copyright, trademarks and licenses

## Copyright

Copyright © 2026 wessage. All rights reserved, except as stated under "License" below.

This covers everything in this repository written for SA LINK STATION, including the app's pages and scripts
(`www/`), SA LINK OS, the built-in emulation engine (`android-src/salinkos/`) and its own NES core,
SA LINK OS NES (`android-src/salinkos/cpp/nes/`, written from scratch for SA LINK STATION), the Android and Windows
shells (`android-src/`, `electron/`), the built-in Genesis engine (`www/js/native/`), the build scripts
(`scripts/`, `.github/`) and the artwork. Each of these files carries a copyright line pointing here.

## Trademarks

**SA LINK STATION™**, **SA LINK OS** and the SA LINK STATION logo and icons are trademarks of wessage.
No license is granted to use them. Copies or changed versions of this software must not use these names,
the logo or the icons, and must not suggest they come from or are approved by SA LINK STATION.

The consoles, TVs, cartridges and controllers drawn in the app are SA LINK STATION's own designs. Console
and game names are used only to say which games a part of the app is for; they belong to their owners, who
have nothing to do with this app.

## Game covers

Cartridge labels and the TV in the game room show covers and title screens that the app downloads, on the player's device, from the
[libretro-thumbnails](https://github.com/libretro-thumbnails/libretro-thumbnails) collection, matched by the
game's file name. No covers or title screens are included in this software or its repository. They belong to
their publishers. Players can turn downloading off in Style.

## License

SA LINK STATION is distributed together with emulators released under the GNU General Public License
(listed below). Because of that, the apps and the web version built from this repository are distributed
under the **GNU General Public License, version 3** (GPL-3.0). That license applies to the software only;
it gives no rights to the trademarks above.

Several emulator cores allow **non-commercial use only**, so SA LINK STATION is free and must stay free:
it may not be sold or used commercially.

There is no warranty. The software is provided "as is", without warranty of any kind.

## Open-source software included in the builds

Each keeps its own copyright and license. Most are downloaded during the build and are not stored in this
repository; the LZMA SDK and UnRAR sources are included in it, unchanged.

| Software | Used for | License |
| --- | --- | --- |
| [EmulatorJS](https://github.com/EmulatorJS/EmulatorJS) and its RetroArch-based cores | The emulators in the web version, the Android app and the Windows app | GPL-3.0; each core has its own license (GPL, LGPL, MIT, or non-commercial terms such as Snes9x, Genesis Plus GX and FinalBurn Neo) |
| [Dolphin](https://github.com/libretro/dolphin) (libretro core) | SA LINK OS GameCube and Wii | GPL-2.0-or-later |
| [PPSSPP](https://github.com/hrydgard/ppsspp) (libretro core) | SA LINK OS PSP | GPL-2.0-or-later |
| [Flycast](https://github.com/flyinghead/flycast) (libretro core) | SA LINK OS Dreamcast | GPL-2.0 |
| [LZMA SDK / 7-Zip C code](https://www.7-zip.org/sdk.html) by Igor Pavlov | Unpacking .7z games in SA LINK OS (`android-src/salinkos/cpp/lzma`) | Public domain |
| [UnRAR](https://www.rarlab.com/rar_add.htm) by Alexander Roshal | Unpacking .rar games in SA LINK OS (`android-src/salinkos/cpp/unrar`, built as its own library, `libsalinkrar.so`) | UnRAR license (below and `android-src/salinkos/cpp/unrar/license.txt`) |
| [libretro API header](https://github.com/libretro/RetroArch/blob/master/libretro-common/include/libretro.h) | Parts of `android-src/salinkos/cpp/libretro_min.h` | MIT |
| [Capacitor](https://capacitorjs.com/) | The Android app shell | MIT |
| [Electron](https://www.electronjs.org/) and electron-updater | The Windows app shell and its updates | MIT |
| [Bungee](https://fonts.google.com/specimen/Bungee) and [Chakra Petch](https://fonts.google.com/specimen/Chakra+Petch) | Typefaces | SIL Open Font License 1.1 |
| Free games in the Free games list | Playable homebrew | Each game's own license, shown next to it in the app |

No games, BIOS files, firmware or keys are included. People add their own.

### UnRAR

SA LINK OS uses the unmodified UnRAR source code to open .rar files. Its license says:

> UnRAR source code may be used in any software to handle RAR archives without limitations free of charge, but cannot be used to develop RAR (WinRAR) compatible archiver and to re-create RAR compression algorithm, which is proprietary. Distribution of modified UnRAR source code in separate form or as a part of other software is permitted, provided that full text of this paragraph, starting from "UnRAR source code" words, is included in license, or in documentation if license is not available, and in source code comments of resulting package.

The full UnRAR license is in `android-src/salinkos/cpp/unrar/license.txt`.
