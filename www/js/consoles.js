// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION — console catalogue: emulator core, file types, touch layout, system files
// Button numbers are RetroPad ids used by EmulatorJS:
// 0 B, 1 Y, 2 Select, 3 Start, 4-7 Up/Down/Left/Right, 8 A, 9 X, 10 L, 11 R, 12 L2, 13 R2, 14 L3, 15 R3,
// 16-19 left stick right/left/down/up, 20-23 right stick right/left/down/up (analog).
(function (G) {
'use strict';
const SUN = '#ffc83d', CORAL = '#ff7a59', MINT = '#5ed3b4', SKY = '#7fb2ff', PINK = '#ff8fc7', LIME = '#b6e35a', GREY = '#5a5f6b', LILAC = '#c9a2ff';
const b = (i, t, x, y, c, s) => ({ i, t, x, y, c: c || GREY, s: s || 1 });
const sel = (t = 'Select') => ({ i: 2, t });
const start = (t = 'Start') => ({ i: 3, t });

// face layouts: x/y are button centres in units (one unit = one button plus the gap)
const TWO = (lb, la, cb, ca) => [b(0, lb, 0, 0.42, cb), b(8, la, 1, 0, ca)];
// Arcade games run on one of two emulators; each game can use either (see "Emulator" under Your games)
const ARCADE_CORES = [['arcade', 'FinalBurn Neo'], ['mame2003_plus', 'MAME 2003-Plus'], ['mame2003', 'MAME 2003'],
  ['fbalpha2012_cps1', 'FB Alpha 2012 (CPS-1)'], ['fbalpha2012_cps2', 'FB Alpha 2012 (CPS-2)']];
// home computers: the touch pad is a joystick, and Keys opens an on-screen keyboard (play.js)
const JOY = () => ({ left: ['dpad'], face: [b(0, 'Fire', 0, 0.42, CORAL, 1.25), b(8, 'Fire 2', 1.1, 0, GREY, 0.85)], center: [{ i: 2, t: 'Select' }, { i: 3, t: 'Start' }] });
const VICE_EXT = ['d64', 'd71', 'd80', 'd81', 'd82', 'g64', 'x64', 't64', 'tap', 'prg', 'p00', 'crt', 'm3u', 'zip'];
const ARCADE_PAD = { left: ['dpad'], face: [b(0, '1', 0, 0.7, SUN), b(8, '2', 1, 0.45, CORAL), b(11, '3', 2, 0.2, MINT), b(1, '4', 0, -0.32, GREY, 0.85), b(9, '5', 1, -0.57, GREY, 0.85), b(10, '6', 2, -0.82, GREY, 0.85)],
  center: [{ i: 2, t: 'Coin' }, { i: 3, t: 'Start' }] };
const DIAMOND = (top, left, right, bottom, colors) => [
  b(top.i, top.t, 0.8, 0, colors && colors[0]), b(left.i, left.t, 0, 0.8, colors && colors[1]),
  b(right.i, right.t, 1.6, 0.8, colors && colors[2]), b(bottom.i, bottom.t, 0.8, 1.6, colors && colors[3])];
const SIXROW = (lo, hi) => [
  b(hi[0].i, hi[0].t, 0.15, 0, GREY, 0.72), b(hi[1].i, hi[1].t, 1.1, -0.25, GREY, 0.72), b(hi[2].i, hi[2].t, 2.05, -0.5, GREY, 0.72),
  b(lo[0].i, lo[0].t, 0, 0.95, SUN), b(lo[1].i, lo[1].t, 1, 0.7, CORAL), b(lo[2].i, lo[2].t, 2, 0.45, MINT)];
const SMALL4 = (up, down, left, right, c) => [
  b(up, '▲', 1, 0, c, 0.62), b(left, '◀', 0.45, 0.55, c, 0.62), b(right, '▶', 1.55, 0.55, c, 0.62), b(down, '▼', 1, 1.1, c, 0.62)];

const CONSOLES = [
  { id: 'nes', name: 'NES', full: 'Nintendo Entertainment System', short: 'NES', core: 'nes', color: CORAL, ext: ['nes', 'fds', 'unf', 'unif', 'zip'], cores: [['nes', 'FCEUmm'], ['nestopia', 'Nestopia']], aspect: 4 / 3,
    pad: { left: ['dpad'], face: TWO('B', 'A', CORAL, CORAL), center: [sel(), start()] } },
  { id: 'snes', name: 'SNES', full: 'Super Nintendo', short: 'SNES', core: 'snes', color: LILAC, ext: ['smc', 'sfc', 'fig', 'swc', 'bs', 'zip'], aspect: 4 / 3,
    pad: { left: ['dpad'], face: DIAMOND({ i: 9, t: 'X' }, { i: 1, t: 'Y' }, { i: 8, t: 'A' }, { i: 0, t: 'B' }, [SKY, LIME, CORAL, SUN]), shoulders: [{ i: 10, t: 'L' }, { i: 11, t: 'R' }], center: [sel(), start()] } },
  { id: 'n64', name: 'N64', full: 'Nintendo 64', short: 'N64', core: 'n64', color: LIME, ext: ['n64', 'z64', 'v64', 'zip'], cores: [['n64', 'Mupen64Plus-Next'], ['parallel_n64', 'ParaLLEl N64']], aspect: 4 / 3, note: 'Needs a recent phone or PC',
    pad: { left: ['stick'], face: [b(1, 'B', 0, 0.15, LIME), b(0, 'A', 0.62, 1.05, SKY, 1.1), ...SMALL4(23, 22, 21, 20, SUN).map((x) => ({ ...x, x: x.x + 1.55, y: x.y - 0.35 }))],
      shoulders: [{ i: 10, t: 'L' }, { i: 12, t: 'Z' }, { i: 11, t: 'R' }], center: [start()] } },
  { id: 'gb', name: 'Game Boy', full: 'Game Boy and Game Boy Color', short: 'GB', core: 'gb', color: MINT, ext: ['gb', 'gbc', 'dmg', 'zip'], aspect: 10 / 9,
    pad: { left: ['dpad'], face: TWO('B', 'A', PINK, PINK), center: [sel(), start()] }, bios: [{ f: 'gb_bios.bin', d: 'Game Boy boot ROM' }, { f: 'gbc_bios.bin', d: 'Game Boy Color boot ROM' }] },
  { id: 'gba', name: 'GBA', full: 'Game Boy Advance', short: 'GBA', core: 'gba', color: SKY, ext: ['gba', 'agb', 'zip'], aspect: 3 / 2,
    pad: { left: ['dpad'], face: TWO('B', 'A', SKY, SKY), shoulders: [{ i: 10, t: 'L' }, { i: 11, t: 'R' }], center: [sel(), start()] }, bios: [{ f: 'gba_bios.bin', d: 'GBA BIOS' }] },
  { id: 'nds', name: 'DS', full: 'Nintendo DS', short: 'DS', core: 'nds', color: '#e0e4ea', ext: ['nds', 'zip'], cores: [['nds', 'melonDS'], ['desmume', 'DeSmuME'], ['desmume2015', 'DeSmuME 2015']], aspect: 2 / 3, note: 'Tap the lower screen to touch',
    pad: { left: ['dpad'], face: DIAMOND({ i: 9, t: 'X' }, { i: 1, t: 'Y' }, { i: 8, t: 'A' }, { i: 0, t: 'B' }), shoulders: [{ i: 10, t: 'L' }, { i: 11, t: 'R' }], center: [sel(), start()] },
    bios: [{ f: 'bios7.bin', d: 'ARM7 BIOS' }, { f: 'bios9.bin', d: 'ARM9 BIOS' }, { f: 'firmware.bin', d: 'DS firmware' }] },
  { id: 'segaMD', name: 'Genesis', full: 'Sega Genesis / Mega Drive', short: 'MD', core: 'segaMD', color: SUN, ext: ['md', 'gen', 'smd', 'bin', 'zip'], cores: [['segaMD', 'Genesis Plus GX'], ['picodrive', 'PicoDrive']], aspect: 4 / 3, native: true,
    pad: { left: ['dpad'], face: SIXROW([{ i: 1, t: 'A' }, { i: 0, t: 'B' }, { i: 8, t: 'C' }], [{ i: 10, t: 'X' }, { i: 9, t: 'Y' }, { i: 11, t: 'Z' }]), center: [{ i: 2, t: 'Mode' }, start()] } },
  { id: 'segaMS', name: 'Master System', full: 'Sega Master System', short: 'SMS', core: 'segaMS', color: '#ff9a7a', ext: ['sms', 'sg', 'zip'], cores: [['segaMS', 'SMS Plus'], ['genesis_plus_gx', 'Genesis Plus GX'], ['picodrive', 'PicoDrive']], aspect: 4 / 3,
    pad: { left: ['dpad'], face: TWO('1', '2', GREY, GREY), center: [start('Pause')] } },
  { id: 'segaGG', name: 'Game Gear', full: 'Sega Game Gear', short: 'GG', core: 'segaGG', color: '#9ad0ff', ext: ['gg', 'zip'], aspect: 10 / 9,
    pad: { left: ['dpad'], face: TWO('1', '2', SKY, SKY), center: [start()] } },
  { id: 'segaCD', name: 'Sega CD', full: 'Sega CD / Mega-CD', short: 'SCD', core: 'segaCD', color: '#ffd77a', ext: ['cue', 'chd', 'iso', 'bin', 'zip'], cores: [['segaCD', 'Genesis Plus GX'], ['picodrive', 'PicoDrive']], aspect: 4 / 3,
    pad: { left: ['dpad'], face: SIXROW([{ i: 1, t: 'A' }, { i: 0, t: 'B' }, { i: 8, t: 'C' }], [{ i: 10, t: 'X' }, { i: 9, t: 'Y' }, { i: 11, t: 'Z' }]), center: [{ i: 2, t: 'Mode' }, start()] },
    bios: [{ f: 'bios_CD_U.bin', d: 'US BIOS', req: true }, { f: 'bios_CD_E.bin', d: 'Europe BIOS' }, { f: 'bios_CD_J.bin', d: 'Japan BIOS' }] },
  { id: 'sega32x', name: '32X', full: 'Sega 32X', short: '32X', core: 'sega32x', color: '#ffb05e', ext: ['32x', 'zip'], aspect: 4 / 3,
    pad: { left: ['dpad'], face: SIXROW([{ i: 1, t: 'A' }, { i: 0, t: 'B' }, { i: 8, t: 'C' }], [{ i: 10, t: 'X' }, { i: 9, t: 'Y' }, { i: 11, t: 'Z' }]), center: [{ i: 2, t: 'Mode' }, start()] } },
  { id: 'segaSaturn', name: 'Saturn', full: 'Sega Saturn', short: 'SAT', core: 'segaSaturn', color: '#a8b4ff', ext: ['cue', 'chd', 'iso', 'zip'], aspect: 4 / 3, note: 'Needs a recent phone or PC',
    pad: { left: ['dpad'], face: SIXROW([{ i: 1, t: 'A' }, { i: 0, t: 'B' }, { i: 8, t: 'C' }], [{ i: 9, t: 'X' }, { i: 10, t: 'Y' }, { i: 11, t: 'Z' }]), shoulders: [{ i: 12, t: 'L' }, { i: 13, t: 'R' }], center: [start()] },
    bios: [{ f: 'saturn_bios.bin', d: 'Saturn BIOS' }] },
  { id: 'psx', name: 'PlayStation', full: 'PlayStation (PS1)', short: 'PS1', core: 'psx', color: '#b9c3d6', ext: ['cue', 'chd', 'pbp', 'iso', 'img', 'bin', 'm3u', 'zip'], cores: [['psx', 'PCSX ReARMed'], ['mednafen_psx_hw', 'Beetle PSX HW (sharper 3D)']], aspect: 4 / 3,
    note: 'Works without a BIOS. Add yours for best results',
    pad: { left: ['dpad'], face: DIAMOND({ i: 9, t: '△' }, { i: 1, t: '□' }, { i: 8, t: '○' }, { i: 0, t: '✕' }), shoulders: [{ i: 12, t: 'L2' }, { i: 10, t: 'L1' }, { i: 11, t: 'R1' }, { i: 13, t: 'R2' }], center: [sel(), start()] },
    bios: [{ f: 'scph5501.bin', d: 'US BIOS' }, { f: 'scph5500.bin', d: 'Japan BIOS' }, { f: 'scph5502.bin', d: 'Europe BIOS' }] },
  { id: 'psp', name: 'PSP', full: 'PlayStation Portable', short: 'PSP', core: 'psp', color: '#d0d6e2', ext: ['iso', 'cso', 'pbp', 'chd', 'zip'], aspect: 16 / 9, threads: true, note: 'Windows app only for now', os: { core: 'ppsspp' },
    pad: { left: ['stick', 'dpad'], face: DIAMOND({ i: 9, t: '△' }, { i: 1, t: '□' }, { i: 8, t: '○' }, { i: 0, t: '✕' }), shoulders: [{ i: 10, t: 'L' }, { i: 11, t: 'R' }], center: [sel(), start()] } },
  { id: 'pce', name: 'TurboGrafx-16', full: 'TurboGrafx-16 / PC Engine', short: 'PCE', core: 'pce', color: '#ff8f6b', ext: ['pce', 'sgx', 'cue', 'chd', 'zip'], aspect: 4 / 3,
    pad: { left: ['dpad'], face: TWO('II', 'I', GREY, GREY), center: [sel(), start('Run')] }, bios: [{ f: 'syscard3.pce', d: 'CD System Card 3 (CD games only)' }] },
  { id: 'ngp', name: 'Neo Geo Pocket', full: 'Neo Geo Pocket / Color', short: 'NGP', core: 'ngp', color: '#7fe0d0', ext: ['ngp', 'ngc', 'zip'], aspect: 20 / 19,
    pad: { left: ['dpad'], face: [b(0, 'A', 0, 0.42, GREY), b(8, 'B', 1, 0, GREY)], center: [start('Option')] } },
  { id: 'vb', name: 'Virtual Boy', full: 'Virtual Boy', short: 'VB', core: 'vb', color: '#ff5a5a', ext: ['vb', 'vboy', 'zip'], aspect: 384 / 224,
    pad: { left: ['dpad'], face: [b(0, 'B', 0, 1.25, CORAL), b(8, 'A', 1, 0.9, CORAL), ...SMALL4(19, 18, 17, 16, GREY).map((x) => ({ ...x, x: x.x + 0.1, y: x.y - 0.6 }))],
      shoulders: [{ i: 10, t: 'L' }, { i: 11, t: 'R' }], center: [sel(), start()] } },
  { id: 'lynx', name: 'Lynx', full: 'Atari Lynx', short: 'LNX', core: 'lynx', color: '#ffcf5a', ext: ['lnx', 'zip'], aspect: 160 / 102,
    pad: { left: ['dpad'], face: TWO('B', 'A', GREY, GREY), shoulders: [{ i: 10, t: 'Opt 1' }, { i: 11, t: 'Opt 2' }], center: [start('Pause')] },
    bios: [{ f: 'lynxboot.img', d: 'Lynx boot ROM', req: true }] },
  { id: 'ws', name: 'WonderSwan', full: 'WonderSwan / Color', short: 'WS', core: 'ws', color: '#9fe0ff', ext: ['ws', 'wsc', 'zip'], aspect: 224 / 144,
    pad: { left: ['dpad'], face: [b(0, 'B', 0, 1.3, GREY), b(8, 'A', 1, 1.05, GREY), ...SMALL4(13, 12, 10, 11, SKY).map((x) => ({ ...x, x: x.x + 0.1, y: x.y - 0.55 }))], center: [start()] } },
  { id: 'atari2600', name: 'Atari 2600', full: 'Atari 2600', short: '2600', core: 'atari2600', color: '#e8a46b', ext: ['a26', 'bin', 'zip'], aspect: 4 / 3,
    pad: { left: ['dpad'], face: [b(0, 'Fire', 0, 0, CORAL, 1.15)], center: [sel(), start('Reset')] } },
  { id: 'atari7800', name: 'Atari 7800', full: 'Atari 7800', short: '7800', core: 'atari7800', color: '#d9a36f', ext: ['a78', 'bin', 'zip'], aspect: 4 / 3,
    pad: { left: ['dpad'], face: TWO('1', '2', GREY, GREY), center: [sel(), start('Pause'), { i: 9, t: 'Reset' }] }, bios: [{ f: '7800 BIOS (U).rom', d: '7800 BIOS' }] },
  { id: 'jaguar', name: 'Jaguar', full: 'Atari Jaguar', short: 'JAG', core: 'jaguar', color: '#ff7a7a', ext: ['j64', 'jag', 'zip'], aspect: 4 / 3,
    pad: { left: ['dpad'], face: [b(8, 'A', 0, 0.8, GREY), b(0, 'B', 1, 0.4, GREY), b(1, 'C', 2, 0, GREY)], center: [{ i: 2, t: 'Pause' }, start('Option')] } },
  { id: '3do', name: '3DO', full: '3DO Interactive Multiplayer', short: '3DO', core: '3do', color: '#c3c8d4', ext: ['iso', 'cue', 'chd', 'zip'], aspect: 4 / 3,
    pad: { left: ['dpad'], face: [b(1, 'A', 0, 0.8, GREY), b(0, 'B', 1, 0.4, GREY), b(8, 'C', 2, 0, GREY)], shoulders: [{ i: 10, t: 'L' }, { i: 11, t: 'R' }], center: [{ i: 2, t: 'Stop' }, { i: 3, t: 'Play' }] },
    bios: [{ f: 'panafz10.bin', d: '3DO BIOS', req: true }] },
  { id: 'arcade', name: 'Arcade', full: 'Arcade (FinalBurn Neo and MAME 2003-Plus)', short: 'ARC', core: 'arcade', color: '#ffe066', ext: ['zip', '7z'], aspect: 4 / 3,
    note: 'Keep each zip named after its game (for example ssprint.zip). Games start on FinalBurn Neo and move to MAME 2003-Plus by themselves if they don’t run there; you can also pick the emulator under Your games',
    cores: ARCADE_CORES, pad: ARCADE_PAD },
  { id: 'atari5200', name: 'Atari 5200', full: 'Atari 5200', short: '5200', core: 'atari5200', color: '#d6b38a', ext: ['a52', 'bin', 'zip'], aspect: 4 / 3,
    pad: { left: ['stick', 'dpad'], face: TWO('2', '1', SUN, CORAL), center: [sel('Pause'), start()] },
    bios: [{ f: '5200.rom', d: 'Atari 5200 BIOS', req: true }] },
  { id: 'coleco', name: 'ColecoVision', full: 'ColecoVision', short: 'CV', core: 'coleco', color: '#8fb0ff', ext: ['col', 'cv', 'rom', 'bin', 'zip'], aspect: 4 / 3,
    pad: { left: ['dpad'], face: TWO('R', 'L', CORAL, SUN), center: [sel('*'), start('#')] },
    bios: [{ f: 'colecovision.rom', d: 'ColecoVision BIOS', req: true }] },
  { id: 'pcfx', name: 'PC-FX', full: 'NEC PC-FX', short: 'PCFX', core: 'pcfx', color: '#c6bcff', ext: ['cue', 'ccd', 'toc', 'chd', 'zip'], aspect: 4 / 3,
    pad: { left: ['dpad'], face: SIXROW([{ i: 0, t: 'I' }, { i: 8, t: 'II' }, { i: 11, t: 'III' }], [{ i: 1, t: 'IV' }, { i: 9, t: 'V' }, { i: 10, t: 'VI' }]), center: [sel(), start('Run')] },
    bios: [{ f: 'pcfx.rom', d: 'PC-FX BIOS', req: true }] },
  { id: 'amiga', name: 'Amiga', full: 'Commodore Amiga', short: 'AMI', core: 'amiga', color: '#ffa477', ext: ['adf', 'adz', 'dms', 'fdi', 'ipf', 'hdf', 'hdz', 'lha', 'm3u', 'zip'], aspect: 4 / 3, keyboard: true,
    note: 'Without a Kickstart file it uses a free built-in replacement, which runs most but not all games',
    pad: JOY(), bios: [{ f: 'kick34005.A500', d: 'Kickstart 1.3, for Amiga 500 games' }, { f: 'kick40068.A1200', d: 'Kickstart 3.1, for Amiga 1200 games' }] },
  { id: 'c64', name: 'Commodore 64', full: 'Commodore 64', short: 'C64', core: 'c64', color: '#a9a4ff', ext: VICE_EXT, aspect: 4 / 3, keyboard: true, pad: JOY() },
  { id: 'c128', name: 'Commodore 128', full: 'Commodore 128', short: 'C128', core: 'c128', color: '#9c9ad6', ext: VICE_EXT, aspect: 4 / 3, keyboard: true, pad: JOY() },
  { id: 'vic20', name: 'VIC-20', full: 'Commodore VIC-20', short: 'VIC', core: 'vic20', color: '#e6c47a', ext: ['d64', 'prg', 'tap', 'crt', '20', '40', '60', 'a0', 'b0', 'm3u', 'zip'], aspect: 4 / 3, keyboard: true, pad: JOY() },
  { id: 'plus4', name: 'Plus/4', full: 'Commodore Plus/4 and 16', short: '+4', core: 'plus4', color: '#b8c0cc', ext: ['d64', 'prg', 'tap', 'crt', 'm3u', 'zip'], aspect: 4 / 3, keyboard: true, pad: JOY() },
  { id: 'pet', name: 'PET', full: 'Commodore PET', short: 'PET', core: 'pet', color: '#9fd6a0', ext: ['d64', 'prg', 'tap', 'm3u', 'zip'], aspect: 4 / 3, keyboard: true, pad: JOY() },
  { id: 'dos', name: 'DOS', full: 'MS-DOS PC', short: 'DOS', core: 'dos', color: '#8f9bb0', ext: ['zip', 'dosz', 'exe', 'com', 'bat', 'iso', 'cue', 'img', 'ima', 'vhd', 'm3u'], aspect: 4 / 3,
    threads: true, keyboard: true, note: 'Windows app only for now: its emulator needs multi-threading',
    pad: { left: ['stick', 'dpad'], face: DIAMOND({ i: 9, t: 'X' }, { i: 1, t: 'Y' }, { i: 8, t: 'A' }, { i: 0, t: 'B' }), shoulders: [{ i: 10, t: 'L' }, { i: 11, t: 'R' }], center: [sel(), start()] } },
];

// Android: emulator apps on the phone that some systems hand their games to (android-src/ExternalPlayPlugin.java).
// yuzu-based Switch emulators take a game through the NFC intent their game screen listens for, as frontends like ES-DE do.
const YUZU_LIKE = (name, pkg) => ({ name, package: pkg, action: 'android.nfc.action.TECH_DISCOVERED' });
const SWITCH_APPS = { app: 'Citron', targets: [YUZU_LIKE('Citron', 'org.citron.citron_emu'), { name: 'Citron', package: 'org.citron.citron_emu', action: 'android.intent.action.VIEW' },
  YUZU_LIKE('Eden', 'dev.eden.eden_emulator'), YUZU_LIKE('Sudachi', 'org.sudachi.sudachi_emu'), YUZU_LIKE('yuzu', 'org.yuzu.yuzu_emu')] };
const DOLPHIN = { app: 'Dolphin', site: 'https://dolphin-emu.org/download/', targets: [{ name: 'Dolphin', package: 'org.dolphinemu.dolphinemu',
  activity: 'org.dolphinemu.dolphinemu.ui.main.MainActivity', action: 'android.intent.action.MAIN', category: 'android.intent.category.LAUNCHER', extra: 'AutoStartFile' }] };

// SA LINK OS: emulators built into the Android app (android-src/salinkos). `core` names the emulator in the
// app's assets/os/cores.json, `bios(name)` says where a system file from Setup goes in its system folder,
// and `hle` lists settings that let it run without a missing BIOS.
const GC_REGION = (n) => (/(^|[^a-z])(eur|pal)([^a-z]|$)/i.test(n) ? 'EUR' : /(^|[^a-z])(jap|jpn|jp|ntsc-?j)([^a-z]|$)/i.test(n) ? 'JAP' : 'USA');
// Dolphin keeps its CPU and GPU threads in step: fewer random freezes and garbled graphics on phones
const OS_DOLPHIN = { core: 'dolphin', options: ['dolphin_sync_gpu=enabled'], bios: (n) => (/(^|\/)ipl\.bin$/i.test(n) ? `dolphin-emu/Sys/GC/${GC_REGION(n)}/IPL.bin` : null) };

// Systems people can add from the console manager. They have no emulator in SA LINK STATION yet:
// you can set them up, import games and system files, and they'll be ready when a core is wired in
// (set `core` to an EmulatorJS core name or connect another runtime in play.js).
const EXTRA = [
  { id: 'gamecube', name: 'GameCube', full: 'Nintendo GameCube', short: 'GCN', color: '#a89bff', ext: ['iso', 'gcm', 'rvz', 'ciso', 'gcz', 'dol', 'elf'], aspect: 4 / 3, soon: true, external: DOLPHIN, os: OS_DOLPHIN,
    pad: { left: ['stick', 'dpad'], face: [b(8, 'A', 0.7, 0.9, MINT, 1.3), b(0, 'B', -0.35, 1.45, CORAL, 0.8), b(9, 'X', 1.75, 0.55, GREY, 0.8), b(1, 'Y', 0.55, -0.25, GREY, 0.8)],
      shoulders: [{ i: 12, t: 'L' }, { i: 11, t: 'Z' }, { i: 13, t: 'R' }], center: [start()] },
    bios: [{ f: 'IPL.bin', d: 'Boot menu from your console (2 MB). A zip or rar with USA, EUR and JAP copies works too', type: 'BIOS', size: 2097152 }] },
  { id: 'wii', name: 'Wii', full: 'Nintendo Wii', short: 'WII', color: '#dfe6ee', ext: ['iso', 'wbfs', 'rvz', 'wad', 'dol', 'elf'], aspect: 16 / 9, soon: true, external: DOLPHIN, os: { core: 'dolphin', options: ['dolphin_sync_gpu=enabled'] },
    pad: { left: ['stick', 'dpad'], face: DIAMOND({ i: 9, t: 'x' }, { i: 1, t: 'y' }, { i: 8, t: 'a' }, { i: 0, t: 'b' }), shoulders: [{ i: 12, t: 'ZL' }, { i: 10, t: 'L' }, { i: 11, t: 'R' }, { i: 13, t: 'ZR' }], center: [sel('−'), { i: 14, t: 'Home' }, start('+')] },
    bios: [{ f: 'NAND backup folder', d: 'System menu and saves from your console', type: 'Firmware', folder: true }] },
  { id: 'wiiu', name: 'Wii U', full: 'Nintendo Wii U', short: 'WIIU', color: '#7fd0ff', ext: ['wua', 'wud', 'wux', 'rpx', 'iso'], aspect: 16 / 9, soon: true,
    pad: { left: ['stick', 'dpad'], face: DIAMOND({ i: 9, t: 'X' }, { i: 1, t: 'Y' }, { i: 8, t: 'A' }, { i: 0, t: 'B' }), shoulders: [{ i: 12, t: 'ZL' }, { i: 10, t: 'L' }, { i: 11, t: 'R' }, { i: 13, t: 'ZR' }], center: [sel('−'), start('+')] },
    bios: [{ f: 'keys.txt', d: 'Disc keys for .wud and .wux files', type: 'Keys' }, { f: 'otp.bin', d: 'From your console', type: 'Keys' }, { f: 'seeprom.bin', d: 'From your console', type: 'Keys' }] },
  { id: 'switch', name: 'Switch', full: 'Nintendo Switch', short: 'NSW', color: '#ff6b6b', ext: ['nsp', 'xci', 'nca', 'nro', 'nso'], aspect: 16 / 9, soon: true, external: SWITCH_APPS,
    pad: { left: ['stick', 'dpad'], face: DIAMOND({ i: 9, t: 'X' }, { i: 1, t: 'Y' }, { i: 8, t: 'A' }, { i: 0, t: 'B' }), shoulders: [{ i: 12, t: 'ZL' }, { i: 10, t: 'L' }, { i: 11, t: 'R' }, { i: 13, t: 'ZR' }], center: [sel('−'), start('+')] },
    bios: [{ f: 'prod.keys', d: 'From your own console', type: 'Keys', req: true }, { f: 'title.keys', d: 'From your own console', type: 'Keys' },
      { f: 'Firmware folder', d: 'System firmware from your console', type: 'Firmware', folder: true }] },
  { id: 'ps2', name: 'PlayStation 2', full: 'PlayStation 2', short: 'PS2', color: '#8fa6d8', ext: ['iso', 'chd', 'cso', 'bin', 'cue', 'gz'], aspect: 4 / 3, soon: true,
    pad: { left: ['dpad', 'stick'], face: DIAMOND({ i: 9, t: '△' }, { i: 1, t: '□' }, { i: 8, t: '○' }, { i: 0, t: '✕' }), shoulders: [{ i: 12, t: 'L2' }, { i: 10, t: 'L1' }, { i: 11, t: 'R1' }, { i: 13, t: 'R2' }], center: [sel(), start()] },
    bios: [{ f: 'PS2 BIOS', d: 'The .bin BIOS file from your console (any name)', type: 'BIOS', req: true, any: true }] },
  { id: 'ps3', name: 'PlayStation 3', full: 'PlayStation 3', short: 'PS3', color: '#c3c9d6', ext: ['pkg', 'iso', 'rap', 'edat'], aspect: 16 / 9, soon: true,
    pad: { left: ['dpad', 'stick'], face: DIAMOND({ i: 9, t: '△' }, { i: 1, t: '□' }, { i: 8, t: '○' }, { i: 0, t: '✕' }), shoulders: [{ i: 12, t: 'L2' }, { i: 10, t: 'L1' }, { i: 11, t: 'R1' }, { i: 13, t: 'R2' }], center: [sel(), start()] },
    bios: [{ f: 'PS3UPDAT.PUP', d: 'System firmware file', type: 'Firmware', req: true }, { f: 'License files (.rap)', d: 'For digital games you own', type: 'Keys', any: true }] },
  { id: 'dreamcast', name: 'Dreamcast', full: 'Sega Dreamcast', short: 'DC', color: '#f0a35e', ext: ['cdi', 'gdi', 'chd', 'cue'], aspect: 4 / 3, soon: true,
    os: { core: 'flycast', bios: (n) => (/(^|\/)dc_(boot|flash)\.bin$/i.test(n) ? 'dc/' + n.split('/').pop().toLowerCase() : null), hle: ['reicast_hle_bios=enabled', 'flycast_hle_bios=enabled'] },
    pad: { left: ['stick', 'dpad'], face: DIAMOND({ i: 9, t: 'Y' }, { i: 1, t: 'X' }, { i: 8, t: 'B' }, { i: 0, t: 'A' }, [SUN, SKY, CORAL, MINT]), shoulders: [{ i: 12, t: 'L' }, { i: 13, t: 'R' }], center: [start()] },
    bios: [{ f: 'dc_boot.bin', d: 'Dreamcast BIOS', type: 'BIOS', req: true }, { f: 'dc_flash.bin', d: 'Dreamcast flash', type: 'BIOS' }] },
  { id: '3ds', name: '3DS', full: 'Nintendo 3DS', short: '3DS', color: '#ff8a8a', ext: ['3ds', 'cci', 'cxi', 'cia'], aspect: 5 / 6, soon: true,
    pad: { left: ['stick', 'dpad'], face: DIAMOND({ i: 9, t: 'X' }, { i: 1, t: 'Y' }, { i: 8, t: 'A' }, { i: 0, t: 'B' }), shoulders: [{ i: 12, t: 'ZL' }, { i: 10, t: 'L' }, { i: 11, t: 'R' }, { i: 13, t: 'ZR' }], center: [sel(), start()] },
    bios: [{ f: 'aes_keys.txt', d: 'Only for encrypted games', type: 'Keys' }] },
  { id: 'xbox', name: 'Xbox', full: 'Original Xbox', short: 'XBX', color: '#8fd46b', ext: ['iso', 'xiso'], aspect: 4 / 3, soon: true,
    pad: { left: ['stick', 'dpad'], face: DIAMOND({ i: 9, t: 'Y' }, { i: 1, t: 'X' }, { i: 8, t: 'B' }, { i: 0, t: 'A' }, [SUN, SKY, CORAL, LIME]), shoulders: [{ i: 12, t: 'LT' }, { i: 13, t: 'RT' }], center: [sel('Back'), start()] },
    bios: [{ f: 'mcpx_1.0.bin', d: 'From your console', type: 'BIOS', req: true }, { f: 'Complex_4627.bin', d: 'Console BIOS', type: 'BIOS', req: true }, { f: 'xbox_hdd.qcow2', d: 'Hard drive image', type: 'Firmware' }] },
];
for (const c of EXTRA) c.extra = true;
// SA LINK OS on Android for the older consoles: their games are copied into SA LINK OS's games folder the
// first time they play, and system files from Setup go into its system folder under their own names.
const OS_CORES = { nes: 'salinknes', snes: 'snes9x', n64: 'mupen64plus_next', gb: 'gambatte', gba: 'mgba', segaMD: 'genesis_plus_gx',
  segaMS: 'genesis_plus_gx', segaGG: 'genesis_plus_gx', segaCD: 'genesis_plus_gx', sega32x: 'picodrive', psx: 'pcsx_rearmed',
  pce: 'mednafen_pce_fast', ngp: 'mednafen_ngp', ws: 'mednafen_wswan', vb: 'mednafen_vb', lynx: 'handy', atari2600: 'stella',
  atari7800: 'prosystem', atari5200: 'a5200', coleco: 'gearcoleco' };
for (const c of CONSOLES) if (OS_CORES[c.id] && !c.os) c.os = { core: OS_CORES[c.id], copy: true };
// NES plays on SA LINK OS NES, our own core; FCEUmm stays as the backup (and for Famicom Disk System and UNIF files)
// own: our core, so there's no emulator to pick; gen goes up when it learns to play more games
Object.assign(CONSOLES.find((c) => c.id === 'nes').os, { own: true, gen: 2, alt: { core: 'fceumm', name: 'FCEUmm', ext: ['fds', 'unf', 'unif'] } });
const ALL = [...CONSOLES, ...EXTRA];
for (const c of ALL) for (const f of c.bios || []) f.type = f.type || 'BIOS';
const byId = {}; for (const c of ALL) byId[c.id] = c;
byId.mame = byId.arcade; // build 12 briefly had a separate MAME console; its games now live under Arcade
// which consoles show on the shelf: the standard set plus any the person added, minus any they hid
const shelf = () => {
  const st = (G.SALINK.store && G.SALINK.store.get('shelf', null)) || {};
  const added = st.added || [], hidden = st.hidden || [];
  return ALL.filter((c) => (c.extra ? added.includes(c.id) : !hidden.includes(c.id)));
};
// Physical controllers (PS5, Xbox, Switch and the rest) on this console. A button is named by the spot it
// sits in, as the RetroPad button in that spot: 0 the bottom face button (✕ / A), 8 the right one (○ / B),
// 1 the left one (□ / X), 9 the top one (△ / Y). roles[spot] is the console button it presses; 32 + n is
// button n with turbo (held, it presses again and again). Most consoles keep the spots as they are: a
// SNES pad's buttons sit where a PlayStation's do. Two-button Nintendo-style pads (B left, A right) jump
// with the bottom button: ✕ / A is A, ○ / B is B, □ / X is B with turbo and △ / Y is A with turbo.
// jump and fire: the buttons the computer player (player 2) uses on its own.
function padProfile(con) {
  const pad = (con && con.pad) || {}, face = pad.face || [];
  const has = (i, t) => face.some((b) => b.i === i && (t == null || b.t === t));
  const roles = Array.from({ length: 16 }, (_, i) => i);
  const nesStyle = has(0, 'B') && has(8, 'A') && !has(1) && !has(9);
  let jump = 0, fire = 1;
  if (nesStyle) { roles[0] = 8; roles[8] = 0; roles[1] = 32; roles[9] = 40; jump = 8; fire = 0; }
  else if (face.length === 2 || has(8, 'C')) { jump = 8; fire = 0; }
  if (con && con.keyboard) { jump = 4; fire = 0; }
  // the left stick works the d-pad too, except where the console's own controller had sticks
  const sticks = (pad.left || []).includes('stick') || ['psx', 'psp', 'n64', 'segaSaturn'].includes(con && con.id);
  return { roles, stickDpad: !sticks, jump, fire, nesStyle };
}

G.SALINK = Object.assign(G.SALINK || {}, { CONSOLES, EXTRA, ALL_CONSOLES: ALL, shelfConsoles: shelf, consoleById: (id) => byId[id], padProfile });
})(typeof window !== 'undefined' ? window : globalThis);
