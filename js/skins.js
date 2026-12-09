// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION — "real layout" touch controllers
//
// Each console's controller keeps the real one's button layout: the same buttons, in the same order, at
// the same spots and sizes relative to each other, so hands that know the real pad know this one. The
// body, colours and markings are SA LINK STATION's own design for each console's era.
//
// Positions are in body-height units (1 = the controller's height), measured from the side the control
// belongs to: L from the left edge, R from the right edge, C from the middle. y is from the top.
// d: diameter, w/h: pill size, rot: slant in degrees.
(function (G) {
'use strict';
const SKINS = {
  // 8-bit era: a flat slab, D-pad on the left, Select and Start in the middle, B then A on the right
  nes: {
    look: 'nes', body: 'slab', brand: 'SA LINK CONTROLLER', aspect: 2.35,
    dpad: { side: 'L', x: 0.45, y: 0.55, d: 0.5 },
    face: [
      { i: 0, t: 'B', side: 'R', x: 0.65, y: 0.6, d: 0.25, mark: 'below' },
      { i: 8, t: 'A', side: 'R', x: 0.33, y: 0.6, d: 0.25, mark: 'below' },
    ],
    center: [
      { i: 2, t: 'SELECT', side: 'C', x: -0.14, y: 0.62, w: 0.2, h: 0.075, mark: 'below' },
      { i: 3, t: 'START', side: 'C', x: 0.14, y: 0.62, w: 0.2, h: 0.075, mark: 'below' },
    ],
    shoulders: [],
  },
  // 16-bit era: two round grips, a diamond of four buttons, slanted Select and Start, L and R on top
  snes: {
    look: 'snes', body: 'capsule', brand: 'SA LINK CONTROLLER', aspect: 2.3,
    dpad: { side: 'L', x: 0.5, y: 0.5, d: 0.52 },
    face: [
      { i: 9, t: 'X', side: 'R', x: 0.5, y: 0.265, d: 0.19, c: '#5ed3b4' },
      { i: 1, t: 'Y', side: 'R', x: 0.735, y: 0.5, d: 0.19, c: '#7fb2ff' },
      { i: 8, t: 'A', side: 'R', x: 0.265, y: 0.5, d: 0.19, c: '#ffc83d' },
      { i: 0, t: 'B', side: 'R', x: 0.5, y: 0.735, d: 0.19, c: '#ff7a59' },
    ],
    center: [
      { i: 2, t: 'SELECT', side: 'C', x: -0.17, y: 0.58, w: 0.25, h: 0.085, rot: -25, mark: 'below' },
      { i: 3, t: 'START', side: 'C', x: 0.17, y: 0.58, w: 0.25, h: 0.085, rot: -25, mark: 'below' },
    ],
    shoulders: [
      { i: 10, t: 'L', side: 'L', x: 0.5, w: 0.62, h: 0.16 },
      { i: 11, t: 'R', side: 'R', x: 0.5, w: 0.62, h: 0.16 },
    ],
  },
};

const MIN_FACE = 46, MIN_PILL_W = 58, MIN_PILL_H = 26; // still easy to hit on a small phone

// Lays the controller out in a W×H area. Upright: the whole controller body. Sideways: the game fills
// the screen, so each hand gets its half as a grip in its corner. Each hand's cluster keeps the real
// spacing; on a phone narrower than the real pad, the space between the two hands is what shrinks.
function layout(skin, W, H, orient, o, base) {
  // upright, the whole body has to fit the area: shrink until it does (a small preview box, a short phone)
  let r = place(skin, W, H, orient, o, base, null);
  for (let n = 0; n < 3 && r.body.rect && r.body.rect.y + r.body.rect.h > H - 6; n++) {
    const room = H - 2 * 14 - (skin.shoulders.length ? 40 : 0), k = Math.max(0.5, room / r.body.rect.h) * 0.98;
    r = place(skin, W, H, orient, o, base, r.u * k);
  }
  return r;
}
function place(skin, W, H, orient, o, base, forceU) {
  const m = 14, land = orient === 'landscape', slab = skin.body === 'slab', edge = slab ? 24 : 16, mid = 30;
  const fs = (o.scale || 1) / (o.stick || 1); // face buttons follow "Button size"
  const shH = skin.shoulders.length ? 40 : 0;
  const dp = skin.dpad, face = skin.face;
  // the face cluster, in body units, around its own centre
  const fR = face.map((b) => b.x), fY = face.map((b) => b.y), fD = Math.max(...face.map((b) => b.d));
  const fcR = (Math.min(...fR) + Math.max(...fR)) / 2, fcY = (Math.min(...fY) + Math.max(...fY)) / 2;
  const fW = Math.max(...fR) - Math.min(...fR) + fD * fs, fH = Math.max(...fY) - Math.min(...fY) + fD * fs;
  const midY = (dp.y + fcY) / 2;
  // u: pixels per body-height unit, from the D-pad size the player chose, then whatever fits
  let u = 2.3 * base * (o.stick || 1) / dp.d;
  if (land) u = Math.min(u, H * 0.42 / dp.d, W * 0.24 / dp.d);
  else u = Math.min(u, (W - 2 * m - 2 * edge - mid) / (dp.d + fW), (H - 2 * m - shH - 110) / Math.max(dp.d, fH));
  u = forceU || Math.max(u, 90 / dp.d);
  const dpadD = dp.d * u, fw = fW * u, fh = fH * u, clusterH = Math.max(dpadD, fh);
  const items = [], marks = [];
  // where each hand's cluster goes
  let xL, xR, cy, top = 0, left = m, bodyW = W - 2 * m, bodyH = 0, centerRow = false;
  const mins = !forceU; // squeezed into a small box, everything shrinks together
  const pills = skin.center.map((b) => ({ b, w: Math.max(mins ? MIN_PILL_W : 0, b.w * u), h: Math.max(mins ? MIN_PILL_H : 0, b.h * u) }));
  if (land) {
    xL = m + 18 + dpadD / 2; xR = W - m - 18 - fw / 2;
    cy = H - m - 22 - clusterH / 2 - H * 0.04;
  } else {
    xL = left + dp.x * u; xR = left + bodyW - fcR * u;
    if (xR - fw / 2 - (xL + dpadD / 2) < mid) { xL = left + edge + dpadD / 2; xR = left + bodyW - edge - fw / 2; }
    // Select and Start between the hands when they fit there, as on the real pad; else just below
    const span = pills.reduce((n, q) => n + q.w + 14, 0);
    centerRow = W / 2 - span / 2 < xL + dpadD / 2 + 8 || W / 2 + span / 2 > xR - fw / 2 - 8;
    const brandH = slab ? 40 : 34;
    bodyH = 14 + brandH + clusterH + (centerRow ? Math.max(...pills.map((q) => q.h)) + (slab ? 46 : 58) : 24);
    top = shH + m + Math.max(0, (H - 2 * m - shH - bodyH) / 2);
    cy = top + 14 + brandH + clusterH / 2;
  }
  const fx = (px) => px / W, fy = (py) => py / H;
  const dy = cy + (dp.y - midY) * u;
  items.push({ k: 'dpad', t: 'dpad', x: fx(xL), y: fy(dy), s: dpadD / (base * (o.stick || 1)) });
  let faceBox = [Infinity, Infinity, -Infinity, -Infinity];
  face.forEach((b, n) => {
    const d = Math.max(mins ? MIN_FACE : 0, b.d * u * fs), x = xR + (fcR - b.x) * u, y = cy + (b.y - midY) * u;
    faceBox = [Math.min(faceBox[0], x - d / 2), Math.min(faceBox[1], y - d / 2), Math.max(faceBox[2], x + d / 2), Math.max(faceBox[3], y + d / 2)];
    items.push({ k: 'f' + n, t: 'btn', role: 'face', i: b.i, label: b.t, c: b.c, x: fx(x), y: fy(y), s: d / (base * (o.scale || 1)), look: skin.look });
    if (b.mark === 'below') marks.push({ t: b.t, x: x + d * 0.28, y: y + d / 2 + 15, big: true });
  });
  pills.forEach(({ b, w, h }, n) => {
    let x = W / 2 + b.x * u, y = cy + (b.y - midY) * u;
    if (land) { x = W / 2 + Math.sign(b.x) * (w / 2 + 10); y = H - m - h / 2 - 14; }
    else if (centerRow) { x = W / 2 + Math.sign(b.x) * (w / 2 + 12); y = cy + clusterH / 2 + 18 + h / 2; }
    items.push({ k: 'c' + n, t: 'btn', role: 'center', i: b.i, label: b.t, x: fx(x), y: fy(y), w, h, rot: b.rot || 0, look: skin.look });
    if (b.mark === 'below') {
      const r = (b.rot || 0) * Math.PI / 180, off = h / 2 + 11;
      marks.push({ t: b.t, x: x - Math.sin(r) * off, y: y + Math.cos(r) * off + 3, rot: b.rot || 0 });
    }
  });
  skin.shoulders.forEach((b, n) => {
    const w = Math.max(mins ? 76 : 0, b.w * u * 0.75), h = Math.max(mins ? 36 : 0, b.h * u * 0.9);
    const x = land ? (b.side === 'L' ? m + w / 2 : W - m - w / 2) : (b.side === 'L' ? Math.max(m + w / 2, xL) : Math.min(W - m - w / 2, xR));
    const y = land ? m + h / 2 + 4 : top - h / 2 + 10;
    items.push({ k: 's' + n, t: 'btn', role: 'shoulder', i: b.i, label: b.t, x: fx(x), y: fy(y), w, h, look: skin.look });
  });
  // the body: whole when upright, a grip under each hand when sideways
  const body = { skin: skin.look, shape: skin.body, brand: skin.brand, marks, W, H };
  if (land) {
    const fcx = (faceBox[0] + faceBox[2]) / 2, fcy = (faceBox[1] + faceBox[3]) / 2;
    const fr = Math.max(faceBox[2] - faceBox[0], faceBox[3] - faceBox[1]) / 2 + 18;
    body.pods = [{ cx: xL, cy: dy, r: dpadD / 2 + 20 }, { cx: fcx, cy: fcy, r: skin.body === 'slab' ? (faceBox[3] - faceBox[1]) / 2 + 30 : fr, rx: skin.body === 'slab' ? (faceBox[2] - faceBox[0]) / 2 + 20 : fr }];
  } else body.rect = { x: left, y: top, w: bodyW, h: bodyH, dpad: { x: xL, y: dy, r: dpadD / 2 }, face: faceBox };
  return { items, body, u };
}

// The body for a layout the player rearranged: drawn around wherever the controls now are, with the
// same markings under them. boxes: [{ it, cx, cy, w, h }] in px, from the drawn controls.
function bodyAround(skin, boxes, W, H, orient) {
  const marks = [];
  for (const b of boxes) {
    const list = b.it.role === 'face' ? skin.face : b.it.role === 'center' ? skin.center : [];
    const spec = list.find((q) => q.i === b.it.i);
    if (!spec || spec.mark !== 'below') continue;
    if (b.it.role === 'face') marks.push({ t: spec.t, x: b.cx + b.w * 0.28, y: b.cy + b.h / 2 + 15, big: true });
    else { const r = (b.it.rot || 0) * Math.PI / 180, off = b.h / 2 + 11; marks.push({ t: spec.t, x: b.cx - Math.sin(r) * off, y: b.cy + Math.cos(r) * off + 3, rot: b.it.rot || 0 }); }
  }
  const body = { skin: skin.look, shape: skin.body, brand: skin.brand, marks, W, H };
  const dp = boxes.find((b) => b.it.t === 'dpad'), faces = boxes.filter((b) => b.it.role === 'face');
  const fb = faces.length ? [Math.min(...faces.map((b) => b.cx - b.w / 2)), Math.min(...faces.map((b) => b.cy - b.h / 2)),
    Math.max(...faces.map((b) => b.cx + b.w / 2)), Math.max(...faces.map((b) => b.cy + b.h / 2))] : null;
  if (orient === 'landscape') {
    body.pods = [];
    if (dp) body.pods.push({ cx: dp.cx, cy: dp.cy, r: dp.w / 2 + 20 });
    if (fb) {
      const slab = skin.body === 'slab', fr = Math.max(fb[2] - fb[0], fb[3] - fb[1]) / 2 + 18;
      body.pods.push({ cx: (fb[0] + fb[2]) / 2, cy: (fb[1] + fb[3]) / 2, r: slab ? (fb[3] - fb[1]) / 2 + 30 : fr, rx: slab ? (fb[2] - fb[0]) / 2 + 20 : fr });
    }
    return body;
  }
  const core = boxes.filter((b) => b.it.role !== 'shoulder');
  if (!core.length) return body;
  const x0 = Math.max(4, Math.min(...core.map((b) => b.cx - b.w / 2)) - 26), x1 = Math.min(W - 4, Math.max(...core.map((b) => b.cx + b.w / 2)) + 26);
  const y0 = Math.max(4, Math.min(...core.map((b) => b.cy - b.h / 2)) - 52), y1 = Math.min(H - 4, Math.max(...core.map((b) => b.cy + b.h / 2)) + 34);
  body.rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0, dpad: dp ? { x: dp.cx, y: dp.cy, r: dp.w / 2 } : null, face: fb };
  return body;
}

// ---------- drawing the body ----------
let uid = 0;
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; return e; };
const PAL = {
  nes: { top: '#4f667c', bot: '#33475b', panel: '#1b2631', edge: '#6d86a0', accent: '#ff7a59', ink: '#ff8a6a', text: '#c9d6e2' },
  snes: { top: '#454262', bot: '#2c2a42', panel: '#1f1d30', edge: '#6a6690', accent: '#c9a2ff', ink: '#d9c6ff', text: '#d4d0ea' },
};
// two round grips joined by a waist; on a body taller than half its width the grips become rounded corners
function capsulePath(x, y, w, h) {
  const r = Math.min(h / 2, w / 4), dip = Math.min(h * 0.07, 16), xr = x + w;
  return `M${x + r},${y} Q${x + w / 2},${y + dip * 2} ${xr - r},${y} A${r},${r} 0 0 1 ${xr},${y + r} L${xr},${y + h - r} A${r},${r} 0 0 1 ${xr - r},${y + h}` +
    ` Q${x + w / 2},${y + h - dip * 1.6} ${x + r},${y + h} A${r},${r} 0 0 1 ${x},${y + h - r} L${x},${y + r} A${r},${r} 0 0 1 ${x + r},${y} Z`;
}
function draw(body) {
  const p = PAL[body.skin] || PAL.nes, id = 'sk' + (++uid);
  const svg = svgEl('svg', { class: 'body', width: body.W, height: body.H, viewBox: `0 0 ${body.W} ${body.H}`, 'aria-hidden': 'true' });
  const defs = svgEl('defs', {});
  const g = svgEl('linearGradient', { id: id + 'g', x1: 0, y1: 0, x2: 0, y2: 1 });
  g.append(svgEl('stop', { offset: 0, 'stop-color': p.top }), svgEl('stop', { offset: 1, 'stop-color': p.bot }));
  const well = svgEl('radialGradient', { id: id + 'w', cx: '50%', cy: '40%', r: '60%' });
  well.append(svgEl('stop', { offset: 0, 'stop-color': p.panel }), svgEl('stop', { offset: 1, 'stop-color': '#0d1117' }));
  defs.append(g, well); svg.append(defs);
  const fill = `url(#${id}g)`;
  if (body.rect) {
    const r = body.rect;
    if (body.shape === 'capsule') {
      svg.append(svgEl('path', { d: capsulePath(r.x, r.y + 3, r.w, r.h), fill: 'rgba(0,0,0,.35)' }));
      svg.append(svgEl('path', { d: capsulePath(r.x, r.y, r.w, r.h), fill, stroke: p.edge, 'stroke-width': 1.5 }));
      if (r.dpad) svg.append(svgEl('circle', { cx: r.dpad.x, cy: r.dpad.y, r: r.dpad.r * 1.08, fill: `url(#${id}w)`, opacity: 0.7 }));
      const f = r.face;
      if (f) svg.append(svgEl('circle', { cx: (f[0] + f[2]) / 2, cy: (f[1] + f[3]) / 2, r: Math.max(f[2] - f[0], f[3] - f[1]) / 2 + 5, fill: `url(#${id}w)`, opacity: 0.8 }));
    } else {
      const rad = Math.min(r.h * 0.16, 26);
      svg.append(svgEl('rect', { x: r.x, y: r.y + 4, width: r.w, height: r.h, rx: rad, fill: 'rgba(0,0,0,.35)' }));
      svg.append(svgEl('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: rad, fill, stroke: p.edge, 'stroke-width': 1.5 }));
      const pad = 12;
      svg.append(svgEl('rect', { x: r.x + pad, y: r.y + 20, width: r.w - 2 * pad, height: r.h - 20 - pad, rx: rad * 0.6, fill: p.panel }));
      // grip grooves at both ends
      for (let n = 0; n < 4; n++) for (const gx of [r.x + pad * 0.5, r.x + r.w - pad * 0.5]) {
        const gy = r.y + r.h * (0.38 + n * 0.08);
        svg.append(svgEl('line', { x1: gx, y1: gy, x2: gx, y2: gy + r.h * 0.04, stroke: 'rgba(0,0,0,.35)', 'stroke-width': 2, 'stroke-linecap': 'round' }));
      }
      svg.append(svgEl('rect', { x: r.x + pad + 6, y: r.y + 9, width: r.w - 2 * pad - 12, height: 3, rx: 1.5, fill: p.accent }));
    }
    svg.append(svgEl('text', { x: r.x + r.w / 2, y: r.y + (body.shape === 'slab' ? 40 : 30), 'text-anchor': 'middle', fill: p.text, 'font-family': 'Chakra Petch, sans-serif', 'font-weight': 700, 'font-size': r.w < 420 ? 12 : 14, 'letter-spacing': 2 }, body.brand));
  }
  for (const pod of body.pods || []) {
    const rx = pod.rx || pod.r;
    if (body.shape === 'capsule') svg.append(svgEl('ellipse', { cx: pod.cx, cy: pod.cy, rx, ry: pod.r, fill, stroke: p.edge, 'stroke-width': 1.5 }));
    else svg.append(svgEl('rect', { x: pod.cx - rx, y: pod.cy - pod.r, width: 2 * rx, height: 2 * pod.r, rx: pod.r * 0.32, fill, stroke: p.edge, 'stroke-width': 1.5 }));
  }
  // sockets: a dark recess under each control with a light lip on its lower edge
  for (const k of body.sockets || []) {
    const lip = { fill: 'none', stroke: 'rgba(255,255,255,.12)', 'stroke-width': 1.5 };
    if (k.kind === 'circle') {
      svg.append(svgEl('circle', { cx: k.cx, cy: k.cy + 1.5, r: k.r + 4, ...lip }));
      svg.append(svgEl('circle', { cx: k.cx, cy: k.cy, r: k.r + 3.5, fill: `url(#${id}w)` }));
    } else if (k.kind === 'pill') {
      const w = k.w + 8, h = k.h + 8, a = { transform: `rotate(${k.rot} ${k.cx} ${k.cy})` };
      svg.append(svgEl('rect', { x: k.cx - w / 2, y: k.cy - h / 2 + 1.5, width: w, height: h, rx: h / 2, ...lip, ...a }));
      svg.append(svgEl('rect', { x: k.cx - w / 2, y: k.cy - h / 2, width: w, height: h, rx: h / 2, fill: 'rgba(0,0,0,.5)', ...a }));
    } else if (k.kind === 'cross') {
      const arm = k.s * 0.36, len = k.s + 6;
      for (const [w, h] of [[arm, len], [len, arm]]) svg.append(svgEl('rect', { x: k.cx - w / 2, y: k.cy - h / 2, width: w, height: h, rx: 6, fill: 'rgba(0,0,0,.55)' }));
    }
  }
  for (const k of body.marks || []) {
    const t = svgEl('text', { x: k.x, y: k.y, 'text-anchor': 'middle', fill: k.big ? p.ink : p.text, 'font-family': 'Chakra Petch, sans-serif', 'font-weight': 700, 'font-size': k.big ? 15 : 10, 'letter-spacing': k.big ? 0 : 1.5 }, k.t);
    if (k.rot) t.setAttribute('transform', `rotate(${k.rot} ${k.x} ${k.y})`);
    svg.append(t);
  }
  return svg;
}

G.SALINK = Object.assign(G.SALINK || {}, { SKINS, skinLayout: layout, drawSkin: draw, skinBodyAround: bodyAround });
})(typeof window !== 'undefined' ? window : globalThis);
