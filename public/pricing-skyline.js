/* pricing-skyline.js (16 Dec 2026): the moving night skyline behind the pricing portal's sign-in.

   An original drawing, not a photo. A business district at dusk: clouds drifting across the sky,
   towers whose window lights flicker, red aircraft lights blinking on the roofs, and cyan "energy
   lines" flowing through the district, in front of some towers and behind others.

   What it costs. The sky and the towers are drawn once (again after a real resize). The clouds and
   the aircraft lights move on the compositor (CSS transform and opacity). Each frame redraws only
   the two line layers and the few windows that changed. It runs only while the sign-in is on screen
   and the tab is visible, and it gives its canvases back when the desk opens. With
   prefers-reduced-motion it draws one still frame and stops.

   pricing.html holds <div class="si-sky" id="siSky" aria-hidden="true"> as the first child of
   #signin, and the CSS (.si-sky, .sk-*). Test hook: window.__skyline.

   17 Dec 2026: drawn at once. pricing.html runs this straight after the sign-in markup (no longer deferred behind
   the desk's scripts) and holds its first paint until it has run; the sky is drawn right then, with no delay,
   and shown the moment it is drawn (no fade-in), so the first paint already holds the whole skyline. The same
   when the sign-in comes back without a reload. STAT.buildMs says what a build costs.
*/
(function () {
  'use strict';
  var VERSION = '2026-12-17.1';
  var host = document.getElementById('siSky');
  var signin = document.getElementById('signin');
  var probe = document.createElement('canvas');
  if (!host || !signin || !probe.getContext || !probe.getContext('2d')) return;

  var TAU = Math.PI * 2;
  var STAT = window.__skyline = { VERSION: VERSION, built: 0, released: 0, running: false, frames: 0,
    drawMs: 0, changed: 0, reduced: false, size: '' };
  var reduceQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var scene = null, raf = 0, lastT = 0;

  // -- the district, laid out on a 1440 x 900 sheet and stretched to the screen -----------------
  // x: left edge of the tower's front, w: its width, top: its roof, side: the width of the face
  // turned towards the middle of the picture (positive = on the right of the front).
  var MID = [
    { x: 20, w: 150, top: 392, side: 30, kind: 'office' },
    { x: 236, w: 118, top: 360, side: 24, kind: 'glass' },
    { x: 462, w: 136, top: 340, side: 18, kind: 'office' },
    { x: 640, w: 104, top: 372, side: 8, kind: 'glass' },
    { x: 846, w: 128, top: 350, side: -14, kind: 'office' },
    { x: 1176, w: 112, top: 352, side: -26, kind: 'glass' },
    { x: 1318, w: 150, top: 330, side: -34, kind: 'office' }
  ];
  var NEAR = [
    { x: 64, w: 188, top: 236, side: 40, kind: 'office', redRoof: true },
    { x: 330, w: 168, top: 300, side: 28, kind: 'glass' },
    { x: 566, w: 176, top: 196, side: 12, kind: 'dark', redRoof: true, fins: true },
    { x: 1004, w: 160, top: 178, side: -24, kind: 'office', pyramid: 104 },
    { x: 1220, w: 188, top: 258, side: -44, kind: 'glass', crown: true },
    { x: 782, w: 150, top: 312, side: -6, kind: 'glass' }
  ];
  var LOW = [                       // the foreground: low blocks whose roofs we look down on
    { x: -30, w: 300, top: 716, depth: 26 },
    { x: 290, w: 250, top: 770, depth: 22 },
    { x: 560, w: 260, top: 738, depth: 24 },
    { x: 846, w: 300, top: 702, depth: 28 },
    { x: 1166, w: 320, top: 752, depth: 26 }
  ];
  var KIND = {
    office: { top: '#1b2452', bot: '#0d1230', side1: '#0f1534', side2: '#080b22', off: '#161d43',
      lit: 0.46, dark: 0.26, full: 0.16, floorH: 6.2, colW: 4.6, gapX: 0.36, gapY: 0.4,
      pal: ['#ffe5ad', '#ffeec9', '#ffd88a', '#fff5df', '#ffe1a0', '#e6eeff'] },
    glass: { top: '#1d3062', bot: '#0b1636', side1: '#122045', side2: '#091128', off: '#152351',
      lit: 0.42, dark: 0.28, full: 0.22, floorH: 7.4, colW: 7, gapX: 0.14, gapY: 0.46,
      pal: ['#e8f0ff', '#d8e7ff', '#f4f8ff', '#fff2d6', '#cfe0ff'] },
    dark: { top: '#151b3c', bot: '#090c22', side1: '#0c1029', side2: '#06091a', off: '#11162f',
      lit: 0.34, dark: 0.3, full: 0.1, floorH: 5.8, colW: 4.2, gapX: 0.36, gapY: 0.4,
      pal: ['#ffe3a6', '#ffefcc', '#ffd486', '#f2f5ff'] }
  };
  var HAZE = { top: '#262e62', bot: '#181e48', side1: '#1b2150', side2: '#121738', off: '#1f2754' };

  // The energy lines, as fractions of the screen. behind: the NEAR towers this line passes behind.
  var LINES = [
    { y: 0.170, tilt: -0.03, a1: 0.012, k1: 0.8, w1: 0.045, a2: 0.006, k2: 2.2, w2: 0.07, wd: 1.0, hue: 0, v: 170, dir: 1, dash: [120, 640], behind: [] },
    { y: 0.300, tilt: 0.05, a1: 0.020, k1: 1.1, w1: 0.060, a2: 0.009, k2: 2.7, w2: 0.05, wd: 0.9, hue: 1, v: 210, dir: -1, dash: [90, 520], behind: [3] },
    { y: 0.430, tilt: -0.05, a1: 0.024, k1: 0.9, w1: 0.050, a2: 0.010, k2: 2.4, w2: 0.08, wd: 1.1, hue: 0, v: 240, dir: 1, dash: [140, 700], behind: [0, 4] },
    { y: 0.515, tilt: 0.02, a1: 0.018, k1: 1.3, w1: 0.070, a2: 0.008, k2: 3.1, w2: 0.06, wd: 1.0, hue: 2, v: 190, dir: 1, dash: [110, 560], behind: [] },
    { y: 0.600, tilt: -0.06, a1: 0.026, k1: 0.7, w1: 0.040, a2: 0.012, k2: 2.0, w2: 0.09, wd: 1.2, hue: 0, v: 260, dir: -1, dash: [160, 760], behind: [1, 3] },
    { y: 0.700, tilt: 0.03, a1: 0.020, k1: 1.0, w1: 0.050, a2: 0.010, k2: 2.8, w2: 0.07, wd: 1.0, hue: 1, v: 200, dir: 1, dash: [100, 600], behind: [2, 5] },
    { y: 0.795, tilt: -0.02, a1: 0.016, k1: 0.9, w1: 0.060, a2: 0.008, k2: 2.3, w2: 0.05, wd: 1.3, hue: 0, v: 230, dir: 1, dash: [150, 680], behind: [],
      swoop: { x: 0.79, a: -0.15, s: 0.085 } },
    { y: 0.880, tilt: 0.05, a1: 0.014, k1: 1.2, w1: 0.050, a2: 0.007, k2: 2.6, w2: 0.08, wd: 1.1, hue: 2, v: 180, dir: -1, dash: [120, 580], behind: [] }
  ];
  var HUES = [                      // glow, body, core as "r,g,b"
    ['0,170,255', '70,222,255', '226,253,255'],
    ['40,115,255', '90,175,255', '218,236,255'],
    ['0,190,215', '70,236,232', '222,255,250']
  ];

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function rng(seed) {
    return function () {
      seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function reduced() { return !!(reduceQ && reduceQ.matches); }
  function now() { return window.performance && performance.now ? performance.now() : Date.now(); }
  function onScreen() {
    return !document.hidden && !signin.classList.contains('hide') && signin.getClientRects().length > 0;
  }
  function makeCanvas(cls, w, h, d) {
    var c = document.createElement('canvas');
    c.className = cls;
    c.width = Math.max(1, Math.round(w * d));
    c.height = Math.max(1, Math.round(h * d));
    c.style.width = w + 'px';
    c.style.height = h + 'px';
    return c;
  }
  function div(cls) { var e = document.createElement('div'); e.className = cls; return e; }

  // -- the sky ----------------------------------------------------------------------------------
  function drawSky(c, W, H, hz, u, R) {
    var g = c.createLinearGradient(0, 0, 0, hz + 8);
    g.addColorStop(0, '#0a1750');
    g.addColorStop(0.36, '#15277a');
    g.addColorStop(0.60, '#283184');
    g.addColorStop(0.79, '#3d3482');
    g.addColorStop(0.92, '#5b4384');
    g.addColorStop(1, '#7b5787');
    c.fillStyle = g;
    c.fillRect(0, 0, W, hz + 8);
    for (var i = 0; i < 110; i++) {               // a thin scatter of stars in the upper sky
      var y = Math.pow(R(), 1.6) * hz * 0.6;
      c.fillStyle = 'rgba(222,230,255,' + (0.12 + R() * 0.45 * (1 - y / hz)).toFixed(2) + ')';
      var s = R() < 0.12 ? 1.4 : 0.8;
      c.fillRect(R() * W, y, s * u, s * u);
    }
    var hg = c.createRadialGradient(W * 0.56, hz + H * 0.06, 10, W * 0.56, hz + H * 0.06, W * 0.8);
    hg.addColorStop(0, 'rgba(255,170,140,0.22)');           // the city lighting the low sky
    hg.addColorStop(0.45, 'rgba(190,110,160,0.10)');
    hg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = hg;
    c.fillRect(0, 0, W, hz + 8);
  }

  // -- the distant city: a skyline on the horizon and a carpet of lights running up to it -------
  function drawFarCity(c, W, H, hz, u, R) {
    var g = c.createLinearGradient(0, hz - 4, 0, H);
    g.addColorStop(0, '#2b2556');
    g.addColorStop(0.07, '#141638');
    g.addColorStop(0.5, '#0a0d27');
    g.addColorStop(1, '#070a1f');
    c.fillStyle = g;
    c.fillRect(0, hz - 4, W, H - hz + 4);
    var x = -10;
    while (x < W + 10) {
      var bw = (6 + R() * 22) * u, bh = (4 + Math.pow(R(), 2.2) * 40) * u;
      c.fillStyle = R() < 0.5 ? '#1b1c47' : '#15173e';
      c.fillRect(x, hz - bh, bw, bh + 3);
      var dots = Math.floor((bw * bh) / (26 * u * u) * R());
      for (var k = 0; k < dots; k++) {
        c.fillStyle = 'rgba(255,214,150,' + (0.35 + R() * 0.5).toFixed(2) + ')';
        c.fillRect(x + R() * (bw - 1), hz - bh + R() * bh, 1.1 * u, 1.1 * u);
      }
      x += bw + R() * 3 * u;
    }
    var n = Math.round(2600 * (W * H) / (1440 * 900));
    for (var i = 0; i < n; i++) {
      var d = Math.pow(R(), 1.8), y = hz + 3 + d * (H - hz), sz = (0.6 + d * 1.6) * u;
      var a = (0.25 + R() * 0.6) * (0.55 + 0.45 * (1 - d));
      c.fillStyle = 'rgba(' + (R() < 0.82 ? '255,206,140' : '210,228,255') + ',' + a.toFixed(2) + ')';
      c.fillRect(R() * W, y, sz, sz * 0.8);
    }
    var hb = c.createLinearGradient(0, hz - 30 * u, 0, hz + 50 * u);
    hb.addColorStop(0, 'rgba(160,110,170,0)');
    hb.addColorStop(0.45, 'rgba(205,135,155,0.20)');
    hb.addColorStop(1, 'rgba(120,90,150,0)');
    c.fillStyle = hb;
    c.fillRect(0, hz - 30 * u, W, 80 * u);
  }

  // -- a tower ----------------------------------------------------------------------------------
  // Drawn in device pixels, windows on whole pixels, so a window can be repainted exactly.
  function place(t, sc) {
    var w = Math.max(t.w * sc.sx, 34 * sc.u);
    return { x: t.x * sc.sx, w: w, top: t.top * sc.sy, side: t.side * sc.sx * 0.9, kind: t.kind,
      pyramid: t.pyramid ? t.pyramid * sc.sy : 0, redRoof: !!t.redRoof, crown: !!t.crown };
  }
  function tint(hex, a) {
    var v = parseInt(hex.slice(1), 16);
    return 'rgba(' + (v >> 16) + ',' + ((v >> 8) & 255) + ',' + (v & 255) + ',' + a + ')';
  }

  function drawTower(c, T, d, R, sc, layer, hazy) {
    var K = KIND[T.kind], C = hazy ? HAZE : K;
    var x = Math.round(T.x * d), w = Math.round(T.w * d), top = Math.round(T.top * d);
    var bot = Math.round(sc.H * d) + 2, sw = Math.round(T.side * d), rise = Math.round(Math.abs(sw) * 0.2);
    var ex = sw > 0 ? x + w : x;
    if (sw) {                                         // the side face, in shadow
      var sg = c.createLinearGradient(0, top, 0, bot);
      sg.addColorStop(0, C.side1); sg.addColorStop(1, C.side2);
      c.fillStyle = sg;
      c.beginPath(); c.moveTo(ex, top); c.lineTo(ex + sw, top + rise); c.lineTo(ex + sw, bot); c.lineTo(ex, bot);
      c.closePath(); c.fill();
    }
    var fg = c.createLinearGradient(0, top, 0, bot);  // the face towards us
    fg.addColorStop(0, C.top); fg.addColorStop(1, C.bot);
    c.fillStyle = fg;
    c.fillRect(x, top, w, bot - top);
    c.fillStyle = hazy ? 'rgba(150,160,220,0.10)' : 'rgba(170,190,240,0.16)';   // light catching the near edge
    c.fillRect(sw > 0 ? x + w - Math.max(1, Math.round(d)) : x, top, Math.max(1, Math.round(d)), bot - top);

    var alpha = hazy ? 0.58 : 0.92;
    var floorH = Math.max(3, Math.round(K.floorH * sc.u * d)), colW = Math.max(3, Math.round(K.colW * sc.u * d));
    var gapY = Math.max(1, Math.round(floorH * K.gapY)), gapX = Math.max(1, Math.round(colW * K.gapX));
    var mX = Math.round(colW * 0.8), mTop = Math.round(floorH * (T.pyramid ? 1.2 : 1.7));
    var cols = Math.max(1, Math.floor((w - 2 * mX + gapX) / colW));
    var x0 = x + Math.round((w - cols * colW + gapX) / 2);
    var f = 0;
    for (var fy = top + mTop; fy + floorH <= bot; fy += floorH, f++) {
      var roll = R(), mode = roll < K.dark ? 0 : roll > 1 - K.full ? 2 : 1, dim = 0.62 + 0.38 * R();
      var crownLit = T.crown && f < 3;
      var floor = [];
      for (var ci = 0; ci < cols; ci++) {
        var on = crownLit || (mode === 2 ? R() < 0.93 : mode === 1 ? R() < K.lit : R() < 0.05);
        var win = { c: c, x: x0 + ci * colW, y: fy, w: colW - gapX, h: floorH - gapY, col: crownLit ? '#dff6ff' : K.pal[(R() * K.pal.length) | 0],
          off: C.off, a: (crownLit ? 1 : alpha * dim), lvl: on ? 1 : 0, target: on ? 1 : 0, fx: 0, faulty: false, d: d };
        paint(win);
        sc.wins.push(win);
        floor.push(win);
      }
      if (!hazy) sc.floors.push(floor);
    }
    if (T.fins) {                                     // vertical fins, the dark tower's stripes
      c.fillStyle = 'rgba(150,170,230,0.10)';
      for (var fi = 0; fi <= cols; fi += 3) c.fillRect(x0 + fi * colW - Math.ceil(gapX / 2) - 1, top, Math.max(1, Math.round(d)), bot - top);
    }
    if (sw) {                                         // side windows: dimmer, rows climbing with the perspective
      var sc2 = Math.max(1, Math.floor((Math.abs(sw) - 2) / Math.max(3, Math.round(colW * 0.72))));
      var stepX = (Math.abs(sw) - 2) / sc2;
      for (var fy2 = top + mTop; fy2 + floorH <= bot; fy2 += floorH) {
        for (var k = 0; k < sc2; k++) {
          if (R() > K.lit * 0.9) continue;
          var px = sw > 0 ? ex + 1 + k * stepX : ex - 1 - (k + 1) * stepX;
          var lift = Math.round(rise * ((k + 0.5) / sc2));
          var sw2 = { c: c, x: Math.round(px), y: fy2 + lift, w: Math.max(1, Math.round(stepX) - gapX), h: floorH - gapY,
            col: K.pal[(R() * K.pal.length) | 0], off: C.side1, a: alpha * 0.55, lvl: 1, target: 1, fx: 0, faulty: false, d: d };
          paint(sw2);
          sc.wins.push(sw2);
        }
      }
    }
    if (T.pyramid) drawPyramid(c, x, w, top, sw, rise, Math.round(T.pyramid * d), sc, layer, d);
    else drawRoof(c, T, x, w, top, sw, rise, d, R, sc, layer, hazy);
  }

  function drawRoof(c, T, x, w, top, sw, rise, d, R, sc, layer, hazy) {
    var lh = Math.max(1, Math.round(d * 1.2));
    c.fillStyle = hazy ? 'rgba(140,150,210,0.22)' : 'rgba(160,180,235,0.35)';
    c.fillRect(x, top, w, lh);
    var boxes = 1 + ((R() * 2) | 0);                 // plant rooms on the roof, against the sky
    for (var i = 0; i < boxes; i++) {
      var bw = Math.round(w * (0.18 + R() * 0.22)), bh = Math.round((4 + R() * 7) * sc.u * d);
      var bx = x + Math.round(R() * (w - bw));
      c.fillStyle = hazy ? '#1c2252' : '#10153a';
      c.fillRect(bx, top - bh, bw, bh);
    }
    if (T.redRoof) {                                  // a red-lit parapet, as on the tall towers in the photo
      c.fillStyle = 'rgba(255,70,60,0.30)';
      c.fillRect(x - Math.round(2 * d), top - Math.round(2 * d), w + Math.round(4 * d), Math.round(5 * d));
      c.fillStyle = 'rgba(255,92,78,0.95)';
      c.fillRect(x, top, w, lh);
    }
    var ax = T.x, ay = T.top;                          // aircraft lights at the corners
    sc.av.push({ x: ax + 3, y: ay - 1, layer: layer, delay: R() * 2.6 });
    sc.av.push({ x: ax + T.w - 3, y: ay - 1, layer: layer, delay: R() * 2.6 });
  }

  function drawPyramid(c, x, w, top, sw, rise, ph, sc, layer, d) {
    var ax = x + w / 2 + sw / 2, ay = top - ph + rise / 2;
    var g = c.createLinearGradient(0, ay, 0, top);
    g.addColorStop(0, '#eef2fb'); g.addColorStop(0.5, '#bcc6de'); g.addColorStop(1, '#7c88ad');
    c.fillStyle = g;
    c.beginPath(); c.moveTo(x, top); c.lineTo(ax, ay); c.lineTo(x + w, top); c.closePath(); c.fill();
    if (sw) {
      var ex = sw > 0 ? x + w : x;
      var g2 = c.createLinearGradient(0, ay, 0, top + rise);
      g2.addColorStop(0, '#a6b0cd'); g2.addColorStop(1, '#4b5679');
      c.fillStyle = g2;
      c.beginPath(); c.moveTo(ex, top); c.lineTo(ax, ay); c.lineTo(ex + sw, top + rise); c.closePath(); c.fill();
    }
    c.strokeStyle = 'rgba(40,52,96,0.22)';            // the glazing ribs
    c.lineWidth = Math.max(1, d * 0.8);
    for (var i = 1; i < 6; i++) {
      c.beginPath(); c.moveTo(ax, ay); c.lineTo(x + (w * i) / 6, top); c.stroke();
    }
    sc.av.push({ x: ax / d, y: ay / d - 1, layer: layer, strobe: true, delay: 0.4 });
  }

  function drawLow(c, L, d, R, sc) {
    var x = Math.round(L.x * sc.sx * d), w = Math.round(L.w * sc.sx * d), top = Math.round(L.top * sc.sy * d);
    var dep = Math.round(L.depth * sc.u * d), bot = Math.round(sc.H * d) + 2;
    var rg = c.createLinearGradient(0, top - dep, 0, top);
    rg.addColorStop(0, '#1a2250'); rg.addColorStop(1, '#252e60');
    c.fillStyle = rg;
    c.fillRect(x, top - dep, w, dep);
    for (var i = 0; i < 4; i++) {                     // roof plant and a lit rooflight or two
      var bw = Math.round(w * (0.06 + R() * 0.12)), bh = Math.max(2, Math.round(dep * (0.25 + R() * 0.35)));
      var bx = x + Math.round(R() * (w - bw)), by = top - dep + Math.round(R() * (dep - bh));
      c.fillStyle = R() < 0.3 ? 'rgba(255,214,150,0.55)' : '#121838';
      c.fillRect(bx, by, bw, bh);
    }
    var fg = c.createLinearGradient(0, top, 0, bot);
    fg.addColorStop(0, '#11163a'); fg.addColorStop(1, '#05081a');
    c.fillStyle = fg;
    c.fillRect(x, top, w, bot - top);
    c.fillStyle = 'rgba(150,170,230,0.28)';
    c.fillRect(x, top, w, Math.max(1, Math.round(d)));
    var floorH = Math.max(3, Math.round(7 * sc.u * d)), colW = Math.max(3, Math.round(6 * sc.u * d));
    var gapY = Math.max(1, Math.round(floorH * 0.4)), gapX = Math.max(1, Math.round(colW * 0.35));
    var cols = Math.floor((w - colW) / colW), x0 = x + Math.round(colW / 2);
    for (var fy = top + Math.round(floorH * 0.9); fy + floorH <= bot; fy += floorH) {
      var lit = R() < 0.3 ? 0.05 : 0.24;
      for (var ci = 0; ci < cols; ci++) {
        var on = R() < lit;
        var win = { c: c, x: x0 + ci * colW, y: fy, w: colW - gapX, h: floorH - gapY, col: R() < 0.85 ? '#ffd994' : '#eaf0ff',
          off: '#0f1434', a: 0.62 + 0.25 * R(), lvl: on ? 1 : 0, target: on ? 1 : 0, fx: 0, faulty: false, d: d };
        paint(win);
        sc.wins.push(win);
      }
    }
  }

  function paint(win) {
    var c = win.c;
    c.globalAlpha = 1;
    c.fillStyle = win.off;
    c.fillRect(win.x, win.y, win.w, win.h);
    if (win.lvl > 0.02) {
      c.globalAlpha = win.lvl * win.a;
      c.fillStyle = win.col;
      c.fillRect(win.x, win.y, win.w, win.h);
      c.globalAlpha = 1;
    }
  }

  // A soft glow round the lit windows: the windows drawn small, blurred by halving, laid back on top.
  function bloom(cv, wins, strength) {
    var k = 4, w = Math.max(2, Math.round(cv.width / k)), h = Math.max(2, Math.round(cv.height / k));
    var a = document.createElement('canvas'); a.width = w; a.height = h;
    var x = a.getContext('2d');
    for (var i = 0; i < wins.length; i++) {
      var n = wins[i];
      if (n.c.canvas !== cv || n.lvl < 0.5) continue;
      x.globalAlpha = n.a;
      x.fillStyle = n.col;
      x.fillRect(n.x / k, n.y / k, Math.max(0.6, n.w / k), Math.max(0.6, n.h / k));
    }
    var src = a;
    for (var s = 0; s < 2; s++) {                      // two halvings: a box blur of about 16 px
      var b = document.createElement('canvas');
      b.width = Math.max(1, src.width >> 1); b.height = Math.max(1, src.height >> 1);
      b.getContext('2d').drawImage(src, 0, 0, b.width, b.height);
      src = b;
    }
    var c = cv.getContext('2d');
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'lighter';
    c.globalAlpha = strength;
    c.imageSmoothingEnabled = true;
    c.drawImage(src, 0, 0, cv.width, cv.height);
    c.restore();
  }

  // -- clouds: soft sprites drifting on the compositor ------------------------------------------
  function cloud(cw, ch, R, low) {
    var k = 0.5, cv = document.createElement('canvas');
    cv.width = Math.max(2, Math.round(cw * k));
    cv.height = Math.max(2, Math.round(ch * k));
    var x = cv.getContext('2d');
    x.scale(k, k);
    var puffs = Math.max(12, Math.round(cw / 9));
    for (var i = 0; i < puffs; i++) {
      var f = R(), px = cw * (0.04 + 0.92 * f), taper = Math.sin(Math.PI * (0.04 + 0.92 * f));
      var r = ch * (0.16 + 0.3 * R()) * (0.4 + 0.6 * taper), py = ch * (0.62 - 0.3 * R() * taper);
      var g = x.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, 'rgba(0,0,0,0.58)'); g.addColorStop(0.55, 'rgba(0,0,0,0.26)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g;
      x.beginPath(); x.arc(px, py, r, 0, TAU); x.fill();
    }
    for (var j = 0; j < 7; j++) {                     // long thin streaks
      var sx = cw * (0.1 + 0.8 * R()), sy = ch * (0.45 + 0.4 * R()), sr = cw * (0.12 + 0.2 * R());
      x.save(); x.translate(sx, sy); x.scale(1, 0.09 + R() * 0.08);
      var g2 = x.createRadialGradient(0, 0, 0, 0, 0, sr);
      g2.addColorStop(0, 'rgba(0,0,0,0.42)'); g2.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g2; x.beginPath(); x.arc(0, 0, sr, 0, TAU); x.fill(); x.restore();
    }
    x.globalCompositeOperation = 'source-in';         // colour: dark above, lit by the city below
    var cg = x.createLinearGradient(0, 0, 0, ch);
    if (low) { cg.addColorStop(0, '#221f52'); cg.addColorStop(0.45, '#3c3172'); cg.addColorStop(0.75, '#7d6299'); cg.addColorStop(1, '#c09bc4'); }
    else { cg.addColorStop(0, '#0b1138'); cg.addColorStop(0.45, '#1a2257'); cg.addColorStop(0.75, '#5b66b5'); cg.addColorStop(1, '#9ca6e8'); }
    x.fillStyle = cg;
    x.fillRect(0, 0, cw, ch);
    return cv;
  }

  function makeClouds(box, sc, R) {
    var W = sc.W, H = sc.H, u = sc.u, n = Math.round(clamp(W / 170, 5, 12));
    for (var i = 0; i < n; i++) {
      var low = i % 3 === 2;
      var cw = Math.round(W * (0.3 + R() * 0.32)), ch = Math.round((58 + R() * 80) * u);
      var y = Math.round(H * (low ? 0.17 + R() * 0.1 : 0.01 + R() * 0.17));
      var cv = cloud(cw, ch, R, low);
      cv.className = 'sk-cloud';
      cv.style.width = cw + 'px';
      cv.style.height = ch + 'px';
      cv.style.top = y + 'px';
      var speed = (low ? 9 + R() * 4 : 13 + R() * 9) * u, dist = W + cw, dur = dist / speed, phase = R();
      cv.style.setProperty('--from', -cw + 'px');
      cv.style.setProperty('--to', W + 'px');
      cv.style.setProperty('--still', Math.round(-cw + phase * dist) + 'px');
      cv.style.animationDuration = dur.toFixed(1) + 's';
      cv.style.animationDelay = (-phase * dur).toFixed(1) + 's';
      box.appendChild(cv);
    }
  }

  function placeLights(box, list) {
    for (var i = 0; i < list.length; i++) {
      var a = list[i], e = document.createElement('i');
      e.className = 'sk-av' + (a.strobe ? ' strobe' : '');
      e.style.left = a.x.toFixed(1) + 'px';
      e.style.top = a.y.toFixed(1) + 'px';
      e.style.animationDelay = (-a.delay).toFixed(2) + 's';
      box.appendChild(e);
    }
  }

  // -- build the scene for this screen size -----------------------------------------------------
  function build() {
    var t0 = now();
    release();
    var W = Math.max(320, Math.round(host.clientWidth)), H = Math.max(320, Math.round(host.clientHeight));
    var dpr = window.devicePixelRatio || 1;
    var sc = { W: W, H: H, sx: W / 1440, sy: H / 900, dN: Math.min(dpr, 1.5), dL: Math.min(dpr, 1.25),
      wins: [], floors: [], near: [], av: [], lines: [] };
    sc.u = clamp(Math.sqrt(sc.sx * sc.sy), 0.55, 1.4);
    sc.hz = Math.round(H * 0.47);
    var R = rng(20261216);

    var base = makeCanvas('sk-layer sk-base', W, H, 1);
    var b = base.getContext('2d');
    drawSky(b, W, H, sc.hz, sc.u, R);
    drawFarCity(b, W, H, sc.hz, sc.u, R);
    b.setTransform(1, 0, 0, 1, 0, 0);
    for (var i = 0; i < MID.length; i++) drawTower(b, place(MID[i], sc), 1, R, sc, 'mid', true);

    var clouds = div('sk-layer sk-clouds');
    makeClouds(clouds, sc, R);

    var near = makeCanvas('sk-layer sk-near', W, H, sc.dN);
    var n = near.getContext('2d');
    for (var j = 0; j < NEAR.length; j++) {
      var p = place(NEAR[j], sc);
      sc.near.push(p);
      drawTower(n, p, sc.dN, R, sc, 'near', false);
    }
    for (var k = 0; k < LOW.length; k++) drawLow(n, LOW[k], sc.dN, R, sc);
    bloom(base, sc.wins, 0.35);
    bloom(near, sc.wins, 0.55);

    var avMid = div('sk-layer sk-avs'), avNear = div('sk-layer sk-avs');
    placeLights(avMid, sc.av.filter(function (a) { return a.layer === 'mid'; }));
    placeLights(avNear, sc.av.filter(function (a) { return a.layer === 'near'; }));

    var l1 = makeCanvas('sk-layer sk-lines', W, H, sc.dL), l2 = makeCanvas('sk-layer sk-lines', W, H, sc.dL);
    var frag = document.createDocumentFragment();
    [base, clouds, avMid, l1, near, avNear, l2].forEach(function (e) { frag.appendChild(e); });
    host.appendChild(frag);

    sc.l1 = l1.getContext('2d');
    sc.l2 = l2.getContext('2d');
    var lines = W < 700 ? LINES.filter(function (L, i) { return i !== 1 && i !== 5; }) : LINES;
    sc.lines = lines.map(function (L, i) {
      var ranges = (L.behind || []).map(function (ix) {
        var t = sc.near[ix];
        return t ? [Math.min(t.x, t.x + t.side), Math.max(t.x + t.w, t.x + t.w + t.side)] : null;
      }).filter(Boolean);
      return { L: L, p1: i * 1.7 + 0.3, p2: i * 2.9 + 1.1, pb: i * 0.9, ranges: ranges, hue: HUES[L.hue] };
    });
    scene = sc;
    choosePool();
    initFx(sc);
    STAT.built++;
    STAT.size = W + 'x' + H;
    STAT.windows = sc.wins.length;
    host.classList.add('sk-ready');                 // shown as drawn: no fade-in (17 Dec)
    STAT.buildMs = Math.round(now() - t0);
  }

  function release() {
    var cs = host.querySelectorAll('canvas');
    for (var i = 0; i < cs.length; i++) { cs[i].width = 0; cs[i].height = 0; }
    while (host.firstChild) host.removeChild(host.firstChild);
    host.classList.remove('sk-ready');
    if (scene) STAT.released++;
    scene = null;
  }

  // Windows the sign-in panels do not cover: the flicker happens where it can be seen.
  function choosePool() {
    var sc = scene;
    if (!sc) return;
    var boxes = [];
    var stacked = window.innerWidth < 1200 || window.innerHeight < 560;
    if (!stacked) ['.si-brand', '.si-panel', '.si-ptab'].forEach(function (s) {
      var e = signin.querySelector(s);
      if (e) { var r = e.getBoundingClientRect(); if (r.width) boxes.push(r); }
    });
    var vis = sc.wins.filter(function (w) {
      var x = w.x / w.d, y = w.y / w.d, x2 = x + w.w / w.d, y2 = y + w.h / w.d;
      w.vis = false;
      if (x2 < 0 || x > sc.W || y > sc.H) return false;
      for (var i = 0; i < boxes.length; i++) {
        var r = boxes[i];
        if (x2 > r.left - 6 && x < r.right + 6 && y2 > r.top - 6 && y < r.bottom + 6) return false;
      }
      w.vis = true;
      return true;
    });
    var few = vis.length < 60;
    sc.pool = few ? sc.wins : vis;
    sc.floorPool = sc.floors.filter(function (fl) {
      var lit = 0;
      for (var i = 0; i < fl.length; i++) if (fl[i].target && (few || fl[i].vis)) lit++;
      return lit >= 4;
    });
    STAT.visibleWindows = vis.length;
  }

  function initFx(sc) {
    sc.fading = []; sc.acc = 0; sc.floorFx = null; sc.nextFloor = 1.2 + Math.random() * 2; sc.faulty = [];
    var want = Math.min(56, Math.max(10, Math.round(sc.pool.length * 0.012)));
    for (var tries = 0; sc.faulty.length < want && tries < want * 8; tries++) {
      var w = sc.pool[(Math.random() * sc.pool.length) | 0];
      if (!w.target || w.faulty) continue;
      w.faulty = true;
      sc.faulty.push({ w: w, next: Math.random() * 5, until: 0 });
    }
  }

  // -- per frame --------------------------------------------------------------------------------
  function updateWindows(sc, t, dt) {
    var dirty = [], i, w;
    sc.acc += dt * 4.5;                               // a few lights go on or off each second
    while (sc.acc >= 1) {
      sc.acc -= 1;
      w = sc.pool[(Math.random() * sc.pool.length) | 0];
      if (w.fx || w.faulty) continue;
      w.target = w.target ? 0 : 1;
      w.fx = 1;
      sc.fading.push(w);
    }
    for (i = sc.fading.length - 1; i >= 0; i--) {
      w = sc.fading[i];
      w.lvl += (w.target - w.lvl) * Math.min(1, dt * 9);
      if (Math.abs(w.target - w.lvl) < 0.03) { w.lvl = w.target; w.fx = 0; sc.fading.splice(i, 1); }
      dirty.push(w);
    }
    for (i = 0; i < sc.faulty.length; i++) {          // tired tubes: a burst of flicker, then steady
      var q = sc.faulty[i];
      w = q.w;
      if (t >= q.next && t >= q.until) { q.until = t + 0.25 + Math.random() * 1.1; q.next = q.until + 1.5 + Math.random() * 7; }
      if (t < q.until) { w.lvl = Math.random() < 0.55 ? 1 : 0.08 + Math.random() * 0.35; dirty.push(w); }
      else if (w.lvl !== w.target) { w.lvl = w.target; dirty.push(w); }
    }
    if (!sc.floorFx && t >= sc.nextFloor && sc.floorPool.length) {   // now and then a whole floor stutters
      sc.floorFx = { fl: sc.floorPool[(Math.random() * sc.floorPool.length) | 0], until: t + 0.5 + Math.random() * 0.5, step: -1 };
    }
    if (sc.floorFx) {
      var F = sc.floorFx, done = t >= F.until, step = Math.floor(t * 15);
      if (done || step !== F.step) {
        var lvl = done ? null : (Math.random() < 0.5 ? 0.15 + Math.random() * 0.25 : 1);
        for (i = 0; i < F.fl.length; i++) {
          w = F.fl[i];
          if (!w.target || w.fx || w.faulty) continue;
          w.lvl = done ? w.target : lvl;
          dirty.push(w);
        }
        F.step = step;
      }
      if (done) { sc.floorFx = null; sc.nextFloor = t + 2.5 + Math.random() * 3.5; }
    }
    for (i = 0; i < dirty.length; i++) paint(dirty[i]);
    STAT.changed += dirty.length;
  }

  function drawLines(sc, t) {
    var a = sc.l1, b = sc.l2, d = sc.dL;
    [a, b].forEach(function (c) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalCompositeOperation = 'source-over';
      c.clearRect(0, 0, c.canvas.width, c.canvas.height);
      c.setTransform(d, 0, 0, d, 0, 0);
      c.globalCompositeOperation = 'lighter';
      c.lineCap = 'butt';
      c.lineJoin = 'round';
    });
    for (var i = 0; i < sc.lines.length; i++) drawLine(sc, sc.lines[i], t, a, b);
  }

  function behindAt(P, x) {
    for (var i = 0; i < P.ranges.length; i++) if (x >= P.ranges[i][0] && x <= P.ranges[i][1]) return true;
    return false;
  }

  function drawLine(sc, P, t, back, front) {
    var L = P.L, W = sc.W, H = sc.H, step = Math.max(10, 14 * sc.u);
    var runs = [], run = null, prevX = 0, prevY = 0, prevB = false, len = 0;
    for (var x = -0.12 * W; x <= 1.12 * W + step; x += step) {
      var f = x / W;
      var y = L.y + L.tilt * (f - 0.5) + L.a1 * Math.sin(TAU * L.k1 * f + P.p1 + TAU * L.w1 * t) +
        L.a2 * Math.sin(TAU * L.k2 * f + P.p2 - TAU * L.w2 * t);
      if (L.swoop) {
        var cx = L.swoop.x + 0.02 * Math.sin(TAU * 0.035 * t + P.p1), q = (f - cx) / L.swoop.s;
        y += L.swoop.a * (0.88 + 0.12 * Math.sin(TAU * 0.05 * t)) * Math.exp(-q * q);
      }
      y *= H;
      var bh = behindAt(P, x);
      if (!run) { run = { b: bh, s0: 0, pts: [x, y] }; }
      else {
        if (bh !== prevB) {                            // cut the line exactly at the tower's edge
          var edge = edgeBetween(P, prevX, x), k = (edge - prevX) / (x - prevX), ey = prevY + (y - prevY) * k;
          len += Math.sqrt((edge - prevX) * (edge - prevX) + (ey - prevY) * (ey - prevY));
          run.pts.push(edge, ey);
          runs.push(run);
          run = { b: bh, s0: len, pts: [edge, ey] };
          len += Math.sqrt((x - edge) * (x - edge) + (y - ey) * (y - ey));
        } else {
          len += Math.sqrt((x - prevX) * (x - prevX) + (y - prevY) * (y - prevY));
        }
        run.pts.push(x, y);
      }
      prevX = x; prevY = y; prevB = bh;
    }
    if (run) runs.push(run);
    var bright = 0.8 + 0.2 * Math.sin(TAU * 0.06 * t + P.pb);
    var period = (L.dash[0] + L.dash[1]) * sc.u, off = ((L.dir * -L.v * sc.u * t) % period + period) % period;
    for (var r = 0; r < runs.length; r++) {
      var R2 = runs[r];
      strokeRun(R2.b ? back : front, R2.pts, R2.s0, P, sc, bright * (R2.b ? 0.8 : 1), off, period);
    }
  }

  function edgeBetween(P, x0, x1) {
    var lo = Math.min(x0, x1), hi = Math.max(x0, x1);
    for (var i = 0; i < P.ranges.length; i++) {
      var a = P.ranges[i][0], b = P.ranges[i][1];
      if (a > lo && a <= hi) return a;
      if (b >= lo && b < hi) return b;
    }
    return (x0 + x1) / 2;
  }

  function strokeRun(c, pts, s0, P, sc, bright, off, period) {
    if (pts.length < 4) return;
    var path = new Path2D();
    path.moveTo(pts[0], pts[1]);
    for (var k = 2; k < pts.length; k += 2) path.lineTo(pts[k], pts[k + 1]);
    var h = P.hue, w = sc.u * P.L.wd;
    c.setLineDash([]);
    c.strokeStyle = 'rgba(' + h[0] + ',' + (0.05 * bright).toFixed(3) + ')'; c.lineWidth = 28 * w; c.stroke(path);
    c.strokeStyle = 'rgba(' + h[0] + ',' + (0.10 * bright).toFixed(3) + ')'; c.lineWidth = 13 * w; c.stroke(path);
    c.strokeStyle = 'rgba(' + h[1] + ',' + (0.30 * bright).toFixed(3) + ')'; c.lineWidth = 5 * w; c.stroke(path);
    c.strokeStyle = 'rgba(' + h[2] + ',' + (0.78 * bright).toFixed(3) + ')'; c.lineWidth = 1.6 * w; c.stroke(path);
    // Pulses travelling along the line: three dashes nested inside each other, so each pulse is
    // brightest in the middle and fades at both ends. The offset carries on across the cut at a tower.
    var L0 = P.L.dash[0] * sc.u, layers = [[1, 15, 0.12, 1], [0.55, 7, 0.30, 1], [0.25, 3, 0.95, 2]];
    c.lineCap = 'round';                               // soft pulse ends; the glow above keeps square ends at a tower's edge
    for (var i = 0; i < layers.length; i++) {
      var lk = L0 * layers[i][0];
      c.setLineDash([lk, period - lk]);
      c.lineDashOffset = off + s0 - (L0 - lk) / 2;
      c.strokeStyle = 'rgba(' + h[layers[i][3]] + ',' + (layers[i][2] * bright).toFixed(3) + ')';
      c.lineWidth = layers[i][1] * w;
      c.stroke(path);
    }
    c.setLineDash([]);
    c.lineCap = 'butt';
  }

  function frame(now) {
    raf = 0;
    if (!scene || !onScreen()) { STAT.running = false; return; }
    var t = now / 1000, dt = lastT ? Math.min(0.1, Math.max(0, t - lastT)) : 0.016;
    lastT = t;
    var t0 = performance.now();
    drawLines(scene, t);
    updateWindows(scene, t, dt);
    var ms = performance.now() - t0;
    STAT.drawMs = STAT.frames ? STAT.drawMs * 0.95 + ms * 0.05 : ms;
    STAT.frames++;
    raf = requestAnimationFrame(frame);
  }

  function needRebuild() {
    return !scene || Math.abs(host.clientWidth - scene.W) > 1 || Math.abs(host.clientHeight - scene.H) > 120;
  }

  function start() {
    if (!onScreen()) return;
    if (needRebuild()) build();
    STAT.reduced = reduced();
    if (STAT.reduced) {                               // one still frame
      if (raf) cancelAnimationFrame(raf);
      raf = 0; STAT.running = false;
      drawLines(scene, 0);
      return;
    }
    if (!raf) { lastT = 0; STAT.running = true; raf = requestAnimationFrame(frame); }
  }

  function stop(free) {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    STAT.running = false;
    if (free) release();
  }

  function check() {
    if (onScreen()) start();   // 17 Dec: at once, before the next frame (a 300 ms timer left the bare gradient on screen)
    else stop(!document.hidden);                                  // the desk opened: give the memory back
  }

  if (window.MutationObserver) new MutationObserver(check).observe(signin, { attributes: true, attributeFilter: ['class', 'style'] });
  document.addEventListener('visibilitychange', check);
  var rT = 0;
  window.addEventListener('resize', function () {
    clearTimeout(rT);
    rT = setTimeout(function () {
      if (!scene || !onScreen()) return;
      if (needRebuild()) { stop(false); build(); start(); } else { choosePool(); }
    }, 180);
  });
  if (reduceQ) {
    var onReduce = function () { if (scene && onScreen()) { stop(false); start(); } };
    if (reduceQ.addEventListener) reduceQ.addEventListener('change', onReduce); else if (reduceQ.addListener) reduceQ.addListener(onReduce);
  }
  check();   // the sign-in is on screen as this runs, so this draws the sky before the first paint (17 Dec)
  // the panels settle once the web fonts are in: aim the window flicker at what is really uncovered
  window.addEventListener('load', function () { if (scene && onScreen()) choosePool(); });
})();
