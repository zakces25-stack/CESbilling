/* pricing-skyline.js: the moving night skyline on the pricing portal's sign-in.

   22 Dec 2026: the scene from Zak's "Pricing sign in" design. The sign-in is now the dark CES layout (as the billing
   and flex sign-ins) and the city is the picture in the panel on the right, not the whole screen: re-laid so the
   towers leave the sky clear for the words, standing on a waterfront with the four points along the quay, and when a
   pulse on an energy line passes a tower its windows light up. The drawing below is the design's own code, word for
   word (the part from "var TAU" to the end of flicker()); only the page's side at the bottom is new.

   An original drawing made in code, not a photo. The sky, the city and the water are drawn once (again after a real
   resize). Each frame redraws the line layers, the light the pulses throw on the windows and the water, and the few
   windows that change. It runs only while the sign-in is on screen, the tab is visible and the panel is in view; it
   gives its canvases back when the desk opens. With prefers-reduced-motion it draws one still frame and stops.

   pricing.html holds the panel's stage: <div class="ps-stage" id="siSky" aria-hidden="true"> with a still picture
   (/pricing-signin-still.webp, shown only if the city cannot be drawn) and five canvases (.ps-cv-sky, -clouds,
   -back, -near, -front), and the CSS (.ps-*). Test hook: window.__skyline.

   17 Dec 2026 (kept): drawn at once. pricing.html runs this straight after the sign-in markup (not deferred behind
   the desk's scripts) and holds its first paint until it has run (#siSkyDrawn), so the first paint already holds
   the whole city, with no fade-in. The same when the sign-in comes back without a reload. STAT.buildMs says what a
   build costs.
*/
(function () {
  'use strict';

/* The skyline is CES's own scene (public/pricing-skyline.js), re-laid for this panel: the towers leave the sky clear
   for the words, they stand on a waterfront, and when a pulse passes a tower its windows light up. */
var TAU = Math.PI * 2, QUAY = 0.765;
var MID = [
  { x: -20, w: 120, top: 486, side: 26, kind: 'office' }, { x: 176, w: 104, top: 452, side: 22, kind: 'glass' },
  { x: 404, w: 112, top: 476, side: 16, kind: 'office' }, { x: 628, w: 104, top: 430, side: 8, kind: 'glass' },
  { x: 836, w: 118, top: 388, side: -12, kind: 'office' }, { x: 1118, w: 104, top: 372, side: -24, kind: 'glass' },
  { x: 1356, w: 130, top: 408, side: -32, kind: 'office' }
];
var NEAR = [
  { x: 40, w: 178, top: 380, side: 38, kind: 'office', redRoof: true },
  { x: 286, w: 156, top: 438, side: 26, kind: 'glass' },
  { x: 498, w: 168, top: 342, side: 14, kind: 'dark', redRoof: true, fins: true },
  { x: 958, w: 172, top: 222, side: -26, kind: 'office', pyramid: 118 },
  { x: 1204, w: 184, top: 292, side: -42, kind: 'glass', crown: true },
  { x: 726, w: 146, top: 412, side: -4, kind: 'glass' }
];
var KIND = {
  office: { top: '#1b2452', bot: '#0d1230', side1: '#0f1534', side2: '#080b22', off: '#161d43', lit: 0.46, dark: 0.26, full: 0.16,
    floorH: 6.2, colW: 4.6, gapX: 0.36, gapY: 0.4, pal: ['#ffe5ad', '#ffeec9', '#ffd88a', '#fff5df', '#ffe1a0', '#e6eeff'] },
  glass: { top: '#1d3062', bot: '#0b1636', side1: '#122045', side2: '#091128', off: '#152351', lit: 0.42, dark: 0.28, full: 0.22,
    floorH: 7.4, colW: 7, gapX: 0.14, gapY: 0.46, pal: ['#e8f0ff', '#d8e7ff', '#f4f8ff', '#fff2d6', '#cfe0ff'] },
  dark: { top: '#151b3c', bot: '#090c22', side1: '#0c1029', side2: '#06091a', off: '#11162f', lit: 0.34, dark: 0.3, full: 0.1,
    floorH: 5.8, colW: 4.2, gapX: 0.36, gapY: 0.4, pal: ['#ffe3a6', '#ffefcc', '#ffd486', '#f2f5ff'] }
};
var HAZE = { top: '#262e62', bot: '#181e48', side1: '#1b2150', side2: '#121738', off: '#1f2754' };
/* y is a share of the panel's height; behind: the NEAR towers a line passes behind; lift: the sweep up past the pyramid */
var LINES = [
  { y: 0.462, tilt: -0.02, a1: 0.013, k1: 0.8, w1: 0.045, a2: 0.006, k2: 2.2, w2: 0.07, wd: 1.0, hue: 0, v: 170, dir: 1, dash: [120, 760], behind: [0, 3], lift: { x: 0.70, s: 0.055, a: -0.275 } },
  { y: 0.545, tilt: -0.05, a1: 0.016, k1: 1.1, w1: 0.060, a2: 0.007, k2: 2.7, w2: 0.05, wd: 0.9, hue: 1, v: 205, dir: 1, dash: [90, 620], behind: [2, 4], lift: { x: 0.86, s: 0.05, a: -0.10 } },
  { y: 0.585, tilt: 0.035, a1: 0.014, k1: 0.7, w1: 0.050, a2: 0.006, k2: 2.5, w2: 0.08, wd: 0.85, hue: 1, v: 195, dir: -1, dash: [100, 680], behind: [0, 5] },
  { y: 0.640, tilt: 0.02, a1: 0.015, k1: 1.2, w1: 0.065, a2: 0.007, k2: 2.9, w2: 0.06, wd: 1.1, hue: 2, v: 185, dir: 1, dash: [110, 700], behind: [1, 5] },
  { y: 0.700, tilt: -0.015, a1: 0.010, k1: 0.9, w1: 0.055, a2: 0.005, k2: 2.3, w2: 0.05, wd: 1.3, hue: 0, v: 225, dir: 1, dash: [150, 820], behind: [], swoop: { x: 0.735, a: -0.150, s: 0.075 } }
];
var HUES = [['0,170,255', '70,222,255', '226,253,255'], ['40,115,255', '90,175,255', '218,236,255'], ['0,190,215', '70,236,232', '222,255,250']];

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function rng(seed) {
  return function () {
    seed = (seed + 0x6D2B79F5) | 0;
    var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function sheet(w, h) { var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
function grad(c, y0, y1, stops) { var g = c.createLinearGradient(0, y0, 0, y1); stops.forEach(function (s) { g.addColorStop(s[0], s[1]); }); return g; }
function up(sc, y) { return sc.quay - (sc.quay - y * sc.H) * sc.rise; }   /* a height on the plan to a height in the panel */

function drawSky(c, sc, R) {
  var W = sc.W, H = sc.H, hz = sc.hz, u = sc.u;
  c.fillStyle = grad(c, 0, hz + 8, [[0, '#0b1447'], [0.34, '#141f66'], [0.60, '#262c7c'], [0.79, '#3b327f'], [0.92, '#5a4283'], [1, '#7b5787']]);
  c.fillRect(0, 0, W, hz + 8);
  for (var i = 0; i < 80; i++) {
    var y = Math.pow(R(), 1.6) * hz * 0.7, s = R() < 0.12 ? 1.4 : 0.8;
    c.fillStyle = 'rgba(222,230,255,' + (0.10 + R() * 0.40 * (1 - y / hz)).toFixed(2) + ')';
    c.fillRect(R() * W, y, s * u, s * u);
  }
  var g = c.createRadialGradient(W * 0.70, hz + H * 0.04, 10, W * 0.70, hz + H * 0.04, W * 0.7);
  g.addColorStop(0, 'rgba(255,170,140,0.24)'); g.addColorStop(0.45, 'rgba(190,110,160,0.11)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g; c.fillRect(0, 0, W, hz + 8);
}
function drawFarCity(c, sc, R) {
  var W = sc.W, hz = sc.hz, u = sc.u, q = sc.quay, x = -10, i;
  c.fillStyle = grad(c, hz - 4, q, [[0, '#2b2556'], [0.12, '#171a40'], [1, '#0a0d27']]);
  c.fillRect(0, hz - 4, W, q - hz + 4);
  while (x < W + 10) {
    var bw = (6 + R() * 22) * u, bh = (4 + Math.pow(R(), 2.2) * 44) * u;
    c.fillStyle = R() < 0.5 ? '#1b1c47' : '#15173e';
    c.fillRect(x, hz - bh, bw, bh + 3);
    for (var k = Math.floor((bw * bh) / (26 * u * u) * R()); k > 0; k--) {
      c.fillStyle = 'rgba(255,214,150,' + (0.35 + R() * 0.5).toFixed(2) + ')';
      c.fillRect(x + R() * (bw - 1), hz - bh + R() * bh, 1.1 * u, 1.1 * u);
    }
    x += bw + R() * 3 * u;
  }
  for (i = Math.round(1500 * (W * sc.H) / (1440 * 900)); i > 0; i--) {
    var d = Math.pow(R(), 1.8), sz = (0.6 + d * 1.4) * u;
    c.fillStyle = 'rgba(' + (R() < 0.82 ? '255,206,140' : '210,228,255') + ',' + ((0.25 + R() * 0.6) * (0.55 + 0.45 * (1 - d))).toFixed(2) + ')';
    c.fillRect(R() * W, hz + 3 + d * (q - hz - 6), sz, sz * 0.8);
  }
  c.fillStyle = grad(c, hz - 30 * u, hz + 50 * u, [[0, 'rgba(160,110,170,0)'], [0.45, 'rgba(205,135,155,0.20)'], [1, 'rgba(120,90,150,0)']]);
  c.fillRect(0, hz - 30 * u, W, 80 * u);
}
function place(t, sc) {
  return { x: (t.x - sc.x0) * sc.sx, w: Math.max(t.w * sc.sx, 34 * sc.u), top: up(sc, t.top / 900), side: t.side * sc.sx * 0.9, kind: t.kind,
    pyramid: t.pyramid ? t.pyramid / 900 * sc.H * sc.rise : 0, redRoof: !!t.redRoof, crown: !!t.crown, fins: !!t.fins };
}
function paint(n) {
  var c = n.c;
  c.globalAlpha = 1; c.fillStyle = n.off; c.fillRect(n.x, n.y, n.w, n.h);
  if (n.lvl > 0.02) { c.globalAlpha = n.lvl * n.a; c.fillStyle = n.col; c.fillRect(n.x, n.y, n.w, n.h); c.globalAlpha = 1; }
}
function drawTower(c, T, d, R, sc, near) {
  var K = KIND[T.kind], C = near ? K : HAZE, x = Math.round(T.x * d), w = Math.round(T.w * d), top = Math.round(T.top * d);
  var bot = Math.round(sc.quay * d), sw = Math.round(T.side * d), rise = Math.round(Math.abs(sw) * 0.2), ex = sw > 0 ? x + w : x, i, k, fy;
  if (sw) {
    c.fillStyle = grad(c, top, bot, [[0, C.side1], [1, C.side2]]);
    c.beginPath(); c.moveTo(ex, top); c.lineTo(ex + sw, top + rise); c.lineTo(ex + sw, bot); c.lineTo(ex, bot); c.closePath(); c.fill();
  }
  c.fillStyle = grad(c, top, bot, [[0, C.top], [1, C.bot]]); c.fillRect(x, top, w, bot - top);
  c.fillStyle = near ? 'rgba(170,190,240,0.16)' : 'rgba(150,160,220,0.10)';
  c.fillRect(sw > 0 ? x + w - Math.max(1, Math.round(d)) : x, top, Math.max(1, Math.round(d)), bot - top);
  var alpha = near ? 0.92 : 0.58, floorH = Math.max(3, Math.round(K.floorH * sc.u * d)), colW = Math.max(3, Math.round(K.colW * sc.u * d));
  var gapY = Math.max(1, Math.round(floorH * K.gapY)), gapX = Math.max(1, Math.round(colW * K.gapX)), mX = Math.round(colW * 0.8);
  var mTop = Math.round(floorH * (T.pyramid ? 1.2 : 1.7)), cols = Math.max(1, Math.floor((w - 2 * mX + gapX) / colW));
  var x0 = x + Math.round((w - cols * colW + gapX) / 2), f = 0;
  function win(wx, wy, ww, col, off, a, on) {
    var n = { c: c, x: wx, y: wy, w: ww, h: floorH - gapY, col: col, off: off, a: a, lvl: on ? 1 : 0, target: on ? 1 : 0, d: d, near: near };
    paint(n); sc.wins.push(n); return n;
  }
  for (fy = top + mTop; fy + floorH <= bot; fy += floorH, f++) {
    var roll = R(), mode = roll < K.dark ? 0 : roll > 1 - K.full ? 2 : 1, dim = 0.62 + 0.38 * R(), crownLit = T.crown && f < 3, floor = [];
    for (i = 0; i < cols; i++) {
      var on = crownLit || (mode === 2 ? R() < 0.93 : mode === 1 ? R() < K.lit : R() < 0.05);
      floor.push(win(x0 + i * colW, fy, colW - gapX, crownLit ? '#dff6ff' : K.pal[(R() * K.pal.length) | 0], C.off, crownLit ? 1 : alpha * dim, on));
    }
    if (near) sc.floors.push(floor);
  }
  if (T.fins) { c.fillStyle = 'rgba(150,170,230,0.10)'; for (i = 0; i <= cols; i += 3) c.fillRect(x0 + i * colW - Math.ceil(gapX / 2) - 1, top, Math.max(1, Math.round(d)), bot - top); }
  if (sw) {
    var n2 = Math.max(1, Math.floor((Math.abs(sw) - 2) / Math.max(3, Math.round(colW * 0.72)))), stepX = (Math.abs(sw) - 2) / n2;
    for (fy = top + mTop; fy + floorH + rise <= bot; fy += floorH) for (k = 0; k < n2; k++) {
      if (R() > K.lit * 0.9) continue;
      win(Math.round(sw > 0 ? ex + 1 + k * stepX : ex - 1 - (k + 1) * stepX), fy + Math.round(rise * ((k + 0.5) / n2)), Math.max(1, Math.round(stepX) - gapX), K.pal[(R() * K.pal.length) | 0], C.side1, alpha * 0.55, true);
    }
  }
  var lh = Math.max(1, Math.round(d * 1.2));
  if (T.pyramid) {
    var ph = Math.round(T.pyramid * d), ax = x + w / 2 + sw / 2, ay = top - ph + rise / 2;
    c.fillStyle = grad(c, ay, top, [[0, '#eef2fb'], [0.5, '#bcc6de'], [1, '#7c88ad']]);
    c.beginPath(); c.moveTo(x, top); c.lineTo(ax, ay); c.lineTo(x + w, top); c.closePath(); c.fill();
    c.fillStyle = grad(c, ay, top + rise, [[0, '#a6b0cd'], [1, '#4b5679']]);
    c.beginPath(); c.moveTo(ex, top); c.lineTo(ax, ay); c.lineTo(ex + sw, top + rise); c.closePath(); c.fill();
    c.strokeStyle = 'rgba(40,52,96,0.22)'; c.lineWidth = Math.max(1, d * 0.8);
    for (i = 1; i < 6; i++) { c.beginPath(); c.moveTo(ax, ay); c.lineTo(x + (w * i) / 6, top); c.stroke(); }
    sc.av.push({ x: ax / d, y: ay / d - 1, strobe: true, p: 0.4, near: near });
    return;
  }
  c.fillStyle = near ? 'rgba(160,180,235,0.35)' : 'rgba(140,150,210,0.22)'; c.fillRect(x, top, w, lh);
  for (i = 1 + ((R() * 2) | 0); i > 0; i--) {
    var bw = Math.round(w * (0.18 + R() * 0.22)), bh = Math.round((4 + R() * 7) * sc.u * d);
    c.fillStyle = near ? '#10153a' : '#1c2252'; c.fillRect(x + Math.round(R() * (w - bw)), top - bh, bw, bh);
  }
  if (T.redRoof) {
    c.fillStyle = 'rgba(255,70,60,0.30)'; c.fillRect(x - Math.round(2 * d), top - Math.round(2 * d), w + Math.round(4 * d), Math.round(5 * d));
    c.fillStyle = 'rgba(255,92,78,0.95)'; c.fillRect(x, top, w, lh);
  }
  sc.av.push({ x: T.x + 3, y: T.top - 1, p: R() * 2.6, near: near }, { x: T.x + T.w - 3, y: T.top - 1, p: R() * 2.6, near: near });
}
/* the soft glow round lit windows: drawn small, halved twice, laid back on top */
function bloom(cv, wins, strength) {
  var k = 4, a = sheet(cv.width / k, cv.height / k), x = a.getContext('2d'), src = a, s;
  wins.forEach(function (n) {
    if (n.c.canvas !== cv || n.lvl < 0.5) return;
    x.globalAlpha = n.a; x.fillStyle = n.col; x.fillRect(n.x / k, n.y / k, Math.max(0.6, n.w / k), Math.max(0.6, n.h / k));
  });
  for (s = 0; s < 2; s++) { var b = sheet(src.width >> 1, src.height >> 1); b.getContext('2d').drawImage(src, 0, 0, b.width, b.height); src = b; }
  var c = cv.getContext('2d'); c.save(); c.globalCompositeOperation = 'lighter'; c.globalAlpha = strength; c.drawImage(src, 0, 0, cv.width, cv.height); c.restore();
}
/* the water: the city turned over, smeared downwards and broken by ripples, darkening so the four points read on it */
function drawWater(c, sc, d, base, near) {
  var W = Math.round(sc.W * d), q = Math.round(sc.quay * d), h = Math.round(sc.H * d) - q, y;
  var low = sheet(W / (3 * d), q / (13 * d)), a = low.getContext('2d');
  a.imageSmoothingQuality = 'high';
  var mid = sheet(W / 2, q / 5), m = mid.getContext('2d'); m.imageSmoothingQuality = 'high';
  [base, near].forEach(function (z) { m.drawImage(z, 0, 0, z.width, q, 0, 0, mid.width, mid.height); });
  a.drawImage(mid, 0, 0, low.width, low.height);
  c.fillStyle = '#0c1236'; c.fillRect(0, q, W, h + 2);
  for (y = 0; y < h; y++) {
    var f = y / h, from = (q - y * 1.75) / q, dx = Math.sin(y * 0.40 / d + Math.sin(y * 0.09 / d) * 2.4) * (0.8 + 4.2 * f) * d;
    if (from < 0.02) break;
    c.globalAlpha = clamp((0.80 - 0.42 * f) * (0.78 + 0.22 * Math.sin(y * 0.9 / d + Math.sin(y * 0.21 / d) * 3)), 0, 1);
    c.drawImage(low, 0, clamp(from * low.height - 0.6, 0, low.height - 1.2), low.width, 1.2, dx - 5 * d, q + y, W + 10 * d, 1);
  }
  c.globalAlpha = 1;
  c.fillStyle = grad(c, q, q + h, [[0, 'rgba(12,18,54,0.10)'], [0.11, 'rgba(12,17,50,0.54)'], [0.40, 'rgba(12,17,48,0.72)'], [1, 'rgba(12,17,46,0.62)']]);
  c.fillRect(0, q, W, h + 2);
  c.fillStyle = '#080c26'; c.fillRect(0, q - Math.round(5 * sc.u * d), W, Math.round(5 * sc.u * d));
  c.fillStyle = 'rgba(150,170,230,0.30)'; c.fillRect(0, q - Math.round(5 * sc.u * d), W, Math.max(1, Math.round(d * 0.8)));
}
function cloud(cw, ch, R, low) {
  var cv = sheet(cw / 2, ch / 2), x = cv.getContext('2d'), i;
  x.scale(0.5, 0.5);
  function blob(px, py, rx, ry, a) {
    x.save(); x.translate(px, py); x.scale(1, ry / rx);
    var g = x.createRadialGradient(0, 0, 0, 0, 0, rx); g.addColorStop(0, 'rgba(0,0,0,' + a + ')'); g.addColorStop(0.55, 'rgba(0,0,0,' + a * 0.45 + ')'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.beginPath(); x.arc(0, 0, rx, 0, TAU); x.fill(); x.restore();
  }
  for (i = Math.max(12, Math.round(cw / 9)); i > 0; i--) {
    var f = 0.12 + 0.76 * R(), t = Math.sin(Math.PI * f), r = ch * (0.14 + 0.26 * R()) * (0.35 + 0.65 * t);
    blob(cw * f, ch * (0.60 - 0.24 * R() * t), r, r, 0.55);
  }
  for (i = 0; i < 7; i++) { var sr = cw * (0.10 + 0.16 * R()); blob(cw * (0.30 + 0.40 * R()), ch * (0.48 + 0.30 * R()), sr, sr * (0.09 + R() * 0.08), 0.42); }
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = grad(x, 0, ch, low ? [[0, '#221f52'], [0.45, '#3c3172'], [0.75, '#7d6299'], [1, '#c09bc4']] : [[0, '#0b1138'], [0.45, '#1a2257'], [0.75, '#5b66b5'], [1, '#9ca6e8']]);
  x.fillRect(0, 0, cw, ch);
  return cv;
}

/* els: the five canvases of the scene, back to front. Returns what the page needs to run it. */
function buildScene(els, W, H, dpr) {
  var narrow = W < 577, d = Math.min(Math.max(dpr, 1), 2), dL = Math.min(Math.max(dpr, 1), 1.5), R = rng(20261216), i;
  var sc = { W: W, H: H, x0: narrow ? 470 : 0, sx: W / (narrow ? 950 : 1440), rise: narrow ? 0.60 : 1, quay: Math.round(H * QUAY), wins: [], floors: [], av: [], d: d, dL: dL, els: els };
  sc.u = clamp(Math.sqrt(sc.sx * H / 900) * 1.12, 0.60, 1.3);
  sc.hz = Math.round(up(sc, 0.50));
  [els.sky, els.near].forEach(function (c) { c.width = Math.round(W * d); c.height = Math.round(H * d); });
  [els.back, els.front].forEach(function (c) { c.width = Math.round(W * dL); c.height = Math.round(H * dL); });
  els.clouds.width = Math.round(W * 0.6); els.clouds.height = Math.round(sc.quay * 0.6);
  var s = els.sky.getContext('2d'), n = els.near.getContext('2d');
  s.setTransform(d, 0, 0, d, 0, 0); drawSky(s, sc, R); drawFarCity(s, sc, R); s.setTransform(1, 0, 0, 1, 0, 0);
  for (i = 0; i < MID.length; i++) drawTower(s, place(MID[i], sc), d, R, sc, false);
  sc.near = NEAR.map(function (t) { var p = place(t, sc); drawTower(n, p, d, R, sc, true); return p; });
  bloom(els.sky, sc.wins, 0.35); bloom(els.near, sc.wins, 0.55);
  drawWater(n, sc, d, els.sky, els.near);
  /* the same windows, all of them bright: shown only where a pulse is passing */
  sc.glow = sheet(els.near.width, els.near.height);
  var g = sc.glow.getContext('2d');
  sc.wins.forEach(function (w) { if (!w.near) return; g.globalAlpha = w.target ? 0.95 : 0.34; g.fillStyle = w.target ? '#e9fbff' : '#7fd8ff'; g.fillRect(w.x, w.y, w.w, w.h); });
  sc.small = sheet(W / 4, sc.quay / 6);
  sc.clouds = [];
  for (i = 0; i < 6; i++) {
    var low = i % 3 === 2, cw = Math.round(W * (0.34 + R() * 0.34)), ch = Math.round((56 + R() * 70) * sc.u);
    sc.clouds.push({ cv: cloud(cw, ch, R, low), w: cw, h: ch, y: Math.round(up(sc, low ? 0.26 + R() * 0.10 : 0.03 + R() * 0.20)), v: (low ? 6 + R() * 3 : 8 + R() * 6) * sc.u, p: R() });
  }
  sc.lines = LINES.map(function (L, i) {
    return { L: L, p1: i * 1.7 + 0.3, p2: i * 2.9 + 1.1, pb: i * 0.9, hue: HUES[L.hue], ranges: L.behind.map(function (ix) {
      var t = sc.near[ix]; return [Math.min(t.x, t.x + t.side), Math.max(t.x + t.w, t.x + t.w + t.side)]; }) };
  });
  sc.pool = sc.wins.filter(function (w) { return w.x >= 0 && w.x / d < W && w.y / d < sc.quay; });
  sc.fading = []; sc.acc = 0; sc.nextFloor = 2; sc.floorFx = null; sc.cloudT = -1;
  sc.faulty = sc.pool.filter(function (w) { return w.near && w.target && R() < 0.012; }).slice(0, 40).map(function (w) { w.faulty = true; return { w: w, next: R() * 5, until: 0 }; });
  return sc;
}
function lineY(P, f, t) {
  var L = P.L, y = L.y + L.tilt * (f - 0.5) + L.a1 * Math.sin(TAU * L.k1 * f + P.p1 + TAU * L.w1 * t) + L.a2 * Math.sin(TAU * L.k2 * f + P.p2 - TAU * L.w2 * t);
  if (L.lift) y += L.lift.a / (1 + Math.exp(-(f - L.lift.x) / L.lift.s));
  if (L.swoop) { var q = (f - L.swoop.x - 0.015 * Math.sin(TAU * 0.035 * t)) / L.swoop.s; y += L.swoop.a * (0.88 + 0.12 * Math.sin(TAU * 0.05 * t)) * Math.exp(-q * q); }
  return y;
}
function drawLine(sc, P, t, back, front) {
  var L = P.L, W = sc.W, step = Math.max(6, 11 * sc.u), runs = [], run = null, px = 0, py = 0, pb = false, len = 0, x, all = [];
  function inside(x) { return P.ranges.some(function (r) { return x >= r[0] && x <= r[1]; }); }
  function edge(a, b) { for (var i = 0; i < P.ranges.length; i++) { var r = P.ranges[i]; if (r[0] > a && r[0] <= b) return r[0]; if (r[1] >= a && r[1] < b) return r[1]; } return (a + b) / 2; }
  for (x = -0.12 * W; x <= 1.12 * W + step; x += step) {
    var y = up(sc, lineY(P, sc.x0 / 1440 + (x / W) * (sc.x0 ? 950 / 1440 : 1), t)), b = inside(x);
    if (!run) run = { b: b, s0: 0, pts: [x, y] };
    else {
      if (b !== pb) {                                       /* cut exactly at the tower's edge */
        var e = edge(px, x), ey = py + (y - py) * (e - px) / (x - px);
        len += Math.hypot(e - px, ey - py); run.pts.push(e, ey); runs.push(run);
        run = { b: b, s0: len, pts: [e, ey] }; len += Math.hypot(x - e, y - ey);
      } else len += Math.hypot(x - px, y - py);
      run.pts.push(x, y);
    }
    all.push(x, y, len); px = x; py = y; pb = b;
  }
  runs.push(run);
  var bright = 0.8 + 0.2 * Math.sin(TAU * 0.06 * t + P.pb), period = (L.dash[0] + L.dash[1]) * sc.u, off = ((L.dir * -L.v * sc.u * t - P.pb * 210) % period + period) % period;
  runs.forEach(function (r) { stroke(r.b ? back : front, r, P, sc, bright * (r.b ? 0.8 : 1), off, period); });
  P.pulses = [];
  for (var s = period - off + L.dash[0] * sc.u / 2 - period; s < len; s += period) for (var i = 3; i < all.length; i += 3) if (all[i + 2] >= s && all[i - 1] < s) { P.pulses.push([all[i], all[i + 1]]); break; }
}
function stroke(c, r, P, sc, bright, off, period) {
  var path = new Path2D(), h = P.hue, w = sc.u * P.L.wd * 1.3, L0 = P.L.dash[0] * sc.u, k;
  path.moveTo(r.pts[0], r.pts[1]);
  for (k = 2; k < r.pts.length; k += 2) path.lineTo(r.pts[k], r.pts[k + 1]);
  c.setLineDash([]); c.lineCap = 'butt';
  [[0, 0.05, 28], [0, 0.10, 13], [1, 0.30, 5], [2, 0.78, 1.6]].forEach(function (q) { c.strokeStyle = 'rgba(' + h[q[0]] + ',' + (q[1] * bright).toFixed(3) + ')'; c.lineWidth = q[2] * w; c.stroke(path); });
  c.lineCap = 'round';
  [[1, 15, 0.045, 1], [0.84, 12, 0.055, 1], [0.68, 9.2, 0.075, 1], [0.53, 6.8, 0.11, 1], [0.40, 4.8, 0.20, 1], [0.27, 3, 0.95, 2]].forEach(function (q) {
    var lk = L0 * q[0]; c.setLineDash([lk, period - lk]); c.lineDashOffset = off + r.s0 - (L0 - lk) / 2;
    c.strokeStyle = 'rgba(' + h[q[3]] + ',' + (q[2] * bright).toFixed(3) + ')'; c.lineWidth = q[1] * w; c.stroke(path);
  });
  c.setLineDash([]);
}
function drawFrame(sc, t) {
  var a = sc.els.back.getContext('2d'), b = sc.els.front.getContext('2d'), dL = sc.dL, d = sc.d, i;
  [a, b].forEach(function (c) { c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, c.canvas.width, c.canvas.height); c.setTransform(dL, 0, 0, dL, 0, 0); c.globalCompositeOperation = 'lighter'; c.lineJoin = 'round'; });
  for (i = 0; i < sc.lines.length; i++) drawLine(sc, sc.lines[i], t, a, b);
  /* a passing pulse lights the windows round it */
  sc.lines.forEach(function (P) {
    (P.pulses || []).forEach(function (p) {
      var r = 96 * sc.u, n = 10, w = 2 * r / n;
      for (var k = 0; k < n; k++) {
        var q = (k + 0.5) / n * 2 - 1, x = p[0] + q * r, half = r * Math.sqrt(1 - q * q);
        if (x + w < 0 || x > sc.W) continue;
        [1, 0.5].forEach(function (m) {
          var y0 = clamp(p[1] - half * m, 0, sc.quay - 1), y1 = clamp(p[1] + half * m, 1, sc.quay);
          b.globalAlpha = 0.55 * (1 - q * q);
          b.drawImage(sc.glow, (x - w / 2) * d, y0 * d, w * d, (y1 - y0) * d, x - w / 2, y0, w, y1 - y0);
        });
      }
    });
  });
  b.globalAlpha = 1;
  sc.av.forEach(function (v) {
    var c = v.near ? b : a, on = v.strobe ? ((t + v.p) % 2.8 < 0.22 ? 1 : 0.10) : 0.15 + 0.85 * (0.5 + 0.5 * Math.cos(TAU * (t + v.p) / 2.6)), col = v.strobe ? '214,230,255' : '255,74,61', g = c.createRadialGradient(v.x, v.y, 0, v.x, v.y, v.strobe ? 13 : 8);
    g.addColorStop(0, 'rgba(' + col + ',' + on + ')'); g.addColorStop(0.18, 'rgba(' + col + ',' + on * 0.8 + ')'); g.addColorStop(0.34, 'rgba(' + col + ',' + on * 0.22 + ')'); g.addColorStop(1, 'rgba(' + col + ',0)');
    c.fillStyle = g; c.fillRect(v.x - 13, v.y - 13, 26, 26);
  });
  /* the lines' own light on the water, rippling and gone within a short way of the quay */
  var r = sc.small.getContext('2d'), sw = sc.small.width, sh = sc.small.height, q0 = sc.quay * dL, wh = sc.H - sc.quay, n = 18;
  r.clearRect(0, 0, sw, sh); r.drawImage(a.canvas, 0, 0, a.canvas.width, q0, 0, 0, sw, sh); r.drawImage(b.canvas, 0, 0, b.canvas.width, q0, 0, 0, sw, sh);
  b.globalCompositeOperation = 'lighter';
  for (i = 0; i < n; i++) {
    var f0 = i / n, top = sh * (1 - f0 * 0.62) - sh * 0.62 / n;
    b.globalAlpha = 0.46 * Math.pow(1 - f0, 2.6);
    b.save(); b.translate(0, sc.quay + (i + 1) * wh / n); b.scale(1, -1);
    b.drawImage(sc.small, 0, Math.max(0, top), sw, sh * 0.62 / n, Math.sin(i * 1.9 + t * 1.3) * (1 + 3 * f0) * sc.u, 0, sc.W, wh / n + 0.5);
    b.restore();
  }
  b.globalAlpha = 1;
  if (sc.cloudT < 0 || t - sc.cloudT > 0.06 || t < sc.cloudT) {
    var c = sc.els.clouds.getContext('2d'); sc.cloudT = t;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, c.canvas.width, c.canvas.height); c.setTransform(0.6, 0, 0, 0.6, 0, 0);
    sc.clouds.forEach(function (k) { var dist = sc.W + k.w, x = ((k.p * dist + k.v * t) % dist) - k.w; c.drawImage(k.cv, x, k.y, k.w, k.h); });
  }
}
function flicker(sc, t, dt) {
  var dirty = [], i, w;
  for (sc.acc += dt * 4.5; sc.acc >= 1; sc.acc--) { w = sc.pool[(Math.random() * sc.pool.length) | 0]; if (w && !w.fx && !w.faulty) { w.target = w.target ? 0 : 1; w.fx = 1; sc.fading.push(w); } }
  for (i = sc.fading.length - 1; i >= 0; i--) { w = sc.fading[i]; w.lvl += (w.target - w.lvl) * Math.min(1, dt * 9); if (Math.abs(w.target - w.lvl) < 0.03) { w.lvl = w.target; w.fx = 0; sc.fading.splice(i, 1); } dirty.push(w); }
  sc.faulty.forEach(function (q) {
    if (t >= q.next && t >= q.until) { q.until = t + 0.25 + Math.random() * 1.1; q.next = q.until + 1.5 + Math.random() * 7; }
    if (t < q.until) { q.w.lvl = Math.random() < 0.55 ? 1 : 0.08 + Math.random() * 0.35; dirty.push(q.w); } else if (q.w.lvl !== q.w.target) { q.w.lvl = q.w.target; dirty.push(q.w); }
  });
  dirty.forEach(paint);
}

/* ---- the page's side (22 Dec 2026): when to draw, when to rest, and what to give back ------------------------------ */
  var VERSION = '2026-12-22.1';
  var STAT = window.__skyline = { VERSION: VERSION, built: 0, released: 0, failed: 0, running: false, frames: 0,
    drawMs: 0, buildMs: 0, size: '', reduced: false, away: false, windows: 0 };
  var signin = document.getElementById('signin'), stage = document.getElementById('siSky');
  if (!signin || !stage) return;
  var els = { sky: stage.querySelector('.ps-cv-sky'), clouds: stage.querySelector('.ps-cv-clouds'),
    back: stage.querySelector('.ps-cv-back'), near: stage.querySelector('.ps-cv-near'), front: stage.querySelector('.ps-cv-front') };
  if (!els.sky || !els.clouds || !els.back || !els.near || !els.front || !els.sky.getContext || !els.sky.getContext('2d')) {
    STAT.failed++; STAT.error = 'no canvas';
    return;                                                   /* the still picture stays */
  }
  var calm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var scene = null, raf = 0, at = 9300, away = false, wait = 0, failedAt = '';   /* at: ms into the scene, so a pause carries on */

  function now() { return window.performance && performance.now ? performance.now() : Date.now(); }
  function onScreen() { return !document.hidden && !signin.classList.contains('hide') && signin.getClientRects().length > 0; }
  function stopLoop() { if (raf) cancelAnimationFrame(raf); raf = 0; STAT.running = false; }
  function release() {
    stopLoop();
    [els.sky, els.clouds, els.back, els.near, els.front].forEach(function (c) { c.width = 0; c.height = 0; });
    stage.classList.remove('ps-drawn');
    if (scene) STAT.released++;
    scene = null;
    STAT.size = '';
  }
  /* the city for the panel's size; again only after a real resize. If it cannot be drawn the still picture stays.
     A height a little off the drawn one (the web font arriving and the sign-in beside it settling, an error line
     under the form) is left to the canvases' own stretch, under 4% and the quay still on its line: a new build would
     cost a frame's worth of work and change nothing anyone could see. Any change of width builds again. */
  function fit() {
    var W = Math.round(stage.clientWidth), H = Math.round(stage.clientHeight);
    if (W < 60 || H < 60) return false;
    if (scene && Math.abs(W - scene.W) < 2 && Math.abs(H - scene.H) <= Math.max(24, scene.H * 0.04)) return true;
    if (failedAt === W + 'x' + H) return false;                /* it could not be drawn at this size: not again until it changes */
    var t0 = now();
    stopLoop();
    try { scene = buildScene(els, W, H, window.devicePixelRatio || 1); drawFrame(scene, at / 1000); }
    catch (err) { release(); failedAt = W + 'x' + H; STAT.failed++; STAT.error = String((err && err.message) || err); return false; }
    failedAt = '';
    stage.classList.add('ps-drawn');                          /* the canvases cover the still now: it need not be painted */
    STAT.built++;
    STAT.size = W + 'x' + H;
    STAT.windows = scene.wins.length;
    STAT.buildMs = Math.round(now() - t0);
    return true;
  }
  function play() {
    stopLoop();
    if (!scene || !onScreen() || away) return;
    STAT.reduced = !!(calm && calm.matches);
    if (STAT.reduced) { drawFrame(scene, 9.3); return; }     /* less motion: one still frame */
    var first = 0, last = 0, drawn = 0;
    STAT.running = true;
    function step(t1) {
      raf = 0;
      if (!scene || !onScreen() || away) { STAT.running = false; return; }
      raf = requestAnimationFrame(step);
      if (drawn && t1 - drawn < 12) return;                  /* 60 a second is plenty on a fast screen */
      drawn = t1;
      if (!first) first = t1 - at;
      var t = (t1 - first) / 1000, dt = last ? Math.min(0.1, Math.max(0, t - last)) : 0.016;
      last = t; at = t * 1000;
      var t0 = now();
      drawFrame(scene, t); flicker(scene, t, dt);
      var ms = now() - t0;
      STAT.drawMs = STAT.frames ? STAT.drawMs * 0.95 + ms * 0.05 : ms;
      STAT.frames++;
    }
    raf = requestAnimationFrame(step);
  }
  function check() {
    if (onScreen()) { if (fit()) play(); }
    else if (document.hidden) stopLoop();                     /* a tab in the background: keep the city, stop the clock */
    else release();                                           /* the desk opened: give the memory back */
  }

  if (window.MutationObserver) new MutationObserver(check).observe(signin, { attributes: true, attributeFilter: ['class', 'style'] });
  document.addEventListener('visibilitychange', check);
  var refit = function () { clearTimeout(wait); wait = setTimeout(function () { if (onScreen() && fit()) play(); }, 160); };
  if (window.ResizeObserver) new ResizeObserver(refit).observe(stage); else window.addEventListener('resize', refit);
  if (window.IntersectionObserver) {                          /* rest while the panel is scrolled out of view */
    new IntersectionObserver(function (list) {
      away = STAT.away = !list[list.length - 1].isIntersecting;
      if (away) stopLoop(); else check();
    }).observe(stage);
  }
  if (calm) {
    var onCalm = function () { if (scene) play(); };
    if (calm.addEventListener) calm.addEventListener('change', onCalm); else if (calm.addListener) calm.addListener(onCalm);
  }
  check();   /* the sign-in is on screen as this runs, so this draws the city before the first paint (17 Dec) */
})();
