// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION — physical controllers in the web and Windows player.
// The browser's Gamepad API, read here instead of by EmulatorJS, so controllers work the way they do in the
// Android app:
//  - every controller is its own player, given out in the order they're first pressed, so an Xbox and a
//    PlayStation controller play players 1 and 2 whichever connected first; one controller never plays
//    two players (Steam's copy of a controller, pressed at the very same moment, is recognised and ignored);
//  - buttons go by where they sit, then per console (consoles.js padProfile: on NES-style pads the bottom
//    button jumps, the left one fires with turbo); PlayStation pads the browser has no layout for are read
//    in their own button order, with the D-pad from its hat;
//  - the left stick works the D-pad on consoles without sticks;
//  - every tap reaches the game: a press stays down until the game has run a frame with it;
//  - the computer can play player 2 (it follows the first player; see android-src/salinkos/cpp/ai.c for
//    the full version, which can also read the game's memory).
(function (G) {
'use strict';
const S = () => G.SALINK;
// standard layout (Xbox, and PlayStation pads the browser knows): button -> spot (RetroPad button there)
const STD = [0, 8, 1, 9, 10, 11, 12, 13, 2, 3, 14, 15, 4, 5, 6, 7];
// PlayStation pads without the standard layout: □ ✕ ○ △ L1 R1 L2 R2 Share Options L3 R3
const SONY_RAW = [1, 0, 8, 9, 10, 11, 12, 13, 2, 3, 14, 15];
const HAT = [[4], [4, 7], [7], [5, 7], [5], [5, 6], [6], [4, 6]]; // up, up-right, ... up-left
const TURBO = 32, PLAYERS = 4, BIT = (n) => 1 << n;
const START = 3, SELECT = 2, LEFT = 6, RIGHT = 7;

function shortName(id) {
  const s = String(id || '');
  if (/xinput|xbox/i.test(s)) return 'Xbox controller';
  if (/054c|dualsense|dualshock|playstation/i.test(s)) return 'PlayStation controller';
  if (/057e|switch|joy-con|pro controller/i.test(s)) return 'Switch controller';
  return s.replace(/\s*\(.*$/, '') || 'Controller';
}

// the computer as player 2: does what the first player did a moment ago, stands still now and then, and
// fires in its own rhythm while the first player fires. Never Start or Select, except join().
class Buddy {
  constructor(jump, fire) {
    this.jump = jump; this.fire = fire; this.hist = new Array(64).fill(0); this.t = 0;
    this.fireSeen = 1e5; this.firePhase = 0; this.firePeriod = 10; this.pause = 0; this.nextPause = 240; this.joinLeft = 0; this.rng = 0x9e3779b9;
  }
  rnd() { let x = this.rng; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.rng = x >>> 0; return this.rng; }
  join() { this.joinLeft = 6; }
  step(p1) {
    this.t++;
    this.hist[this.t % 64] = p1;
    if (p1 & BIT(this.fire)) this.fireSeen = 0; else this.fireSeen++;
    const past = this.hist[(this.t + 64 - 10) % 64];
    let out = past & ~(BIT(START) | BIT(SELECT));
    if (this.pause > 0) { this.pause--; out &= ~(BIT(LEFT) | BIT(RIGHT) | BIT(this.jump)); }
    else if (--this.nextPause <= 0 && (p1 & (BIT(LEFT) | BIT(RIGHT)))) { this.pause = 10 + this.rnd() % 12; this.nextPause = 300 + this.rnd() % 240; }
    if (!(out & BIT(this.fire)) && this.fireSeen < 150) {
      if (++this.firePhase >= this.firePeriod) { this.firePhase = 0; this.firePeriod = 8 + this.rnd() % 7; }
      if (this.firePhase < 3) out |= BIT(this.fire);
    }
    if (this.joinLeft > 0) { this.joinLeft--; out = BIT(START); }
    return out;
  }
}

class WebPads {
  // o.con: the console; o.send(player, id, value): to the game; o.frame(): frames the game has run (or null);
  // o.onEvent(type, detail): 'joined' | 'left' | 'twin' | 'ai-off'
  constructor(o) {
    this.o = o; this.pads = new Map();
    const prof = S().padProfile ? S().padProfile(o.con) : { roles: Array.from({ length: 16 }, (_, i) => i), stickDpad: true, jump: 0, fire: 1 };
    this.prof = prof; this.roles = prof.roles;
    // a remap made under Controls > Game controller (RetroPad id -> standard button) still wins
    this.custom = new Map();
    try { const m = S().store.get('padmap', {}) || {}; for (const id in m) this.custom.set(+m[id], +id); } catch (e) { /* none */ }
    this.sent = Array.from({ length: PLAYERS }, () => new Map());
    this.downAt = Array.from({ length: PLAYERS }, () => new Map()); // press -> frame (or time) it started
    this.observed = 0; // the first player's buttons, from every source (touch, keyboard, controllers)
    this.ai = null; this.aiPlayer = 1; this.aiFrame = null; this.aiOut = 0;
    this.timer = null; this.raf = 0;
  }
  start() {
    if (this.timer) return;
    const loop = () => { this.poll(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
    this.timer = setInterval(() => this.poll(), 4); // between screen refreshes too, so short taps aren't missed
  }
  stop() { clearInterval(this.timer); cancelAnimationFrame(this.raf); this.timer = null; this.releaseAll(); }
  observe(player, id, value) {
    if (player !== 0 || id < 0 || id >= 16) return;
    if (value) this.observed |= BIT(id); else this.observed &= ~BIT(id);
  }
  list() { return [...this.pads.values()].filter((p) => p.player >= 0 && !p.dup).map((p) => ({ name: p.name, player: p.player + 1 })); }
  freePlayer() {
    const used = new Set([...this.pads.values()].filter((p) => p.player >= 0 && !p.dup).map((p) => p.player));
    for (let i = 0; i < PLAYERS; i++) if (!used.has(i)) return i;
    return 0;
  }
  swap() {
    for (const p of this.pads.values()) if (!p.dup) { if (p.player === 0) p.player = 1; else if (p.player === 1) p.player = 0; }
    if (this.ai && [...this.pads.values()].some((p) => !p.dup && p.player === this.aiPlayer)) this.setAi(false, 'joined');
    this.poll();
  }
  setAi(on, why) {
    if (on) {
      if ([...this.pads.values()].some((p) => !p.dup && p.player === this.aiPlayer)) return false;
      this.ai = new Buddy(this.prof.jump, this.prof.fire); this.aiFrame = null; this.aiOut = 0;
      return true;
    }
    const was = !!this.ai;
    this.ai = null; this.aiOut = 0; this.flushPlayer(this.aiPlayer, new Map(), this.frameNow(), performance.now());
    if (was && why && this.o.onEvent) this.o.onEvent('ai-off', { why });
    return true;
  }
  aiJoin() { if (this.ai) this.ai.join(); }
  frameNow() { try { const f = this.o.frame && this.o.frame(); return typeof f === 'number' && f >= 0 ? f : null; } catch (e) { return null; } }

  // one controller's buttons and sticks, as console buttons (target -> value)
  read(gp, p) {
    const out = new Map(), add = (t, v) => { if (t == null || t < 0) return; out.set(t, Math.max(out.get(t) || 0, v)); };
    const std = gp.mapping === 'standard', sony = !std && /054c|dualsense|dualshock|wireless controller/i.test(gp.id);
    const order = std ? STD : sony ? SONY_RAW : STD;
    const b = gp.buttons || [];
    for (let i = 0; i < b.length && i < order.length; i++) {
      const x = b[i], on = typeof x === 'object' ? (x.pressed || x.value > 0.5) : x > 0.5;
      if (!on) continue;
      add(std && this.custom.has(i) ? this.custom.get(i) : this.roles[order[i]], 1);
    }
    const ax = gp.axes || [];
    if (!std && ax.length > 9) { // the D-pad as a hat switch on one axis
      const v = ax[9];
      if (v >= -1.05 && v <= 1.05) for (const s of HAT[Math.round((v + 1) * 3.5)] || []) add(this.roles[s], 1);
    }
    const lx = ax[0] || 0, ly = ax[1] || 0, rx = ax[2] || 0, ry = ax[3] || 0;
    if (this.prof.stickDpad) {
      // the left stick as a D-pad, with a little hysteresis so it doesn't flicker at the edge
      const sd = p.sd || (p.sd = {});
      const dir = (k, v) => { sd[k] = sd[k] ? v > 0.4 : v > 0.5; return sd[k]; };
      if (dir('r', lx)) add(this.roles[7], 1); if (dir('l', -lx)) add(this.roles[6], 1);
      if (dir('d', ly)) add(this.roles[5], 1); if (dir('u', -ly)) add(this.roles[4], 1);
    } else {
      const dz = (v) => (Math.abs(v) < 0.15 ? 0 : (Math.abs(v) - 0.15) / 0.85);
      if (lx > 0) add(16, dz(lx)); else add(17, dz(lx)); if (ly > 0) add(18, dz(ly)); else add(19, dz(ly));
      if (rx > 0) add(20, dz(rx)); else add(21, dz(rx)); if (ry > 0) add(22, dz(ry)); else add(23, dz(ry));
    }
    return out;
  }
  poll() {
    const now = performance.now(), f = this.frameNow();
    let list = [];
    try { list = navigator.getGamepads ? Array.from(navigator.getGamepads()) : []; } catch (e) { list = []; }
    const seen = new Set();
    for (const gp of list) {
      if (!gp || gp.connected === false) continue;
      const key = gp.index + '|' + gp.id; seen.add(key);
      let p = this.pads.get(key);
      if (!p) { p = { key, name: shortName(gp.id), player: -1, dup: false, want: new Map(), since: 0 }; this.pads.set(key, p); }
      const want = this.read(gp, p);
      const sig = [...want].filter(([, v]) => v > 0.5).map(([t]) => t).sort().join(',');
      p.sig = sig;
      if (p.dup) {
        // a twin that does something its twin doesn't (for a moment) is a controller of its own after all
        const twin = this.pads.get(p.twin);
        if (!twin || twin.sig !== sig) { p.odd = p.odd || now; if (now - p.odd > 120) { p.dup = false; p.player = -1; p.odd = 0; } }
        else p.odd = 0;
        if (p.dup) continue;
      }
      if (p.player < 0) {
        if (!sig) continue; // a resting controller doesn't take a player
        // the same controller seen twice (Steam's virtual pad and the real one) wakes up at the same moment,
        // pressing the same thing as the other
        const twin = [...this.pads.values()].find((o) => o !== p && o.player >= 0 && !o.dup && now - o.since < 60 && o.sig === sig);
        if (twin) { p.dup = true; p.twin = twin.key; if (this.o.onEvent) this.o.onEvent('twin', { name: p.name, of: twin.player + 1 }); continue; }
        p.player = this.freePlayer(); p.since = now;
        if (this.ai && p.player === this.aiPlayer) this.setAi(false, 'joined');
        if (this.o.onEvent) this.o.onEvent('joined', { name: p.name, player: p.player + 1 });
      }
      p.want = want;
    }
    for (const [k, p] of this.pads) if (!seen.has(k)) {
      this.pads.delete(k);
      if (p.player >= 0 && !p.dup && this.o.onEvent) this.o.onEvent('left', { name: p.name, player: p.player + 1 });
    }
    // what each player should be pressing now
    const want = Array.from({ length: PLAYERS }, () => new Map());
    for (const p of this.pads.values()) {
      if (p.player < 0 || p.dup) continue;
      for (const [t, v] of p.want) want[p.player].set(t, Math.max(want[p.player].get(t) || 0, v));
    }
    if (this.ai) {
      // once per frame the game has run (or 60 times a second when that can't be read)
      const tick = f != null ? f : Math.floor(now / (1000 / 60));
      if (this.aiFrame == null) this.aiFrame = tick;
      for (let n = Math.min(tick - this.aiFrame, 4); n > 0; n--) this.aiOut = this.ai.step(this.observed);
      this.aiFrame = tick;
      want[this.aiPlayer] = new Map();
      for (let i = 0; i < 16; i++) if (this.aiOut & BIT(i)) want[this.aiPlayer].set(i, 1);
    }
    for (let n = 0; n < PLAYERS; n++) this.flushPlayer(n, want[n], f, now);
  }
  // turbo, the one-frame minimum for a press, and only changes go to the game
  flushPlayer(n, w, f, now) {
    const sent = this.sent[n], down = this.downAt[n];
    const turboOn = (f != null ? Math.floor(f / 3) : Math.floor(now / 50)) % 2 === 0;
    for (let id = 0; id < 24; id++) {
      let v = w.get(id) || 0;
      if (id < 16 && w.get(TURBO + id) && turboOn) v = 1;
      if (id < 16) {
        const was = sent.get(id) || 0;
        if (v && !was) down.set(id, f != null ? f : now);
        else if (!v && was) {
          const at = down.get(id);
          // let go only once the game has run a frame with it down (a very quick tap still counts)
          if (at != null && (f != null ? f <= at : now - at < 34)) v = 1;
        }
      }
      if ((sent.get(id) || 0) !== v) { sent.set(id, v); try { this.o.send(n, id, id >= 16 ? Math.round(v * 0x7fff) : v ? 1 : 0); } catch (e) { /* game not ready */ } }
    }
  }
  releaseAll() {
    for (let n = 0; n < PLAYERS; n++) for (const [id, v] of this.sent[n]) if (v) { try { this.o.send(n, id, 0); } catch (e) { /* ignore */ } }
    for (const m of this.sent) m.clear();
  }
}

G.SALINK = Object.assign(G.SALINK || {}, { WebPads, padShortName: shortName });
})(typeof window !== 'undefined' ? window : globalThis);
