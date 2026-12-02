// SA LINK STATION — touch controller built from a console layout.
// Buttons sit close together; a touch landing between two face buttons presses both
// (so run + jump works with one thumb), and sliding across buttons switches without lifting.
(function (G) {
'use strict';
const SIZES = { S: 50, M: 58, L: 68 };
const GAPS = { tight: 4, normal: 10, roomy: 18 };
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

class Controller {
  constructor(root, pad, opts, emit) {
    this.root = root; this.pad = pad; this.emit = emit;
    this.opts = opts; this.ptrs = new Map(); this.state = new Map();
    this.build();
    root.addEventListener('pointerdown', (e) => this.down(e), { passive: false });
    root.addEventListener('pointermove', (e) => this.move(e), { passive: false });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) root.addEventListener(t, (e) => this.up(e));
    root.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  setOptions(opts) { this.opts = opts; this.release(); this.build(); }
  release() { this.ptrs.clear(); this.apply(); }
  build() {
    const { pad, root } = this, D = SIZES[this.opts.size] || 58, gap = GAPS[this.opts.spacing] ?? 4, U = D + gap;
    this.D = D; root.textContent = ''; root.className = 'ctl';
    root.style.setProperty('--d', D + 'px');
    // shoulders
    const sh = pad.shoulders || [];
    const nLeft = sh.length === 3 ? 2 : Math.ceil(sh.length / 2);
    const shl = el('div', 'sh sh-l'), shr = el('div', 'sh sh-r');
    sh.forEach((s, k) => { const btn = el('button', 'sb shb', s.t); btn.type = 'button'; btn.dataset.i = s.i; (k < nLeft ? shl : shr).append(btn); });
    if (sh.length) root.append(shl, shr);
    // left: d-pad and/or stick
    const lc = el('div', 'lc');
    const small = (pad.left || []).length > 1;
    for (const kind of pad.left || ['dpad']) {
      if (kind === 'dpad') {
        const d = el('div', 'dpad' + (small ? ' small' : ''));
        d.append(el('i', 'arm v'), el('i', 'arm h'));
        for (const k of ['u', 'd', 'l', 'r']) d.append(el('i', 'hl ' + k));
        lc.append(d);
      } else {
        const s = el('div', 'stick' + (small ? ' small' : '')); s.append(el('i', 'knob')); lc.append(s);
      }
    }
    // centre buttons
    const cc = el('div', 'cc');
    for (const c of pad.center || []) { const btn = el('button', 'sb cb', c.t); btn.type = 'button'; btn.dataset.i = c.i; cc.append(btn); }
    // face cluster
    const rc = el('div', 'rc'), face = el('div', 'face');
    const fb = pad.face || [];
    const maxS = Math.max(...fb.map((x) => x.s), 1);
    const minX = Math.min(...fb.map((x) => x.x)), maxX = Math.max(...fb.map((x) => x.x));
    const minY = Math.min(...fb.map((x) => x.y)), maxY = Math.max(...fb.map((x) => x.y));
    const W = (maxX - minX) * U + maxS * D, H = (maxY - minY) * U + maxS * D;
    face.style.width = W + 'px'; face.style.height = H + 'px';
    this.faceBtns = fb.map((x) => {
      const size = x.s * D, cx = (x.x - minX) * U + maxS * D / 2, cy = (x.y - minY) * U + maxS * D / 2;
      const btn = el('span', 'fb', x.t);
      btn.style.cssText = `left:${cx - size / 2}px;top:${cy - size / 2}px;width:${size}px;height:${size}px;background:${x.c};font-size:${Math.round(size * 0.36)}px`;
      if (/^#(5a5f6b)$/i.test(x.c)) btn.classList.add('dark');
      btn.dataset.i = x.i; face.append(btn);
      return { i: x.i, cx, cy, r: size / 2, el: btn };
    });
    rc.append(face);
    root.append(lc, cc, rc);
    this.face = face; this.lc = lc;
    this.paint();
  }
  // ---------- pointer handling ----------
  down(e) {
    const t = e.target;
    let p = null;
    if (t.closest('.dpad')) p = { kind: 'dpad', el: t.closest('.dpad') };
    else if (t.closest('.stick')) p = { kind: 'stick', el: t.closest('.stick') };
    else if (t.closest('.face') || this.nearFace(e)) p = { kind: 'face' };
    else if (t.closest('.sb')) p = { kind: 'btn' };
    if (!p) return;
    e.preventDefault();
    try { this.root.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    p.set = this.eval(p, e.clientX, e.clientY);
    this.ptrs.set(e.pointerId, p);
    this.apply();
    if (this.opts.onFirstTouch) this.opts.onFirstTouch();
  }
  move(e) {
    const p = this.ptrs.get(e.pointerId); if (!p) return;
    e.preventDefault();
    p.set = this.eval(p, e.clientX, e.clientY); this.apply();
  }
  up(e) { if (this.ptrs.delete(e.pointerId)) this.apply(); }
  nearFace(e) {
    if (!this.face) return false;
    const r = this.face.getBoundingClientRect(), m = 16;
    return e.clientX > r.left - m && e.clientX < r.right + m && e.clientY > r.top - m && e.clientY < r.bottom + m;
  }
  eval(p, x, y) {
    const out = {};
    if (p.kind === 'dpad') {
      const r = p.el.getBoundingClientRect();
      const dx = x - (r.left + r.width / 2), dy = y - (r.top + r.height / 2);
      if (Math.hypot(dx, dy) < r.width * 0.1) return out;
      const a = Math.atan2(dy, dx) * 180 / Math.PI;
      if (a > -67.5 && a < 67.5) out[7] = 1;
      if (a > 22.5 && a < 157.5) out[5] = 1;
      if (a > 112.5 || a < -112.5) out[6] = 1;
      if (a < -22.5 && a > -157.5) out[4] = 1;
      return out;
    }
    if (p.kind === 'stick') {
      const r = p.el.getBoundingClientRect(), rad = r.width / 2;
      let dx = (x - (r.left + rad)) / (rad * 0.8), dy = (y - (r.top + rad)) / (rad * 0.8);
      const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
      p.kx = dx; p.ky = dy;
      const dz = (v) => Math.abs(v) < 0.18 ? 0 : (Math.abs(v) - 0.18) / 0.82 * Math.sign(v);
      const ax = dz(dx), ay = dz(dy);
      if (ax > 0) out[16] = ax; if (ax < 0) out[17] = -ax;
      if (ay > 0) out[18] = ay; if (ay < 0) out[19] = -ay;
      return out;
    }
    if (p.kind === 'face') {
      const r = this.face.getBoundingClientRect(), lx = x - r.left, ly = y - r.top;
      const d = this.faceBtns.map((bt) => ({ bt, n: Math.hypot(lx - bt.cx, ly - bt.cy) / bt.r })).sort((a, b) => a.n - b.n);
      if (d[0] && d[0].n <= 1.3) out[d[0].bt.i] = 1;
      if (d[1] && d[1].n <= 1.6 && d[1].n - d[0].n < 0.32) out[d[1].bt.i] = 1;
      return out;
    }
    const hit = document.elementFromPoint(x, y);
    const btn = hit && hit.closest && hit.closest('.sb');
    if (btn && this.root.contains(btn)) out[+btn.dataset.i] = 1;
    return out;
  }
  apply() {
    const next = new Map();
    for (const p of this.ptrs.values()) for (const k in p.set) next.set(+k, Math.max(next.get(+k) || 0, p.set[k]));
    let pressedNew = false;
    for (const [k, v] of next) { if ((this.state.get(k) || 0) !== v) { if (!this.state.get(k)) pressedNew = true; this.emit(k, v); } }
    for (const [k] of this.state) if (!next.has(k)) this.emit(k, 0);
    this.state = next;
    if (pressedNew && this.opts.haptics === 'on') { try { navigator.vibrate && navigator.vibrate(8); } catch (e) { /* not allowed */ } }
    this.paint();
  }
  paint() {
    const s = this.state;
    for (const b of this.root.querySelectorAll('[data-i]')) b.classList.toggle('on', (s.get(+b.dataset.i) || 0) > 0);
    const hl = (k, on) => { for (const e of this.root.querySelectorAll('.dpad .hl.' + k)) e.classList.toggle('on', on); };
    hl('u', !!s.get(4)); hl('d', !!s.get(5)); hl('l', !!s.get(6)); hl('r', !!s.get(7));
    let sp = null; for (const p of this.ptrs.values()) if (p.kind === 'stick') sp = p;
    for (const k of this.root.querySelectorAll('.stick .knob')) {
      k.style.transform = sp ? `translate(${(sp.kx || 0) * 32}%, ${(sp.ky || 0) * 32}%)` : '';
    }
  }
}
G.SALINK = Object.assign(G.SALINK || {}, { Controller });
})(typeof window !== 'undefined' ? window : globalThis);
