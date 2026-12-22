/* pricing-idle.js (CES, 22 Dec 2026). Signs the pricing portal out after 30 minutes with nobody at it.
 *
 * Zak, 22 Dec 2026: "Build the 30 min sign out on the pricing portal."
 *
 * Every CES page in a browser shares one sign-in, so the clock is shared too: portal-switch.js notes activity on the
 * other portals in the same place (localStorage ces_active_at), and somebody busy in Billing or in a second pricing tab
 * is not signed out by a pricing tab left open behind it. It works on the time of day, not a running timer, so a laptop
 * that was asleep for an hour signs out when it wakes.
 *
 * A pricebook load is never cut off: the sign-out waits for it (busy()), then goes ahead.
 *
 * API:  CesIdle.start({ up, busy, signOut })   up() the desk is open; busy() a load is running; signOut() end the session
 *       CesIdle.expired()                      true when the last activity in this browser was over 30 minutes ago
 *       CesIdle.touch()                        somebody is here (a sign-in)
 */
(function (root) {
  'use strict';
  var VERSION = '2026-12-22.1';
  var KEY = 'ces_active_at', LIMIT = 30 * 60 * 1000, WARN = 29 * 60 * 1000;
  var doc = root.document, O = null, local = 0, wrote = 0, box = null, done = false, back = null;

  function stored() { try { var n = Number(root.localStorage.getItem(KEY)); return n > 0 && n <= Date.now() + 60000 ? n : 0; } catch (_) { return 0; } }
  function last() { return Math.max(local, stored()); }
  function touch() {
    local = Date.now(); done = false;
    if (local - wrote > 5000 || wrote > local) { wrote = local; try { root.localStorage.setItem(KEY, String(local)); } catch (_) { /* private mode: this tab only */ } }
  }
  function expired() { var l = last(); return l > 0 && Date.now() - l >= LIMIT; }
  function hide() { if (box) { box.remove(); box = null; if (back && back.focus) try { back.focus(); } catch (_) { /* gone */ } back = null; } }
  function clock(ms) { var s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }

  function warn(left) {
    if (!box) {
      back = doc.activeElement;
      box = doc.createElement('div');
      box.id = 'idleWarn';
      box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-labelledby', 'idleTitle'); box.setAttribute('aria-describedby', 'idleWhy');
      box.style.cssText = 'position:fixed;inset:0;z-index:2147483600;display:grid;place-items:center;padding:20px;background:rgba(11,24,45,.55)';
      box.innerHTML = '<div style="width:min(420px,100%);background:#fff;color:#16242c;border-radius:14px;padding:26px 28px;box-shadow:0 24px 60px rgba(8,18,36,.35)">'
        + '<h2 id="idleTitle" style="margin:0 0 8px;font-size:20px;color:#0b2545">Still there?</h2>'
        + '<p id="idleWhy" style="margin:0 0 6px;font-size:15px;line-height:1.5">You have not used the portal for a while, so it is about to sign you out. Your meter and quote stay on this page.</p>'
        + '<p aria-hidden="true" style="margin:0 0 18px;font-size:28px;font-weight:700;font-variant-numeric:tabular-nums" id="idleLeft"></p>'
        + '<div style="display:flex;gap:10px;flex-wrap:wrap"><button type="button" class="act" id="idleStay">Stay signed in</button>'
        + '<button type="button" class="act ghost" id="idleOut">Sign out now</button></div></div>';
      doc.body.appendChild(box);
      doc.getElementById('idleStay').onclick = function () { touch(); hide(); };
      doc.getElementById('idleOut').onclick = function () { end(); };
      box.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { touch(); hide(); }
        if (e.key === 'Tab') { e.preventDefault(); var a = doc.getElementById('idleStay'), b = doc.getElementById('idleOut'); (doc.activeElement === a ? b : a).focus(); }
      });
      doc.getElementById('idleStay').focus();
    }
    doc.getElementById('idleLeft').textContent = clock(left);
  }
  function end() { hide(); done = true; O.signOut(); }
  function tick() {
    if (!O || done) return;
    if (!O.up()) { hide(); return; }
    var idle = Date.now() - last();
    if (idle < WARN) { hide(); return; }
    if (O.busy()) { hide(); return; }
    if (idle >= LIMIT) { end(); return; }
    warn(LIMIT - idle);
  }
  function seen() { if (!box && !(O && O.up() && expired())) touch(); }

  function start(o) {
    O = o;
    if (!last()) touch();
    ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach(function (ev) { doc.addEventListener(ev, seen, { passive: true, capture: true }); });
    doc.addEventListener('visibilitychange', function () { if (!doc.hidden) tick(); });
    root.setInterval(tick, 1000);
  }
  root.CesIdle = { VERSION: VERSION, start: start, expired: expired, touch: touch, _tick: tick };
})(window);
