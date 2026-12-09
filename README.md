# SA LINK STATION™

A multi-console game player for Android, Windows and the web. Pick a console, add your own game files, and play with a touch controller laid out for that console.

## Download

Get the newest **SA-LINK-STATION.apk** (Android) or **SA-LINK-STATION-Setup.exe** (Windows) from [Releases](https://github.com/wessage/sa-link-station/releases/latest). Every push to `main` builds both automatically with GitHub Actions.

- **Android:** open the APK on your phone and allow installs from your browser when asked.
- **Windows:** run the setup file. The app isn't code-signed, so Windows may show a blue warning: choose **More info**, then **Run anyway**.

## Offline play and updates

- **Android and Windows apps:** every emulator and free game is built in, so they play without internet. Your games, saves and settings stay on the device.
- **Android updates:** when online, the app checks for a newer build and downloads just the changed files in the background (`www/js/offline.js`, `www/sw.js`). Builds that change the emulators or the Android shell show **Update available** at the top of the home screen: tap **Update** and the app downloads the new version and hands it to Android's installer (`android-src/AppUpdatePlugin.java`). Android asks once for permission to install from SA LINK STATION and may ask you to confirm; the app closes while it's replaced, and your games, saves and settings stay.
- **Windows updates** download and install by themselves.
- **Browser:** pages you've opened work offline. **Offline > Save for offline** downloads every emulator and free game so every console plays without internet.

## Consoles

NES, SNES, Nintendo 64, Game Boy / Color, Game Boy Advance, Nintendo DS, Genesis / Mega Drive, Master System, Game Gear, Sega CD, 32X, Saturn, PlayStation, PSP, TurboGrafx-16 / PC Engine, PC-FX, Neo Geo Pocket, Virtual Boy, Atari Lynx, WonderSwan, Atari 2600, 5200 and 7800, Jaguar, ColecoVision, 3DO, arcade, Amiga, Commodore 64, 128, VIC-20, Plus/4 and PET, and DOS.

Several consoles have more than one emulator (NES, N64, DS, PlayStation, Master System, Genesis, Sega CD and arcade). A game that won't start on one moves to the next by itself, and you can pick one per game under Your games. **Display** (while playing) has filters such as CRT and scanlines, rotation, and each emulator's own graphics settings like internal resolution. Computers get an on-screen keyboard (**Keys**).

**SA LINK OS** is the emulation engine built into the Android app (`android-src/salinkos`). It plays **GameCube, Wii, PSP and Dreamcast** right inside SA LINK STATION, on 64-bit phones: SA LINK OS GameCube and SA LINK OS Wii (Dolphin's core), SA LINK OS PSP (PPSSPP) and SA LINK OS Dreamcast (Flycast). The older consoles play on it too: NES on **SA LINK OS NES**, our own NES core written from scratch (`android-src/salinkos/cpp/nes`). It plays the cartridge boards behind nearly every licensed NES and Famicom game (Nintendo's MMC1 to MMC6, Konami's VRC1 to VRC7, Namco 163/175/340/108, Sunsoft 1 to 5B, Bandai FCG with its save EEPROM, Irem, Jaleco, Taito, Tengen RAMBO-1 and the common one-chip boards), with the extra sound chips of VRC6, MMC5, Namco 163 and Sunsoft 5B. FCEUmm is kept only as a backup, for Famicom Disk System files and the few boards ours doesn't have yet, and native versions of their emulators for the rest: SNES (Snes9x), N64 (Mupen64Plus-Next), Game Boy / Color (Gambatte), GBA (mGBA), Genesis, Master System, Game Gear and Sega CD (Genesis Plus GX), 32X (PicoDrive), PlayStation (PCSX ReARMed), TurboGrafx-16, Neo Geo Pocket, WonderSwan and Virtual Boy (Beetle), Lynx (Handy), Atari 2600 (Stella), 7800 (ProSystem), 5200 (a5200) and ColecoVision (Gearcoleco). Each game can still be set to a web emulator under Emulator. Games packed in a **.zip, .7z or .rar** play as they are: SA LINK OS unpacks them once into its games folder (with the LZMA SDK and UnRAR) and opens the game inside, picking the disc sheet (.cue, .gdi, .m3u) when there is one. Games kept in the app are copied into SA LINK OS's games folder the first time they play. Add games from your phone's storage; they stay there and play from there (the first time, Android asks you to turn on All files access for SA LINK STATION so the emulator can read them). GameCube, Wii and PSP games also have a **Renderer** choice: OpenGL (the default) or Vulkan, which can run better on some phones; if a game won't start with Vulkan, the app offers to switch it back. Each game has a **Graphics** choice: Auto (the default) picks a level for your device's graphics chip and lowers it by itself if the game can't keep full speed; Smooth, Balanced and Sharp set it by hand. The menu while playing (Menu, or Back) has save states, fast forward, graphics, each emulator's settings and its log. If a game ever closes without warning, the next start shows where the emulator stopped. A GameCube IPL.bin or Dreamcast dc_boot.bin from Setup is used when you've added one; games run without them. On Windows and the web, PSP plays in the Windows app.

**Switch on Android** opens in an emulator app installed on the phone: Citron (Eden, Sudachi and yuzu work too). GameCube and Wii games can also open in the Dolphin app: pick it under Emulator for that game. Add the game from your phone's storage; it stays there, and SA LINK STATION hands it to the emulator when you tap Play (`android-src/ExternalPlayPlugin.java`). Keys and firmware are set up inside the emulator app.

**Add console** on the shelf also lists GameCube, Wii, Wii U, Switch, PlayStation 2, PlayStation 3, Dreamcast, 3DS and Xbox. GameCube, Wii and Dreamcast play on SA LINK OS in the Android app. The others can't run games yet: you can add them, import games, BIOS, firmware and keys, and they're ready for when an emulator is wired in (see `EXTRA` in `www/js/consoles.js`). Any console can be hidden from the shelf.

## Games and system files

No commercial games, BIOS, firmware or keys are included. Add game files you own from each console's page: pick files, pick a whole folder, or drop them onto the page. Each console's **Setup** shows its BIOS, firmware and key slots and which ones are still needed.

**Free games** are homebrew and open-source games their makers allow anyone to share, each labelled with its license. They're downloaded from the makers' own GitHub releases during the build (`scripts/free-games.json`). **Add** keeps a copy on your device.

**Search** (top of the page, or press `/`) finds games on every console, filtered by console and by free or your own files. **Continue playing** picks up where you left off: leaving a game saves your progress, and the time you've played is tracked per game.

## Controls

Each console gets its own touch layout, big by default. Face buttons sit close together: touch the gap between two buttons to press both (run and jump with one thumb), or slide across them.

NES and SNES games use **Like the real controller** by default: the console's own button layout (the same buttons, in the same order and spots, at the same sizes relative to each other) on an SA LINK CONTROLLER drawn for that console's era. Upright, the whole controller sits under the game; sideways, each hand gets its half. **Simple buttons** switches back to the plain layout. Every button can still be moved or resized; the controller's body and markings follow them. More consoles are coming.

Buttons have travel: each one stands in a socket in the controller's body, sinks into it when pressed and springs back when let go, and the D-pad tilts toward the direction held. The game gets the press the moment a finger lands; the motion only shows it. A thumb in the gap between two neighbouring buttons presses both (run and jump) and holds both while it wobbles; rolling onto one button lets go of the other. When no finger is on the screen, every button lets go.

### Physical controllers and players

Every controller, by cable or Bluetooth (PlayStation, Xbox, Switch and others), is its own player: the first one you press a button on is player 1, the next player 2, up to four, whichever connected first. This works the same in the Android app, the Windows app and the browser (`www/js/pads.js` reads controllers there, not EmulatorJS). Steam's copy of a controller, which wakes up at the same moment as the real one, is recognised and ignored. Every tap reaches the game: a press stays down until the game has run a frame with it. One controller never drives two players. A controller that disconnects lets go of its buttons and frees its place; **Swap players 1 and 2** in the game menu trades them.

Buttons follow where they sit. On a SNES-style console the PlayStation buttons do what the SNES buttons in the same spots do. On two-button Nintendo-style consoles (NES, Game Boy, Game Boy Advance and others) the bottom button (✕ on PlayStation, A on Xbox) is A, the one that jumps, and the right one (○ / B) is B, to run or fire. On those, □ / X is B with turbo and △ / Y is A with turbo: hold it and it presses again and again, for games that fire once per press. On consoles without sticks the left stick works the D-pad too. PlayStation controllers on phones whose own button layout for them is wrong (some Samsung updates) are recognised and put right. **Set up controller buttons** in the game menu asks for each of the console's buttons in turn, for any controller model.

**Computer plays player 2** (the game menu on Android, **Players** on a computer) lets one person play a two-player game: the computer copies what you do a moment later and fires along with you. On Android it also learns where both players are as you play, so it keeps up with you and jumps over what's in its way. It never presses Start or Select by itself; in games where player 2 joins with Start (Battletoads), tap **Player 2 presses Start**. Connecting a controller for player 2 turns it off. It works with any console and knows nothing about any particular game, so it plays like a helpful beginner, not like a person who knows the game.

## Game room

Picking the NES or SNES opens a game room: an SA LINK console of that era next to a TV, and your games as cartridges on a shelf. Swipe through them, then tap a cartridge or **Insert and play**: it goes into the console, the TV warms up and the view zooms into the screen. A cartridge's label shows the game's cover and the TV shows its title screen, pixel-sharp, both downloaded once from the free [libretro-thumbnails](https://github.com/libretro-thumbnails/libretro-thumbnails) collection by the game's file name and kept on your device (turn this off in **Style**). None come with the app. A game that is in no collection, such as one you made yourself, gets its cover from your own picture: add a picture named like the game's file (`My Game.png` for `My Game.nes`) with **Add games**; it stays on your device.

## Your saves

Updates never touch your games or saves. The Android app is always signed with the same key, so each update installs over the last one and keeps the app's data; page updates swap only the app's own files; saved games, save states and settings are stored separately and carried over. Removing a game deletes its save states but keeps its battery save.

**Customize controls** (on a console's page, or Layout while playing) lets you drag any button, resize buttons one at a time, change button, D-pad and stick size, spacing and see-through, snap to a grid, pick a preset (Standard, Large, Fighting, Compact) and reset to default. Layouts are saved per console, separately for upright and sideways; sizes can be saved for every console at once.

USB and Bluetooth controllers are detected automatically (the touch buttons hide while one is connected) and can be remapped in **Controls**. Keyboards work too.

## Style and plugins

**Style** has background themes, your own background picture, blur, dimming and card see-through. **Plugins** add sounds, an FPS meter, a banner, bigger text or square corners. You can load your own `.json` or `.js` plugin: script plugins run in a sandboxed frame with a small message API, and one that crashes or stops answering is switched off without affecting the app. The plugin API is described in the Style panel.

## How it's built

- `www/` is the app: console shelf (`index.html`) and player (`play.html`).
- Emulation comes from [EmulatorJS](https://github.com/EmulatorJS/EmulatorJS) (GPL-3.0), which runs the RetroArch cores in WebAssembly. `scripts/fetch-emulatorjs.sh` downloads it during the build; it isn't stored in this repo.
- The web version also has a built-in Genesis engine (`www/js/native`) so it can play without EmulatorJS.
- Android uses [Capacitor](https://capacitorjs.com/); Windows uses [Electron](https://www.electronjs.org/).
- SA LINK OS (`android-src/salinkos`) is a small [libretro](https://www.libretro.com/) frontend written for this app: it loads an emulator core, draws with OpenGL ES, plays sound through AudioTrack and takes input from the touch controller (`www/os.html`) and up to four physical controllers. Its computer player (`ai.c`) plays the second controller. Games run in a process of their own, and the screen runs at the game's own 60 frames a second while one plays instead of 120 or 144 Hz, which keeps phones and tablets cooler (the web emulators do the same). `scripts/setup-salinkos.sh` downloads the prebuilt Dolphin, PPSSPP and Flycast cores (open source, GPL) for 64-bit ARM, with their system files, from the libretro buildbot during the build. The `ci-android` branch has the Android build report.
- The `ci-status` branch holds screenshots from the latest automated test.

## Copyright, trademarks and license

Copyright © 2026 wessage. **SA LINK STATION™**, **SA LINK OS** and the logo are trademarks of wessage; copies or changed versions may not use them. See [NOTICE.md](NOTICE.md) for the full terms and every open-source part the builds include.

The apps are GPL-3.0 because they bundle GPL emulators (EmulatorJS, Dolphin, PPSSPP, Flycast). Several emulator cores (for example Snes9x, Genesis Plus GX and FinalBurn Neo) only allow **non-commercial** use, so SA LINK STATION must stay free.
