/* sales-scene.js (17 Dec 2026, Vick's ask via Zak): the five brokers drawn on the sales portal's
   sign-in page take their pose from Microsoft Teams. Available = typing at the PC, Busy = on the
   phone, Away = not at the desk, Offline = head down.

   The sales-scene edge function answers one word per desk ({"desks":{"robert":"type",...}}).
   This sets it as data-st on that desk's <g class="cs-bk" data-bk="..."> in the scene, and the
   CSS in sales.html does the rest. A desk with no word keeps the drawing as it always was (on the
   phone), and so does every desk when the function cannot be reached.

   It asks only while the sign-in page is on screen and the browser tab is visible: every 30
   seconds, 15 seconds after a failure, and straight away on coming back. After two minutes with
   no answer the poses go back to the plain drawing rather than show something stale. */
(function () {
  'use strict';
  var VERSION = '2026-12-17.1';
  var ENDPOINT = 'https://niadffxpxdohglcyagau.supabase.co/functions/v1/sales-scene';
  var POSES = { type: true, phone: true, away: true, down: true };
  var EVERY_MS = 30000, MIN_MS = 15000, MAX_MS = 300000, RETRY_MS = 15000, STALE_MS = 120000, TIMEOUT_MS = 10000;
  var timer = null, busy = false, lastOk = 0;
  var api = window.salesScene = { version: VERSION, answers: 0 };   // answers: how many replies (or failures) were handled

  function loginPage() { return document.getElementById('loginPage'); }
  function onScreen() {
    var p = loginPage();
    return !!p && p.classList.contains('active') && document.visibilityState !== 'hidden';
  }

  function apply(desks) {
    var gs = document.querySelectorAll('.cs-bk[data-bk]');
    for (var i = 0; i < gs.length; i++) {
      var g = gs[i], k = g.getAttribute('data-bk');
      var st = desks && Object.prototype.hasOwnProperty.call(desks, k) ? desks[k] : null;
      if (typeof st === 'string' && POSES[st] === true) {
        if (g.getAttribute('data-st') !== st) g.setAttribute('data-st', st);
      } else if (g.hasAttribute('data-st')) {
        g.removeAttribute('data-st');
      }
    }
  }

  function later(ms) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(tick, ms);
  }

  function settle(d) {
    busy = false;
    api.answers++;
    if (d && d.ok === true && d.desks && typeof d.desks === 'object') {
      lastOk = Date.now();
      apply(d.desks);
      var ms = Number(d.poll_seconds) * 1000;
      later(ms >= MIN_MS && ms <= MAX_MS ? ms : EVERY_MS);
    } else {
      if (Date.now() - lastOk > STALE_MS) apply(null);
      later(RETRY_MS);
    }
  }

  function tick() {
    timer = null;
    if (busy || !onScreen()) return;   // wake() starts it again when the page or the tab comes back
    busy = true;
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var cut = ctl ? setTimeout(function () { ctl.abort(); }, TIMEOUT_MS) : null;
    var done = function (d) { if (cut) clearTimeout(cut); settle(d); };
    try {
      fetch(ENDPOINT, { method: 'GET', cache: 'no-store', credentials: 'omit', mode: 'cors', signal: ctl ? ctl.signal : undefined })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(done, function () { done(null); });
    } catch (e) {
      done(null);
    }
  }

  function wake() {
    if (onScreen() && !timer && !busy) tick();
  }

  function start() {
    document.addEventListener('visibilitychange', wake);
    var p = loginPage();
    if (p && typeof MutationObserver === 'function') {
      new MutationObserver(wake).observe(p, { attributes: true, attributeFilter: ['class'] });
    }
    wake();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
