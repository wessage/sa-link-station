// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION — touch controller
// Layout model: every control is an item placed by its centre as a fraction of the controller area,
// so layouts survive resizes. Items: { k: key, t: 'dpad'|'stick'|'btn', role: 'face'|'shoulder'|'center',
// i: RetroPad id (buttons), label, c: colour, x, y: 0..1, s: size factor }.
// Face buttons sit close together; a touch in the gap between two presses both (run + jump),
// and a thumb can slide from button to button without lifting.
(function (G) {
'use strict';
const BASE = 64; // button diameter in px at scale 1 (bigger than most emulators on purpose)
const PRESETS = {
  standard: { label: 'Standard', scale: 1, stick: 1, gap: 8 },
  large: { label: 'Large', scale: 1.22, stick: 1.18, gap: 10 },
  fighting: { label: 'Fighting', scale: 1.12, stick: 1.08, gap: 3, grid: true },
  compact: { label: 'Compact', scale: 0.8, stick: 0.84, gap: 4 },
};
// look: 'real' draws the console's own controller layout where there is one (skins.js), 'simple' plain buttons
const DEFAULT_OPTS = { preset: 'large', scale: 1.22, stick: 1.18, gap: 10, opacity: 0.85, snap: true, haptics: 'on', grid: false, look: 'real' };
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const DARK = /^#5a5f6b$/i;
// sideways phones and tablets: the screen fills the middle and the controls float over its edges
const OVERLAY_MQ = '(orientation:landscape) and (max-height:540px), (orientation:landscape) and (pointer:coarse)';

// ---------- default layouts ----------
function faceItems(pad, opts) {
  let fb = (pad.face || []).map((f) => ({ ...f }));
  if (opts.grid && fb.length >= 4) { // fighting preset: two tight rows, big buttons
    const big = fb.filter((f) => f.s >= 0.8), small = fb.filter((f) => f.s < 0.8);
    const sorted = big.sort((a, b) => a.y - b.y || a.x - b.x);
    const cols = Math.ceil(sorted.length / 2);
    sorted.forEach((f, n) => { const r = n < cols ? 0 : 1, col = r ? n - cols : n; f.x = col * 1.02 + r * 0.25; f.y = r * 1.02; f.s = 1; });
    small.forEach((f, n) => { f.x = n * 0.75; f.y = -0.95; });
    fb = [...sorted, ...small];
  } else if (opts.grid && fb.length > 1) {
    fb.forEach((f, n) => { f.x = n * 1.04; f.y = (fb.length - 1 - n) * 0.2; f.s = Math.max(f.s, 1); });
  }
  return fb;
}
function defaults(pad, W, H, orient, o) {
  const items = [], m = 14;
  const D = BASE * o.scale, U = D + o.gap;
  const add = (it) => { items.push(it); return it; };
  // face cluster offsets in px around its own centre
  const fb = faceItems(pad, o);
  const xs = fb.map((f) => f.x), ys = fb.map((f) => f.y);
  const mx = (Math.min(...xs) + Math.max(...xs)) / 2, my = (Math.min(...ys) + Math.max(...ys)) / 2;
  const maxS = Math.max(1, ...fb.map((f) => f.s));
  const cw = (Math.max(...xs) - Math.min(...xs)) * U + maxS * D, ch = (Math.max(...ys) - Math.min(...ys)) * U + maxS * D;
  const left = pad.left || ['dpad'];
  const lsz = (k) => (k === 'dpad' ? 2.3 : 2.2) * BASE * o.stick * (left.length > 1 ? 0.78 : 1);
  const lw = Math.max(...left.map(lsz));
  const shoulders = pad.shoulders || [], center = pad.center || [];
  const pillW0 = 1.5 * D * 0.8, pillH = 0.62 * D * 0.9;
  // shoulder pills shrink when a narrow controller can't fit them all across the top
  const nS = (pad.shoulders || []).length;
  const pillW = nS ? Math.min(pillW0, (W - 2 * m - (nS - 1) * 8 - (nS > 2 ? 24 : 0)) / nS) : pillW0, pillS = pillW / pillW0;
  // shrink everything if the two clusters can't fit side by side
  const land = orient === 'landscape';
  const avail = land ? W * 0.62 : W - 3 * m;
  const vAvail = land ? H * 0.62 : H - (shoulders.length ? pillH + m : 0) - (center.length ? 40 + m : 0) - 2 * m;
  const f = Math.min(1, avail / (lw + cw), vAvail / Math.max(ch, left.length > 1 ? lw * 2 : lw));
  const cy = land ? H * 0.64 : (shoulders.length ? (pillH + m * 2) : m) + (H - (shoulders.length ? pillH + m * 2 : m) - (center.length ? 44 + m : m)) / 2;
  // left side
  if (left.length === 1) {
    const r = lsz(left[0]) * f / 2;
    add({ k: left[0], t: left[0], x: (m + r) / W, y: cy / H, s: (left[0] === 'dpad' ? 2.3 : 2.2) * (f) });
  } else {
    left.forEach((k, n) => {
      const r = lsz(k) * f / 2;
      const y = land ? (n ? H * 0.8 : H * 0.42) : (n ? cy + r * 1.05 : cy - r * 1.05);
      add({ k, t: k, x: (m + r + (land && n ? r * 0.6 : 0)) / W, y: y / H, s: (k === 'dpad' ? 2.3 : 2.2) * 0.78 * f });
    });
  }
  // face buttons
  const fcx = W - m - cw * f / 2;
  fb.forEach((b, n) => add({ k: 'f' + n, t: 'btn', role: 'face', i: b.i, label: b.t, c: b.c, x: (fcx + (b.x - mx) * U * f) / W, y: (cy + (b.y - my) * U * f) / H, s: b.s * f }));
  // shoulders across the top corners
  const nl = shoulders.length === 3 ? 2 : Math.ceil(shoulders.length / 2);
  shoulders.forEach((s, n) => {
    const leftSide = n < nl, idx = leftSide ? n : n - nl;
    const sy = m + pillH / 2;
    const sx = leftSide ? m + pillW / 2 + idx * (pillW + 8) : W - m - pillW / 2 - (shoulders.length - 1 - n) * (pillW + 8);
    add({ k: 's' + n, t: 'btn', role: 'shoulder', i: s.i, label: s.t, x: sx / W, y: sy / H, s: pillS });
  });
  // centre buttons along the bottom middle
  const cwid = center.length * 92;
  center.forEach((c, n) => add({ k: 'c' + n, t: 'btn', role: 'center', i: c.i, label: c.t, x: (W / 2 - cwid / 2 + 46 + n * 92) / W, y: (H - m - 18) / H, s: 1 }));
  return items;
}

// the two neighbouring face buttons a touch at x, y is between, if it's in the zone that presses both.
// d: face buttons sorted by distance, n = distance in radii. The zone is the gap between the two buttons
// and the outer edge of each; once both are down it widens a little (no flicker), but a thumb that moves
// onto one button (inside 70% of its radius) lets go of the other at once.
function pairAt(x, y, d, holding) {
  if (!d[1]) return null;
  const A = d[0].r, B = d[1].r, dx = B.cx - A.cx, dy = B.cy - A.cy, dist = Math.hypot(dx, dy);
  if (dist > (A.r + B.r) * 1.9) return null; // not neighbours
  const t = ((x - A.cx) * dx + (y - A.cy) * dy) / (dist * dist);
  const perp = Math.abs((x - A.cx) * dy - (y - A.cy) * dx) / dist;
  const inner = holding ? 0.7 : 0.85, wide = Math.min(A.r, B.r) * (holding ? 0.95 : 0.8);
  return t > 0 && t < 1 && perp < wide && d[0].n > inner && d[1].n > inner ? [A, B] : null;
}

// ---------- storage ----------
const store = () => G.SALINK.store;
function loadOpts(cid) {
  const s = G.SALINK.settings ? G.SALINK.settings() : {};
  const g = Object.assign({}, DEFAULT_OPTS, s.ctl || {});
  return Object.assign(g, store().get('ctlopts:' + cid, {}));
}
const OPT_KEYS = ['preset', 'scale', 'stick', 'gap', 'opacity', 'snap', 'haptics', 'grid', 'look'];
function saveOpts(cid, o0, global) {
  const o = {}; for (const k of OPT_KEYS) if (o0[k] !== undefined) o[k] = o0[k];
  if (global) { const s = G.SALINK.settings(); s.ctl = { ...o }; G.SALINK.saveSettings(s); store().set('ctlopts:' + cid, {}); }
  else store().set('ctlopts:' + cid, { ...o });
}
const layoutKey = (cid, orient) => `layout:${cid}:${orient}`;

class Controller {
  constructor(root, pad, opts, emit) {
    this.root = root; this.pad = pad; this.emit = emit; this.cid = (opts && opts.cid) || 'preview';
    this.o = Object.assign({}, DEFAULT_OPTS, opts || {}); this.ptrs = new Map(); this.state = new Map();
    this.items = null; this.editing = false; this.sel = null;
    root.classList.add('ctl');
    root.addEventListener('pointerdown', (e) => this.down(e), { passive: false });
    root.addEventListener('pointermove', (e) => this.move(e), { passive: false });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) root.addEventListener(t, (e) => this.up(e));
    // Safety nets, so a button can't stay down with no finger on it: a lift the controller didn't see
    // (another layer took it, the finger left the screen's edge) still lets go; when no finger is on the
    // screen at all, everything lets go; and leaving the app lets go too.
    addEventListener('pointerup', (e) => this.up(e), true);
    addEventListener('pointercancel', (e) => this.up(e), true);
    const lifted = (e) => {
      if (!this.ptrs.size) return;
      if (!e.touches.length) { this.release(); return; }
      // fingers still down: keep only the presses a finger is still near
      const near = (p) => Array.from(e.touches).some((t) => Math.hypot(t.clientX - p.x, t.clientY - p.y) < 60);
      let gone = false;
      for (const [id, p] of this.ptrs) if (!near(p)) { this.ptrs.delete(id); gone = true; }
      if (gone) this.apply();
    };
    addEventListener('touchend', lifted, { passive: true, capture: true });
    addEventListener('touchcancel', lifted, { passive: true, capture: true });
    addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.release(); });
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    this.ro = new ResizeObserver(() => this.layoutNow()); this.ro.observe(root);
    this.layoutNow();
  }
  get orient() { return this.o.orient || (matchMedia(OVERLAY_MQ).matches ? 'landscape' : 'portrait'); }
  setOptions(o) { Object.assign(this.o, o); if (!this.custom) this.items = null; this.layoutNow(); }
  setPad(pad, cid) { this.pad = pad; this.cid = cid || this.cid; this.items = null; this.custom = false; this.layoutNow(); }
  layoutNow() {
    const W = this.root.clientWidth, H = this.root.clientHeight;
    if (!W || !H) return;
    const orient = this.orient;
    if (orient !== this.lastOrient) { this.items = null; this.lastOrient = orient; }
    if (!this.items || (!this.custom && !this.editing)) { // a default layout follows the area as it changes
      const saved = this.cid && store() ? store().get(layoutKey(this.cid, orient), null) : null;
      this.custom = !!(saved && saved.length);
      if (this.custom) {
        // a rearranged layout keeps the controller's look (or drops it for Simple buttons)
        const sk = this.skin();
        this.items = saved.map((it) => { const c = { ...it }; if (sk && c.t === 'btn') c.look = sk.look; else delete c.look; return c; });
        this.body = null;
      } else this.makeDefaults(W, H, orient);
    }
    this.render();
  }
  // the console's real controller layout where skins.js has one and the player keeps the real look
  skin() { const S = G.SALINK; return this.o.look !== 'simple' && S.SKINS ? S.SKINS[this.cid] || null : null; }
  makeDefaults(W, H, orient) {
    const sk = this.skin();
    if (sk) { const r = G.SALINK.skinLayout(sk, W, H, orient, this.o, BASE); this.items = r.items; this.body = r.body; }
    else { this.items = defaults(this.pad, W, H, orient, this.o); this.body = null; }
  }
  // back to the factory layout and sizes (not stored until saveLayout)
  resetToDefault() { const keep = { cid: this.o.cid, orient: this.o.orient, onPress: this.o.onPress }; this.o = Object.assign({}, DEFAULT_OPTS, keep); this.custom = false; this.regenerate(); }
  setLook(look) { this.o.look = look; this.custom = false; this.regenerate(); }
  // a custom layout is stored per console and per orientation; a default one clears the stored copy
  saveLayout() { store().set(layoutKey(this.cid, this.orient), this.custom ? this.items : null); }
  // throw away unsaved edits
  reload(o) { this.o = Object.assign({}, DEFAULT_OPTS, o || {}); this.items = null; this.layoutNow(); }
  // ---------- drawing ----------
  render() {
    const root = this.root, o = this.o, W = root.clientWidth, H = root.clientHeight;
    root.textContent = '';
    root.style.setProperty('--op', o.opacity);
    root.classList.toggle('editing', this.editing);
    const look = (this.items.find((it) => it.look) || {}).look;
    for (const c of [...root.classList]) if (c.startsWith('look-')) root.classList.remove(c);
    if (look) root.classList.add('look-' + look);
    if (this.editing && o.snap) root.append(el('div', 'grid'));
    this.els = new Map();
    for (const it of this.items) {
      let e;
      if (it.t === 'dpad') {
        e = el('div', 'dpad'); e.append(el('i', 'arm v'), el('i', 'arm h'));
        for (const k of ['u', 'd', 'l', 'r']) e.append(el('i', 'hl ' + k));
        if (look) for (const k of ['u', 'd', 'l', 'r']) e.append(el('i', 'tri ' + k));
        const d = BASE * o.stick * it.s / 2.3 * 2.3; e.style.width = e.style.height = d + 'px';
      } else if (it.t === 'stick') {
        e = el('div', 'stick'); e.append(el('i', 'knob'));
        const d = BASE * o.stick * it.s; e.style.width = e.style.height = d + 'px';
      } else if (it.role === 'face') {
        const d = BASE * o.scale * it.s;
        e = el('div', 'fb' + (DARK.test(it.c || '') ? ' dark' : ''), it.label);
        e.style.cssText = `width:${d}px;height:${d}px;${it.look ? '' : `background:${it.c || '#5a5f6b'};`}font-size:${Math.round(d * 0.36)}px`;
      } else {
        e = el('div', it.role === 'shoulder' ? 'shb' : 'cb', it.label);
        if (it.w) { // real-layout pills: their own size and slant
          e.style.cssText = `width:${Math.round(it.w)}px;height:${Math.round(it.h)}px;min-width:0;padding:0;font-size:${Math.round(Math.min(15, it.h * 0.45))}px`;
          if (it.rot) e.style.setProperty('--rot', it.rot + 'deg');
        } else {
          const sc = it.s * (it.role === 'shoulder' ? o.scale : Math.min(1.3, o.scale));
          e.style.fontSize = Math.round(14 * Math.min(1.4, sc)) + 'px';
          e.style.minWidth = Math.round((it.role === 'shoulder' ? 76 : 70) * sc) + 'px';
          e.style.height = Math.round((it.role === 'shoulder' ? 40 : 34) * sc) + 'px';
        }
      }
      if (it.look && it.c && it.role === 'face') e.style.setProperty('--bc', it.c);
      e.dataset.k = it.k; if (it.i != null) e.dataset.i = it.i;
      e.style.left = it.x * W + 'px'; e.style.top = it.y * H + 'px';
      e.classList.add('item'); if (this.sel === it.k) e.classList.add('sel');
      if (it.t === 'btn' && this.sub && this.sub[it.i]) e.append(el('small', 'sub', this.sub[it.i]));
      root.append(e); this.els.set(it.k, e);
    }
    this.drawBody();
    const face = this.items.filter((it) => it.role === 'face');
    if (face.length && !this.editing) {
      const r = BASE * o.scale * Math.max(...face.map((f) => f.s)) * 0.75;
      const xs = face.map((f) => f.x * W), ys = face.map((f) => f.y * H);
      const z = el('div', 'zone'), x0 = Math.min(...xs) - r, y0 = Math.min(...ys) - r;
      z.style.cssText = `left:${x0}px;top:${y0}px;width:${Math.max(...xs) + r - x0}px;height:${Math.max(...ys) + r - y0}px`;
      root.prepend(z);
    }
    this.paint();
  }
  // the controller's body under the controls: the default one, or one drawn around a rearranged layout
  drawBody() {
    const S = G.SALINK, sk = this.skin();
    if (!sk || !S.drawSkin) return;
    let body = this.body;
    if (this.custom || !body) {
      const boxes = [];
      for (const it of this.items) {
        const e = this.els.get(it.k); if (!e) continue;
        boxes.push({ it, cx: e.offsetLeft, cy: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight });
      }
      body = S.skinBodyAround(sk, boxes, this.root.clientWidth, this.root.clientHeight, this.orient);
    }
    // each control sits in a socket in the body, so a pressed button goes down into it
    const sockets = [];
    for (const it of this.items) {
      const e = this.els.get(it.k); if (!e) continue;
      const cx = e.offsetLeft, cy = e.offsetTop, w = e.offsetWidth, h = e.offsetHeight;
      if (it.t === 'dpad') sockets.push({ kind: 'cross', cx, cy, s: w });
      else if (it.t === 'btn' && it.role === 'face') sockets.push({ kind: 'circle', cx, cy, r: Math.max(w, h) / 2 });
      else if (it.t === 'btn' && it.role === 'center') sockets.push({ kind: 'pill', cx, cy, w, h, rot: parseFloat(e.style.getPropertyValue('--rot')) || 0 });
    }
    body = Object.assign({}, body, { sockets });
    const old = this.root.querySelector(':scope > svg.body'); if (old) old.remove();
    this.root.prepend(S.drawSkin(body));
  }
  rects() { // centres for hit testing: where each control rests, not where a pressed one has sunk or tilted to
    const out = [], rr = this.root.getBoundingClientRect();
    for (const it of this.items) {
      const e = this.els.get(it.k); if (!e) continue;
      const w = e.offsetWidth, h = e.offsetHeight;
      out.push({ it, cx: rr.left + e.offsetLeft, cy: rr.top + e.offsetTop, r: Math.max(w, h) / 2, w, h, el: e });
    }
    return out;
  }
  // ---------- pointers ----------
  hit(x, y) {
    const rs = this.rects();
    let best = null, bd = Infinity;
    for (const r of rs) {
      const d = Math.hypot(x - r.cx, y - r.cy) / r.r;
      const inside = r.it.t === 'btn' && r.it.role !== 'face' ? Math.abs(x - r.cx) <= r.w / 2 + 8 && Math.abs(y - r.cy) <= r.h / 2 + 8 : d <= 1.15;
      if (inside && d < bd) { bd = d; best = r; }
    }
    if (!best) { // forgiving: near a face button counts, and so does the gap between two of them
      for (const r of rs) if (r.it.role === 'face') { const d = Math.hypot(x - r.cx, y - r.cy) / r.r; if (d <= 1.45 && d < bd) { bd = d; best = r; } }
      if (!best) {
        const d = rs.filter((r) => r.it.role === 'face').map((r) => ({ r, n: Math.hypot(x - r.cx, y - r.cy) / r.r })).sort((a, b) => a.n - b.n);
        const pair = pairAt(x, y, d, false); if (pair) best = pair[0];
      }
    }
    return best;
  }
  down(e) {
    const h = this.hit(e.clientX, e.clientY);
    if (this.editing) {
      if (!h) { this.select(null); return; }
      e.preventDefault();
      try { this.root.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      const rr = this.root.getBoundingClientRect();
      this.drag = { id: e.pointerId, it: h.it, dx: e.clientX - (rr.left + h.it.x * rr.width), dy: e.clientY - (rr.top + h.it.y * rr.height) };
      this.select(h.it.k);
      return;
    }
    if (!h) return;
    e.preventDefault();
    try { this.root.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const p = { kind: h.it.t === 'btn' ? (h.it.role === 'face' ? 'face' : 'btn') : h.it.t, k: h.it.k };
    p.both = false; p.x = e.clientX; p.y = e.clientY;
    p.set = this.eval(p, e.clientX, e.clientY);
    this.ptrs.set(e.pointerId, p); this.apply();
    if (this.o.onFirstTouch) this.o.onFirstTouch();
  }
  move(e) {
    if (this.drag && this.drag.id === e.pointerId) {
      e.preventDefault();
      const rr = this.root.getBoundingClientRect();
      let x = e.clientX - this.drag.dx - rr.left, y = e.clientY - this.drag.dy - rr.top;
      if (this.o.snap) { const g = 12; x = Math.round(x / g) * g; y = Math.round(y / g) * g; }
      this.drag.it.x = Math.min(0.98, Math.max(0.02, x / rr.width)); this.drag.it.y = Math.min(0.98, Math.max(0.02, y / rr.height));
      const el2 = this.els.get(this.drag.it.k); if (el2) { el2.style.left = this.drag.it.x * rr.width + 'px'; el2.style.top = this.drag.it.y * rr.height + 'px'; }
      this.custom = true;
      return;
    }
    const p = this.ptrs.get(e.pointerId); if (!p) return;
    e.preventDefault(); p.x = e.clientX; p.y = e.clientY; p.set = this.eval(p, e.clientX, e.clientY); this.apply();
  }
  up(e) {
    if (this.drag && this.drag.id === e.pointerId) { this.drag = null; this.drawBody(); if (this.onChange) this.onChange(); return; }
    if (this.ptrs.delete(e.pointerId)) this.apply();
  }
  eval(p, x, y) {
    const out = {};
    if (p.kind === 'dpad' || p.kind === 'stick') {
      const e = this.els.get(p.k); if (!e) return out;
      // from where the pad rests: a tilted D-pad's own outline has moved
      const rr = this.root.getBoundingClientRect(), rad = e.offsetWidth / 2;
      const dx = x - (rr.left + e.offsetLeft), dy = y - (rr.top + e.offsetTop);
      if (p.kind === 'dpad') {
        if (Math.hypot(dx, dy) < rad * 0.18) return out;
        const a = Math.atan2(dy, dx) * 180 / Math.PI;
        if (a > -67.5 && a < 67.5) out[7] = 1;
        if (a > 22.5 && a < 157.5) out[5] = 1;
        if (a > 112.5 || a < -112.5) out[6] = 1;
        if (a < -22.5 && a > -157.5) out[4] = 1;
        return out;
      }
      let ax = dx / (rad * 0.8), ay = dy / (rad * 0.8);
      const m = Math.hypot(ax, ay); if (m > 1) { ax /= m; ay /= m; }
      p.kx = ax; p.ky = ay;
      const dz = (v) => Math.abs(v) < 0.18 ? 0 : (Math.abs(v) - 0.18) / 0.82 * Math.sign(v);
      const vx = dz(ax), vy = dz(ay);
      if (vx > 0) out[16] = vx; if (vx < 0) out[17] = -vx; if (vy > 0) out[18] = vy; if (vy < 0) out[19] = -vy;
      return out;
    }
    if (p.kind === 'face') {
      const faces = this.rects().filter((r) => r.it.role === 'face');
      const d = faces.map((r) => ({ r, n: Math.hypot(x - r.cx, y - r.cy) / r.r })).sort((a, b) => a.n - b.n);
      // Two buttons at once (run and jump): a thumb between two neighbouring buttons presses both. The zone
      // runs from the outer quarter of one button across the gap to the outer quarter of the other (on a
      // diamond, the corner between two buttons counts too), and once both are down the thumb has to move
      // well into one button to let go of the other, so a thumb that wobbles doesn't flicker.
      const pair = pairAt(x, y, d, p.both);
      if (pair) { out[pair[0].it.i] = 1; out[pair[1].it.i] = 1; p.both = true; return out; }
      p.both = false;
      if (!d[0] || d[0].n > 1.35) return out;
      out[d[0].r.it.i] = 1;
      return out;
    }
    const h = this.hit(x, y);
    if (h && h.it.t === 'btn') out[h.it.i] = 1;
    return out;
  }
  apply() {
    const next = new Map();
    for (const p of this.ptrs.values()) for (const k in p.set) next.set(+k, Math.max(next.get(+k) || 0, p.set[k]));
    let fresh = false;
    for (const [k, v] of next) if ((this.state.get(k) || 0) !== v) { if (!this.state.get(k)) fresh = true; this.emit(k, v); }
    for (const [k] of this.state) if (!next.has(k)) this.emit(k, 0);
    this.state = next;
    if (fresh) {
      if (this.o.haptics === 'on') { try { navigator.vibrate && navigator.vibrate(8); } catch (e) { /* not allowed */ } }
      if (this.o.onPress) this.o.onPress();
    }
    this.paint();
  }
  release() { this.ptrs.clear(); this.apply(); }
  paint() {
    const s = this.state;
    for (const b of this.root.querySelectorAll('[data-i]')) b.classList.toggle('on', (s.get(+b.dataset.i) || 0) > 0);
    for (const [k, on] of [['u', s.get(4)], ['d', s.get(5)], ['l', s.get(6)], ['r', s.get(7)]]) for (const e of this.root.querySelectorAll('.dpad .hl.' + k)) e.classList.toggle('on', !!on);
    // the D-pad rocks toward the direction held, like the real cross pivoting on its centre
    const tx = (s.get(7) ? 1 : 0) - (s.get(6) ? 1 : 0), ty = (s.get(4) ? 1 : 0) - (s.get(5) ? 1 : 0);
    for (const e of this.root.querySelectorAll('.dpad')) {
      e.style.setProperty('--tx', tx * 11 + 'deg'); e.style.setProperty('--ty', ty * 11 + 'deg');
      e.classList.toggle('tilt', !!(tx || ty)); // pressed fast, springs back level (app.css)
    }
    let sp = null; for (const p of this.ptrs.values()) if (p.kind === 'stick') sp = p;
    for (const k of this.root.querySelectorAll('.stick .knob')) k.style.transform = sp ? `translate(${(sp.kx || 0) * 34}%, ${(sp.ky || 0) * 34}%)` : '';
  }
  // ---------- editor ----------
  // small hint under a button whose action was changed for this game, e.g. "↑" when A presses Up
  setSub(map) { this.sub = map || {}; if (this.items) this.render(); }
  setEditing(on) { this.editing = on; this.sel = null; this.release(); this.render(); }
  select(k) { this.sel = k; for (const [kk, e] of this.els) e.classList.toggle('sel', kk === k); if (this.onSelect) this.onSelect(k ? this.items.find((x) => x.k === k) : null); }
  resizeSelected(f) { const it = this.items.find((x) => x.k === this.sel); if (!it) return; it.s = Math.max(0.3, Math.min(4, f)); this.custom = true; this.render(); }
  applyPreset(name) {
    const p = PRESETS[name]; if (!p) return;
    Object.assign(this.o, { preset: name, scale: p.scale, stick: p.stick, gap: p.gap, grid: !!p.grid });
    this.makeDefaults(this.root.clientWidth, this.root.clientHeight, this.orient);
    this.custom = !this.body; this.render();
  }
  regenerate() { this.makeDefaults(this.root.clientWidth, this.root.clientHeight, this.orient); this.render(); }
}
G.SALINK = Object.assign(G.SALINK || {}, { Controller, CTL_PRESETS: PRESETS, CTL_DEFAULTS: DEFAULT_OPTS, OVERLAY_MQ, loadCtlOpts: loadOpts, saveCtlOpts: saveOpts });
})(typeof window !== 'undefined' ? window : globalThis);
