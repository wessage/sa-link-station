# SA LINK STATION™

A multi-console game player for Android, Windows and the web. Pick a console, add your own game files, and play with a touch controller laid out for that console.

## Download

Get the newest **SA-LINK-STATION.apk** (Android) or **SA-LINK-STATION-Setup.exe** (Windows) from [Releases](https://github.com/wessage/sa-link-station/releases/latest). Every push to `main` builds both automatically with GitHub Actions.

- **Android:** open the APK on your phone and allow installs from your browser when asked.
- **Windows:** run the setup file. The app isn't code-signed, so Windows may show a blue warning: choose **More info**, then **Run anyway**.

## Consoles

NES, SNES, Nintendo 64, Game Boy / Color, Game Boy Advance, Nintendo DS, Genesis / Mega Drive, Master System, Game Gear, Sega CD, 32X, Saturn, PlayStation, TurboGrafx-16 / PC Engine, Neo Geo Pocket, Virtual Boy, Atari Lynx, WonderSwan, Atari 2600, Atari 7800, Jaguar, 3DO and arcade (FinalBurn Neo).

PSP and 3DS run in the Windows app only for now, because their emulators need multi-threading that Android's web view doesn't allow.

## Games and system files

No games, BIOS, firmware or keys are included. Add game files you own from each console's page. Consoles that need a BIOS (Sega CD, Lynx, 3DO) have a **System files** list where you add the file from your own console; optional ones (PlayStation, GBA, DS, Saturn) work without one.

## Controls

Each console gets its own touch layout. Face buttons sit close together: touch the gap between two buttons to press both (run and jump with one thumb), or slide across them. Button size and spacing are in **Controls**. Keyboards and USB/Bluetooth gamepads work too.

## How it's built

- `www/` is the app: console shelf (`index.html`) and player (`play.html`).
- Emulation comes from [EmulatorJS](https://github.com/EmulatorJS/EmulatorJS) (GPL-3.0), which runs the RetroArch cores in WebAssembly. `scripts/fetch-emulatorjs.sh` downloads it during the build; it isn't stored in this repo.
- The web version also has a built-in Genesis engine (`www/js/native`) so it can play without EmulatorJS.
- Android uses [Capacitor](https://capacitorjs.com/); Windows uses [Electron](https://www.electronjs.org/).
- The `ci-status` branch holds screenshots from the latest automated test.

## License notes

This app is GPL-3.0 because it bundles EmulatorJS. Several emulator cores (for example Snes9x, Genesis Plus GX and FinalBurn Neo) only allow **non-commercial** use, so SA LINK STATION must stay free.
