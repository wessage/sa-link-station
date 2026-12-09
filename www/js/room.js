// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION — the game room: a console of the era next to a TV of the era, and a shelf of cartridges.
// Pick a cartridge, it goes into the console, the TV comes on and the view zooms into the screen.
//
// The consoles, TVs and cartridges are SA LINK STATION's own designs for each era. A cartridge's label
// shows the game's cover, downloaded once from the libretro-thumbnails collection by the game's file name
// and kept on this device; none are included in the app. A game that is in no collection (a home-made one)
// gets its cover from a picture the user adds themselves, named like the game's file (home.js, setCover).
(function (G) {
'use strict';
const S = G.SALINK;
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const NS = 'http://www.w3.org/2000/svg';
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- the rooms ----------
const SCENES = {
  nes: { cart: 'c8', console: 'b8', tv: 'crt', thumbs: 'Nintendo_-_Nintendo_Entertainment_System', name: 'SA LINK 8' },
  snes: { cart: 'c16', console: 'b16', tv: 'crt', thumbs: 'Nintendo_-_Super_Nintendo_Entertainment_System', name: 'SA LINK 16' },
};

// consoles drawn in SVG; #slot marks where a cartridge goes in, #led lights when it's on
const CONSOLE_SVG = {
  b8: `<svg viewBox="0 0 300 132" aria-hidden="true">
    <defs><linearGradient id="b8t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6b86a0"/><stop offset="1" stop-color="#4f667c"/></linearGradient>
    <linearGradient id="b8f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3d5267"/><stop offset="1" stop-color="#2a3847"/></linearGradient></defs>
    <ellipse cx="150" cy="128" rx="150" ry="5" fill="rgba(0,0,0,.45)"/>
    <path d="M16 20 H284 L300 46 H0 Z" fill="url(#b8t)"/>
    <rect x="0" y="46" width="300" height="78" rx="6" fill="url(#b8f)"/>
    <rect x="0" y="46" width="300" height="5" fill="#ff7a59"/>
    <path d="M98 25 H202 L206 38 H94 Z" fill="#0f151b" stroke="#7d98b2" stroke-width="2"/>
    <rect id="slot" x="98" y="28" width="104" height="8" fill="transparent"/>
    <circle id="led" cx="24" cy="70" r="4" fill="#4a2620"/>
    <rect x="36" y="64" width="38" height="12" rx="3" fill="#1a232c"/><rect x="82" y="64" width="38" height="12" rx="3" fill="#1a232c"/>
    <text x="55" y="90" text-anchor="middle" font-family="Chakra Petch,sans-serif" font-size="9" font-weight="700" fill="#9fb3c6" letter-spacing="1">POWER</text>
    <text x="101" y="90" text-anchor="middle" font-family="Chakra Petch,sans-serif" font-size="9" font-weight="700" fill="#9fb3c6" letter-spacing="1">RESET</text>
    <rect x="30" y="100" width="30" height="13" rx="4" fill="#121920"/><rect x="68" y="100" width="30" height="13" rx="4" fill="#121920"/>
    <g stroke="#22303d" stroke-width="3" stroke-linecap="round"><path d="M190 100h80M190 108h80M190 116h80"/></g>
    <text x="270" y="82" text-anchor="end" font-family="Bungee,Impact,sans-serif" font-size="17" fill="#c9d6e2">SA LINK 8</text>
  </svg>`,
  b16: `<svg viewBox="0 0 300 132" aria-hidden="true">
    <defs><linearGradient id="b16t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a5680"/><stop offset="1" stop-color="#433f63"/></linearGradient>
    <linearGradient id="b16f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#34314e"/><stop offset="1" stop-color="#232136"/></linearGradient></defs>
    <ellipse cx="150" cy="128" rx="150" ry="5" fill="rgba(0,0,0,.45)"/>
    <path d="M30 14 Q150 4 270 14 Q296 18 300 50 H0 Q4 18 30 14 Z" fill="url(#b16t)"/>
    <path d="M0 50 H300 V104 Q300 124 278 124 H22 Q0 124 0 104 Z" fill="url(#b16f)"/>
    <path d="M10 62 H290" stroke="#c9a2ff" stroke-width="3" stroke-linecap="round"/>
    <rect x="92" y="20" width="116" height="20" rx="8" fill="#141220" stroke="#7a76a6" stroke-width="2"/>
    <rect id="slot" x="96" y="26" width="108" height="8" fill="transparent"/>
    <rect x="34" y="26" width="40" height="10" rx="5" fill="#1d1b2c"/><rect x="38" y="27" width="14" height="8" rx="4" fill="#8d88b8"/>
    <circle cx="245" cy="31" r="9" fill="#1d1b2c"/><circle cx="245" cy="30" r="6" fill="#6b6795"/>
    <circle id="led" cx="26" cy="80" r="4" fill="#3b2442"/>
    <rect x="40" y="88" width="30" height="16" rx="7" fill="#151321"/><rect x="78" y="88" width="30" height="16" rx="7" fill="#151321"/>
    <text x="272" y="96" text-anchor="end" font-family="Bungee,Impact,sans-serif" font-size="17" fill="#d9d4f4">SA LINK 16</text>
  </svg>`,
};

// ---------- covers ----------
// libretro-thumbnails names a picture after the game's No-Intro name, with &*/:`<>?\|" made into _
const THUMB_BASE = 'https://raw.githubusercontent.com/libretro-thumbnails/';
const safeName = (n) => n.replace(/[&*/:`<>?\\|"]/g, '_');
function candidates(g) {
  const base = String(g.name || '').split('/').pop().replace(/\.(zip|7z|rar|nes|unf|unif|fds|smc|sfc|fig|swc|bs)$/i, '').trim();
  const title = String(g.title || '').trim(), out = [];
  if (base) out.push(base);
  for (const r of [' (USA)', ' (USA, Europe)', ' (World)', ' (Europe)', ' (Japan, USA)', ' (USA) (Rev 1)', ' (USA) (Rev A)', ' (Japan)']) out.push(title + r);
  return [...new Set(out.filter(Boolean))];
}
const memo = new Map();
const coversOn = () => (S.settings ? S.settings().covers !== false : true);
// kind 'box': the box art, for the cartridge label; 'title': the game's title screen, for the TV
const KINDS = { box: ['Named_Boxarts', 'cover:'], title: ['Named_Titles', 'title:'] };
function coverFor(g, scene, kind = 'box') {
  if (!g || g.builtin || g.freeId || !scene.thumbs || !coversOn()) return Promise.resolve(null);
  const [folder, prefix] = KINDS[kind], mk = prefix + g.id;
  if (memo.has(mk)) return memo.get(mk);
  const p = (async () => {
    const DB = S.DB, key = prefix + g.id;
    try { const have = await DB.get('saves', key); if (typeof have === 'string' && have.startsWith('data:image/')) return have; } catch (e) { /* none yet */ }
    if (!navigator.onLine) return null;
    const miss = S.store.get(prefix + 'miss:' + g.id, 0);
    if (miss && Date.now() - miss < 7 * 864e5) return null; // looked last week and found none
    for (const name of candidates(g)) {
      try {
        const r = await fetch(`${THUMB_BASE}${scene.thumbs}/master/${folder}/${encodeURIComponent(safeName(name))}.png`);
        if (!r.ok) continue;
        const blob = await r.blob();
        if (!/^image\//.test(blob.type) && blob.size < 1024) continue;
        const url = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(blob); });
        if (url && url.startsWith('data:')) {
          const fixed = url.replace(/^data:[^;]*;/, 'data:image/png;');
          DB.put('saves', fixed, key);
          return fixed;
        }
      } catch (e) { return null; } // offline or blocked: try again another time
    }
    S.store.set(prefix + 'miss:' + g.id, Date.now());
    return null;
  })();
  memo.set(mk, p);
  return p;
}

// ---------- the room ----------
class Room {
  constructor(root, c, list, opts) {
    this.root = root; this.c = c; this.scene = SCENES[c.id]; this.list = list; this.o = opts || {};
    this.pos = Math.max(0, Math.min(list.length - 1, opts.start || 0)); this.busy = false;
    root.textContent = ''; root.className = 'room ' + this.scene.cart;
    const u = () => root.style.setProperty('--u', Math.min(root.clientWidth, 560) / 100 + 'px');
    this.ro = new ResizeObserver(u); this.ro.observe(root); u();
    // the wall, the stand, the TV and the console
    const stage = el('div', 'stage');
    const tv = el('div', 'tv'), screen = el('div', 'screen'), knobs = el('div', 'knobs');
    screen.append(el('div', 'pic'), el('div', 'scan'), el('div', 'crtglass'));
    for (let n = 0; n < 2; n++) knobs.append(el('i', 'knob'));
    knobs.append(el('div', 'grille'), el('b', 'tvbrand', 'SA LINK'));
    tv.append(screen, knobs);
    const box = el('div', 'console'); box.innerHTML = CONSOLE_SVG[this.scene.console];
    stage.append(el('div', 'lamp'), tv, box, el('div', 'standtop'), el('div', 'standfront'));
    // the shelf of cartridges
    const reel = el('div', 'reel'); reel.setAttribute('role', 'listbox'); reel.tabIndex = 0;
    reel.setAttribute('aria-label', `${c.name} cartridges`);
    const cap = el('div', 'cap'), t = el('div', 't'), m = el('div', 'm');
    const acts = el('div', 'racts');
    const go = el('button', 'insert', 'Insert and play'); go.type = 'button';
    const res = el('button', 'resume', 'Start over'); res.type = 'button';
    acts.append(go, res); cap.append(t, m, acts);
    root.append(stage, reel, cap);
    Object.assign(this, { stage, tv, screen, box, reel, t, m, go, res });
    this.carts = list.map((g, n) => this.makeCart(g, n));
    if (!list.length) {
      const e = el('div', 'emptyreel', `No ${c.name} games yet. Add some below and they’ll show up on this shelf.`);
      reel.append(e);
    }
    // with progress saved, the cartridge picks up where you left off; Start over ignores that
    go.addEventListener('click', () => this.insert(this.resumable()));
    res.addEventListener('click', () => this.insert(false));
    this.drag();
    reel.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { this.to(this.pos - 1); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { this.to(this.pos + 1); e.preventDefault(); }
      else if (e.key === 'Enter' || e.key === ' ') { this.insert(this.resumable()); e.preventDefault(); }
    });
    this.paint(); this.caption();
  }
  makeCart(g, n) {
    const e = el('div', 'cart3 ' + this.scene.cart); e.setAttribute('role', 'option');
    const lab = el('div', 'label'), name = el('span', 'lname', g.title);
    lab.append(name); e.append(lab, el('i', 'grip'));
    e.style.setProperty('--lc', this.c.color);
    e.addEventListener('click', () => { if (this.moved) return; if (n === Math.round(this.pos)) this.insert(this.resumable()); else this.to(n); });
    this.reel.append(e);
    g._lab = lab;
    return e;
  }
  // covers load lazily, the ones near the middle first
  loadCovers() {
    const order = this.list.map((g, n) => [Math.abs(n - this.pos), g]).sort((a, b) => a[0] - b[0]).slice(0, 7);
    for (const [d, g] of order.slice(0, 3)) {
      if (g._title !== undefined) continue;
      g._title = null;
      coverFor(g, this.scene, 'title').then((url) => { g._title = url; if (url && this.list[Math.round(this.pos)] === g) this.tvPic(); });
      if (d > 1) break;
    }
    for (const [, g] of order) {
      if (g._cover !== undefined) continue;
      g._cover = null;
      coverFor(g, this.scene).then((url) => {
        if (!url) return;
        g._cover = url;
        const img = new Image(); img.alt = ''; img.src = url; img.className = 'cover';
        g._lab.classList.add('has'); g._lab.prepend(img);
        if (this.list[Math.round(this.pos)] === g) this.tvPic();
      });
    }
  }
  paint() {
    const sp = this.scene.cart === 'c16' ? 25 : 21; // spacing in room units
    this.carts.forEach((e, n) => {
      const off = n - this.pos, a = Math.abs(off), sgn = Math.sign(off);
      const x = sgn * (Math.min(a, 1) * sp + Math.max(0, a - 1) * sp * 0.55);
      const rot = Math.max(-58, Math.min(58, -off * 42)), z = -Math.min(a, 4) * 60;
      e.style.transform = `translateX(-50%) translateX(calc(var(--u) * ${x.toFixed(2)})) translateZ(${z}px) rotateY(${rot}deg) ${a < 0.5 ? 'translateY(calc(var(--u) * -1.2))' : ''}`;
      e.style.zIndex = String(100 - Math.round(a * 10));
      e.style.opacity = a > 3.6 ? '0' : String(1 - Math.max(0, a - 2) * 0.35);
      e.style.filter = a < 0.5 ? '' : `brightness(${Math.max(0.55, 1 - a * 0.16)})`;
      e.setAttribute('aria-selected', String(Math.round(this.pos) === n));
    });
    this.loadCovers();
  }
  caption() {
    const g = this.list[Math.round(this.pos)], av = this.o.available ? this.o.available() : { ok: true };
    this.t.textContent = g ? g.title : ''; this.m.textContent = g ? (g.sub || '') : '';
    const back = this.resumable();
    this.go.hidden = !g; this.go.disabled = !av.ok;
    this.go.textContent = !av.ok ? av.why : back ? 'Insert and resume' : 'Insert and play';
    this.res.hidden = !(g && av.ok && back);
    this.tvPic();
  }
  resumable() { const g = this.list[Math.round(this.pos)]; return !!(g && this.o.canResume && this.o.canResume(g.id)); }
  // the TV shows the game's title screen, pixel-sharp; without one, the whole box; without either, the name
  tvPic() {
    const g = this.list[Math.round(this.pos)], pic = this.screen.querySelector('.pic');
    const url = g ? g._title || g._cover : null, kind = g && g._title ? 'px' : url ? 'box' : 'none';
    const was = pic.dataset.src || '';
    pic.style.backgroundImage = url ? `url("${url}")` : '';
    pic.className = 'pic ' + kind;
    pic.dataset.t = g ? g.title : ''; pic.dataset.src = url ? url.slice(-40) : (g ? g.id : '');
    // a quick flicker when the picture changes, like changing channel
    if (was && was !== pic.dataset.src && !reduced()) { this.screen.classList.remove('flip'); void this.screen.offsetWidth; this.screen.classList.add('flip'); }
  }
  to(n) {
    if (this.busy || !this.list.length) return;
    n = Math.max(0, Math.min(this.list.length - 1, n));
    this.pos = n; this.reel.classList.remove('drag'); this.paint(); this.caption();
    if (this.o.onPick) this.o.onPick(this.list[n]);
  }
  // swipe the shelf; it keeps a little momentum and settles on a cartridge
  drag() {
    let id = null, x0 = 0, p0 = 0, lastX = 0, lastT = 0, v = 0;
    const r = this.reel;
    r.addEventListener('pointerdown', (e) => {
      if (this.busy || !this.list.length) return;
      id = e.pointerId; x0 = lastX = e.clientX; lastT = performance.now(); p0 = this.pos; v = 0; this.moved = false;
    });
    r.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      const dx = e.clientX - x0;
      if (!this.moved && Math.abs(dx) < 6) return;
      if (!this.moved) { this.moved = true; try { r.setPointerCapture(id); } catch (err) { /* ignore */ } r.classList.add('drag'); }
      const unit = parseFloat(getComputedStyle(this.root).getPropertyValue('--u')) * (this.scene.cart === 'c16' ? 25 : 21);
      this.pos = Math.max(-0.4, Math.min(this.list.length - 0.6, p0 - dx / unit));
      const t = performance.now(); v = (e.clientX - lastX) / Math.max(1, t - lastT); lastX = e.clientX; lastT = t;
      this.paint();
    });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      if (this.moved) { this.to(Math.round(this.pos - v * 3.2)); setTimeout(() => { this.moved = false; }, 0); }
    };
    r.addEventListener('pointerup', end); r.addEventListener('pointercancel', end);
  }
  // the cartridge goes into the console, the TV comes on, and the view zooms into the screen
  async insert(resume) {
    const g = this.list[Math.round(this.pos)], av = this.o.available ? this.o.available() : { ok: true };
    if (!g || this.busy) return;
    if (!av.ok) { if (this.o.toast) this.o.toast(av.long || av.why); return; }
    const launch = () => this.o.onPlay(g.id, resume);
    if (reduced()) { launch(); return; }
    this.busy = true; this.root.classList.add('busy');
    const cart = this.carts[Math.round(this.pos)], from = cart.getBoundingClientRect();
    const slot = this.box.querySelector('#slot').getBoundingClientRect();
    const fly = cart.cloneNode(true); fly.classList.add('fly');
    Object.assign(fly.style, { position: 'fixed', left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px', transform: 'none', margin: 0, zIndex: 80, opacity: 1, filter: 'none' });
    document.body.append(fly); cart.style.visibility = 'hidden';
    // up over the slot, label facing out, then down into it
    const k = Math.min(1, (slot.width * 0.92) / from.width), w = from.width * k, h = from.height * k;
    const over = { x: slot.left + slot.width / 2 - w / 2 - from.left, y: slot.top - h - 6 - from.top };
    const into = { x: over.x, y: over.y + h * 0.78 };
    const T = (x, y, s, r) => `translate(${x}px, ${y}px) scale(${s}) rotate(${r || 0}deg)`;
    fly.style.transformOrigin = '0 0';
    await fly.animate([{ transform: T(0, 0, 1) }, { transform: T(over.x * 0.5, over.y - 30, (1 + k) / 2, -6), offset: 0.55 }, { transform: T(over.x, over.y, k) }],
      { duration: 620, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'forwards' }).finished;
    await fly.animate([{ transform: T(over.x, over.y, k), clipPath: 'inset(0 0 0 0)' }, { transform: T(into.x, into.y, k), clipPath: 'inset(0 0 78% 0)' }],
      { duration: 300, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards' }).finished;
    this.box.classList.add('on');
    if (this.o.click) this.o.click();
    // the CRT warms up: a bright line that opens into the picture
    this.tvPic(); this.screen.classList.add('on');
    await new Promise((r) => setTimeout(r, 520));
    // into the screen
    const sr = this.screen.getBoundingClientRect(), zoom = el('div', 'tvzoom');
    if (g._title || g._cover) { zoom.style.backgroundImage = `url("${g._title || g._cover}")`; if (g._title) zoom.classList.add('px'); } else zoom.textContent = g.title;
    Object.assign(zoom.style, { left: sr.left + 'px', top: sr.top + 'px', width: sr.width + 'px', height: sr.height + 'px' });
    document.body.append(zoom);
    await zoom.animate([{ left: sr.left + 'px', top: sr.top + 'px', width: sr.width + 'px', height: sr.height + 'px', borderRadius: '14px', opacity: 1 },
      { left: '-4vw', top: '-4vh', width: '108vw', height: '108vh', borderRadius: '0px', opacity: 1, offset: 0.8 },
      { left: '-4vw', top: '-4vh', width: '108vw', height: '108vh', borderRadius: '0px', opacity: 1, filter: 'brightness(0)' }],
    { duration: 620, easing: 'cubic-bezier(.6,0,.3,1)', fill: 'forwards' }).finished;
    fly.remove();
    launch();
    // back here after the game (or if it didn't start): tidy up
    const tidy = () => { zoom.remove(); cart.style.visibility = ''; this.box.classList.remove('on'); this.screen.classList.remove('on'); this.root.classList.remove('busy'); this.busy = false; };
    setTimeout(tidy, 1600);
    addEventListener('pageshow', tidy, { once: true });
  }
  destroy() { this.ro.disconnect(); this.root.textContent = ''; }
}

S.room = {
  has: (c) => !!(c && SCENES[c.id]),
  mount(root, c, list, opts) { if (S.room.cur) S.room.cur.destroy(); S.room.cur = new Room(root, c, list, opts); return S.room.cur; },
  coverFor: (g, c) => (SCENES[c.id] ? coverFor(g, SCENES[c.id]) : Promise.resolve(null)),
  // the user's own picture for a game: kept on this device where a downloaded cover would be, and found first
  async setCover(g, url) {
    if (!g || typeof url !== 'string' || !url.startsWith('data:image/')) return false;
    await S.DB.put('saves', url, 'cover:' + g.id);
    memo.set('cover:' + g.id, Promise.resolve(url));
    g._cover = undefined; // the shelf loads it again
    return true;
  },
};
})(typeof window !== 'undefined' ? window : globalThis);
