/* pricing-mfa.js (CES, 18 Dec 2026). The emailed sign-in code step for the pricing portal (ISDP audit H3).
 *
 * After the password, a 6-digit code goes to a CES mailbox the person chose (never to the @portal.cesgb.com
 * sign-in names, which are not mailboxes). "Remember this device for 90 days" keeps a random device token in this
 * browser so the code is not asked again on it until the 90 days are up.
 *
 * WHERE THE RULE LIVES. Not here. The edge function mfa-email decides, and the database checks the session itself
 * (mfa_session_ok): the ECOES / Xoserve gate always asks it, the pricing engine once mfa_settings.enforce is on.
 * This file only draws the step. If it fails to load, pricing.html refuses to start the desk.
 *
 * API:  CesMfa.gate(sb, me)   -> Promise<boolean>   true once this session is verified (or the server says the
 *                                                    step is switched off); false if the person signs out instead
 *       CesMfa.manage(sb, me) -> opens "Sign-in codes": your address, remembered devices, and for portal admins
 *                                everybody's set-up with a reset button
 * Everything it draws sits under .mfa-root, because pricing.html styles every label and input on the page.
 */
(function (root) {
  'use strict';
  var VERSION = '2026-12-18.1';
  var STORE = 'ces-mfa-device';
  var FN = 'mfa-email';

  var CSS = ''
    + '.mfa-root{position:fixed;inset:0;z-index:6000;display:flex;align-items:flex-start;justify-content:center;overflow:auto;'
    + 'padding:8vh 16px 24px;background:rgba(9,20,38,.78);font-family:inherit;color:#16242c}'
    + '.mfa-root *{box-sizing:border-box}'
    + '.mfa-card{width:100%;max-width:440px;background:#fff;border-radius:14px;padding:26px 26px 22px;box-shadow:0 24px 60px rgba(0,0,0,.35)}'
    + '.mfa-card.wide{max-width:760px}'
    + '.mfa-root h2{margin:0 0 6px;font-size:20px;line-height:1.25;font-weight:800;color:#0b2545;letter-spacing:0;text-transform:none}'
    + '.mfa-root h3{margin:20px 0 8px;font-size:14px;font-weight:800;color:#0b2545;letter-spacing:0;text-transform:none}'
    + '.mfa-root p{margin:0 0 14px;font-size:14px;line-height:1.5;color:#3b4a57}'
    + '.mfa-root label.mfa-lab{display:block;margin:0 0 6px;font-size:13px;font-weight:700;color:#16242c;text-transform:none;letter-spacing:0}'
    + '.mfa-root input.mfa-in{display:block;width:100%;height:46px;padding:0 13px;border:1.5px solid #8794a4;border-radius:9px;'
    + 'font:inherit;font-size:16px;color:#16242c;background:#fff}'
    + '.mfa-root input.mfa-code{font-size:24px;letter-spacing:6px;font-weight:700;text-align:center;font-variant-numeric:tabular-nums}'
    + '.mfa-root input.mfa-in:focus{outline:3px solid #9cc2ff;outline-offset:1px;border-color:#1558d6}'
    + '.mfa-root label.mfa-check{display:flex;align-items:center;gap:9px;margin:14px 0 0;font-size:14px;font-weight:500;color:#16242c;'
    + 'text-transform:none;letter-spacing:0;cursor:pointer}'
    + '.mfa-root label.mfa-check input{width:18px;height:18px;flex:none;padding:0;margin:0}'
    + '.mfa-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:18px}'
    + '.mfa-root button.mfa-btn{height:44px;padding:0 18px;border-radius:9px;border:1.5px solid #1558d6;background:#1558d6;color:#fff;'
    + 'font:inherit;font-size:15px;font-weight:700;cursor:pointer}'
    + '.mfa-root button.mfa-btn:disabled{opacity:.55;cursor:default}'
    + '.mfa-root button.mfa-ghost{background:#fff;color:#1558d6}'
    + '.mfa-root button.mfa-link{height:auto;padding:4px 0;border:0;background:none;color:#1558d6;font:inherit;font-size:14px;'
    + 'font-weight:600;text-decoration:underline;cursor:pointer}'
    + '.mfa-root button.mfa-link:disabled{color:#5c6b73;text-decoration:none;cursor:default}'
    + '.mfa-root button:focus-visible{outline:3px solid #9cc2ff;outline-offset:2px}'
    + '.mfa-err{margin:14px 0 0;padding:10px 12px;border-radius:8px;background:#fdecea;color:#8c1d18;font-size:14px;line-height:1.45}'
    + '.mfa-ok{margin:14px 0 0;padding:10px 12px;border-radius:8px;background:#e8f5ec;color:#12582a;font-size:14px;line-height:1.45}'
    + '.mfa-foot{margin-top:18px;padding-top:14px;border-top:1px solid #e1e6ee;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}'
    + '.mfa-root table{width:100%;border-collapse:collapse;font-size:13.5px}'
    + '.mfa-root th{text-align:left;padding:7px 8px;border-bottom:2px solid #d5dce6;color:#3b4a57;font-weight:700;text-transform:none;letter-spacing:0}'
    + '.mfa-root td{padding:7px 8px;border-bottom:1px solid #e9edf3;vertical-align:middle;color:#16242c}'
    + '.mfa-scroll{max-height:46vh;overflow:auto;border:1px solid #e1e6ee;border-radius:9px}'
    + '.mfa-mute{color:#5c6b73}';

  function addCss() {
    if (document.getElementById('mfaCss')) return;
    var st = document.createElement('style');
    st.id = 'mfaCss';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  function h(tag, attrs, kids) {
    var e = document.createElement(tag), k;
    for (k in (attrs || {})) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'on') { for (var ev in attrs.on) e.addEventListener(ev, attrs.on[ev]); }
      else if (attrs[k] === true) e.setAttribute(k, '');
      else if (attrs[k] !== false && attrs[k] != null) e.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function readStore() { try { return JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (_) { return {}; } }
  function deviceFor(uid) { var s = readStore(); return typeof s[uid] === 'string' ? s[uid] : ''; }
  function keepDevice(uid, token) { try { var s = readStore(); s[uid] = token; localStorage.setItem(STORE, JSON.stringify(s)); } catch (_) { /* private mode: asked again next time */ } }
  function dropDevice(uid) { try { var s = readStore(); delete s[uid]; localStorage.setItem(STORE, JSON.stringify(s)); } catch (_) { /* nothing kept */ } }
  function deviceLabel() {
    var ua = navigator.userAgent || '';
    var b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    var o = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone or iPad' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'a computer';
    return b + ' on ' + o;
  }
  function when(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  /** One call to the edge function. supabase-js hides a refusal's words in error.context, so read them out. */
  async function call(sb, body) {
    var r = await sb.functions.invoke(FN, { body: body });
    if (r.error) {
      var msg = 'The sign-in code service did not answer. Check your connection and try again.', status = 0;
      try {
        status = (r.error.context && r.error.context.status) || 0;
        var j = await r.error.context.json();
        if (j && j.error) msg = j.error;
      } catch (_) { /* keep the plain words */ }
      var e = new Error(msg); e.status = status; throw e;
    }
    return r.data || {};
  }

  function overlay(wide) {
    addCss();
    var card = h('div', { class: 'mfa-card' + (wide ? ' wide' : '') });
    var rootEl = h('div', { class: 'mfa-root', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'mfaTitle' }, [card]);
    document.body.appendChild(rootEl);
    return { root: rootEl, card: card, close: function () { if (rootEl.parentNode) rootEl.parentNode.removeChild(rootEl); } };
  }
  function note(card, kind, text) {
    var old = card.querySelector('.mfa-err,.mfa-ok');
    if (old) old.parentNode.removeChild(old);
    if (!text) return;
    var n = h('div', { class: kind === 'ok' ? 'mfa-ok' : 'mfa-err', role: kind === 'ok' ? 'status' : 'alert', text: text });
    var foot = card.querySelector('.mfa-foot');
    if (foot) card.insertBefore(n, foot); else card.appendChild(n);
  }
  function busy(btn, on, words) {
    if (!btn) return;
    if (on) { btn.dataset.words = btn.textContent; btn.textContent = words || 'Working...'; btn.disabled = true; }
    else { btn.textContent = btn.dataset.words || btn.textContent; btn.disabled = false; }
  }

  /**
   * The step itself. Resolves true when the session is verified.
   * opts.signOut: what "Use a different login" does (pricing.html passes its own signOut).
   */
  function gate(sb, me, opts) {
    opts = opts || {};
    var uid = (me && me.user_id) || '';
    return new Promise(function (resolve) {
      var ui = null, st = null, resendAt = 0, timer = null;
      function done(ok) { if (timer) clearInterval(timer); if (ui) ui.close(); resolve(ok); }
      function foot() {
        return h('div', { class: 'mfa-foot' }, [
          h('button', { class: 'mfa-link', type: 'button', text: 'Use a different login', on: { click: function () {
            if (typeof opts.signOut === 'function') opts.signOut(); done(false);
          } } }),
          h('span', { class: 'mfa-mute', style: 'font-size:12.5px', text: 'Sign-in codes ' + VERSION }),
        ]);
      }
      function draw(kids) {
        if (!ui) ui = overlay(false);
        ui.card.textContent = '';
        kids.concat([foot()]).forEach(function (k) { ui.card.appendChild(k); });
        var first = ui.card.querySelector('input.mfa-in, button.mfa-btn');
        if (first) setTimeout(function () { try { first.focus(); } catch (_) { /* gone */ } }, 30);
      }
      function failed(e, retry) {
        draw([
          h('h2', { id: 'mfaTitle', text: 'Sign-in code' }),
          h('p', { text: 'The pricing portal asks for a code from your CES email as well as your password.' }),
          h('div', { class: 'mfa-err', role: 'alert', text: e.message }),
          h('div', { class: 'mfa-row' }, [h('button', { class: 'mfa-btn', type: 'button', text: 'Try again', on: { click: retry } })]),
        ]);
      }

      function codeStep(kind, sentTo, minutes) {
        var input = h('input', { class: 'mfa-in mfa-code', id: 'mfaCode', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code',
          maxlength: '7', 'aria-describedby': 'mfaCodeHelp', placeholder: '000 000' });
        var remember = h('input', { type: 'checkbox', id: 'mfaRemember' });
        var go = h('button', { class: 'mfa-btn', type: 'button', id: 'mfaGo', text: 'Sign in' });
        var again = h('button', { class: 'mfa-link', type: 'button', id: 'mfaAgain', text: 'Send a new code' });
        resendAt = Date.now() + 30000;
        function tick() {
          var left = Math.ceil((resendAt - Date.now()) / 1000);
          again.disabled = left > 0;
          again.textContent = left > 0 ? 'Send a new code (in ' + left + 's)' : 'Send a new code';
        }
        if (timer) clearInterval(timer);
        timer = setInterval(tick, 1000); tick();
        async function submit() {
          var code = input.value.replace(/\D/g, '');
          if (code.length !== 6) { note(ui.card, 'err', 'Enter the 6 digits from the email.'); input.focus(); return; }
          busy(go, true, 'Checking...');
          try {
            var out = await call(sb, { action: kind === 'enrol' ? 'enrol_verify' : 'verify', code: code, remember: remember.checked, label: deviceLabel() });
            if (out.device && out.device.token) keepDevice(uid, out.device.token);
            done(true);
          } catch (e) {
            busy(go, false);
            note(ui.card, 'err', e.message);
            input.select();
          }
        }
        go.addEventListener('click', submit);
        input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') submit(); });
        again.addEventListener('click', async function () {
          again.disabled = true;
          try {
            var out = kind === 'enrol' ? await call(sb, { action: 'enrol_start', email: st.pendingEmail }) : await call(sb, { action: 'challenge' });
            resendAt = Date.now() + 30000; tick();
            note(ui.card, 'ok', 'A new code is on its way to ' + out.sent_to + '. The earlier one no longer works.');
            input.value = ''; input.focus();
          } catch (e) { note(ui.card, 'err', e.message); again.disabled = false; }
        });
        draw([
          h('h2', { id: 'mfaTitle', text: 'Enter your sign-in code' }),
          h('p', { id: 'mfaCodeHelp', text: 'We emailed a 6-digit code to ' + sentTo + '. It works once and runs out in ' + (minutes || 10) + ' minutes.' }),
          h('label', { class: 'mfa-lab', for: 'mfaCode', text: 'Code' }),
          input,
          h('label', { class: 'mfa-check', for: 'mfaRemember' }, [remember, 'Remember this device for ' + ((st && st.remember_days) || 90) + ' days']),
          h('div', { class: 'mfa-row' }, [go, again]),
        ]);
      }

      function enrolStep() {
        var domains = ((st && st.domains) || ['cesgb.com']).map(function (d) { return '@' + d; }).join(' or ');
        var input = h('input', { class: 'mfa-in', id: 'mfaEmail', type: 'email', autocomplete: 'email', spellcheck: 'false',
          placeholder: 'you' + domains.split(' ')[0], 'aria-describedby': 'mfaEmailHelp' });
        var go = h('button', { class: 'mfa-btn', type: 'button', id: 'mfaSend', text: 'Email me a code' });
        async function submit() {
          var email = input.value.trim();
          if (!email) { input.focus(); return; }
          busy(go, true, 'Sending...');
          try {
            var out = await call(sb, { action: 'enrol_start', email: email });
            st.pendingEmail = email;
            codeStep('enrol', out.sent_to, out.minutes);
          } catch (e) { busy(go, false); note(ui.card, 'err', e.message); input.focus(); }
        }
        go.addEventListener('click', submit);
        input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') submit(); });
        draw([
          h('h2', { id: 'mfaTitle', text: 'Set up your sign-in code' }),
          h('p', { text: 'The pricing portal now asks for a code from your email as well as your password. Tell us which CES mailbox to send your codes to. You only do this once.' }),
          h('label', { class: 'mfa-lab', for: 'mfaEmail', text: 'Your CES email address' }),
          input,
          h('p', { id: 'mfaEmailHelp', class: 'mfa-mute', style: 'margin:8px 0 0;font-size:13px', text: 'It must end in ' + domains + '. Your portal sign-in name is not a mailbox, so codes cannot go there.' }),
          h('div', { class: 'mfa-row' }, [go]),
        ]);
      }

      function challengeStep() {
        var go = h('button', { class: 'mfa-btn', type: 'button', id: 'mfaSend', text: 'Email me a code' });
        go.addEventListener('click', async function () {
          busy(go, true, 'Sending...');
          try { var out = await call(sb, { action: 'challenge' }); codeStep('signin', out.sent_to, out.minutes); }
          catch (e) { busy(go, false); note(ui.card, 'err', e.message); }
        });
        draw([
          h('h2', { id: 'mfaTitle', text: 'One more step' }),
          h('p', { text: 'To open the pricing portal we will email a 6-digit code to ' + st.email + '.' }),
          h('div', { class: 'mfa-row' }, [go]),
          h('p', { class: 'mfa-mute', style: 'margin:14px 0 0;font-size:13px', text: 'No longer use that mailbox? Ask a portal admin to reset your sign-in codes.' }),
        ]);
      }

      async function start() {
        try { st = await call(sb, { action: 'status', device: deviceFor(uid) }); }
        catch (e) { return failed(e, start); }
        if (st.verified) return done(true);
        if (deviceFor(uid)) dropDevice(uid);          // the token we held was not accepted: expired, forgotten or reset
        if (st.required === false) { console.warn('sign-in codes are switched off on the server (mfa_settings.ui_required)'); return done(true); }
        if (st.enrolled) challengeStep(); else enrolStep();
      }
      start();
    });
  }

  /** "Sign-in codes": your address, the devices you asked us to remember, and for admins everybody's set-up. */
  async function manage(sb, me) {
    var uid = (me && me.user_id) || '';
    var ui = overlay(true);
    function onKey(ev) { if (ev.key === 'Escape') shut(); }
    function shut() { document.removeEventListener('keydown', onKey); ui.close(); }
    document.addEventListener('keydown', onKey);               // Escape closes it wherever the focus is
    function closeBtn() { return h('button', { class: 'mfa-btn mfa-ghost', type: 'button', text: 'Close', on: { click: shut } }); }
    ui.card.appendChild(h('h2', { id: 'mfaTitle', text: 'Sign-in codes' }));
    ui.card.appendChild(h('p', { text: 'Loading...' }));
    var mine, people = null, st;
    try {
      st = await call(sb, { action: 'status', device: deviceFor(uid) });
      mine = await call(sb, { action: 'devices' });
      if (st.admin) people = (await call(sb, { action: 'admin_list' })).people || [];
    } catch (e) {
      ui.card.textContent = '';
      ui.card.appendChild(h('h2', { id: 'mfaTitle', text: 'Sign-in codes' }));
      ui.card.appendChild(h('div', { class: 'mfa-err', role: 'alert', text: e.message }));
      ui.card.appendChild(h('div', { class: 'mfa-row' }, [closeBtn()]));
      return;
    }
    function paint(msg) {
      ui.card.textContent = '';
      ui.card.appendChild(h('h2', { id: 'mfaTitle', text: 'Sign-in codes' }));
      ui.card.appendChild(h('p', { text: 'Your codes go to ' + (mine.email || 'no address yet') + '. To change the address, ask a portal admin to reset your sign-in codes, then set it up again the next time you sign in.' }));
      ui.card.appendChild(h('h3', { text: 'Devices we remember for you' }));
      var devs = mine.devices || [];
      if (!devs.length) ui.card.appendChild(h('p', { class: 'mfa-mute', text: 'None. You are asked for a code every time you sign in.' }));
      else {
        var tb = h('tbody');
        devs.forEach(function (d) {
          tb.appendChild(h('tr', null, [
            h('td', { text: d.label || 'A browser' }), h('td', { text: 'since ' + when(d.created_at) }), h('td', { text: 'until ' + when(d.expires_at) }),
            h('td', null, [h('button', { class: 'mfa-link', type: 'button', text: 'Forget', on: { click: async function () {
              try { await call(sb, { action: 'revoke_device', id: d.id }); mine = await call(sb, { action: 'devices' }); paint('That device will be asked for a code next time.'); }
              catch (e) { note(ui.card, 'err', e.message); }
            } } })]),
          ]));
        });
        ui.card.appendChild(h('div', { class: 'mfa-scroll' }, [h('table', null, [h('thead', null, [h('tr', null, [h('th', { text: 'Device' }), h('th', { text: 'Remembered' }), h('th', { text: 'Runs out' }), h('th', { text: '' })])]), tb])]));
      }
      if (people) {
        ui.card.appendChild(h('h3', { text: 'Everyone who can open the pricing portal' }));
        var pb = h('tbody');
        people.forEach(function (p) {
          pb.appendChild(h('tr', null, [
            h('td', { text: (p.name || p.login) + (p.banned ? ' (login disabled)' : '') }), h('td', { class: 'mfa-mute', text: p.login }),
            h('td', { text: p.email || 'not set up yet' }), h('td', { text: p.devices ? p.devices + ' remembered' : '' }),
            h('td', null, [p.email ? h('button', { class: 'mfa-link', type: 'button', text: 'Reset', on: { click: async function () {
              if (!root.confirm('Reset sign-in codes for ' + (p.name || p.login) + '? They will choose a mailbox again the next time they sign in, and their remembered devices are forgotten.')) return;
              try { await call(sb, { action: 'admin_reset', user_id: p.user_id }); people = (await call(sb, { action: 'admin_list' })).people || []; paint('Reset. ' + (p.name || p.login) + ' sets up again at the next sign-in.'); }
              catch (e) { note(ui.card, 'err', e.message); }
            } } }) : null]),
          ]));
        });
        ui.card.appendChild(h('div', { class: 'mfa-scroll' }, [h('table', null, [h('thead', null, [h('tr', null, [h('th', { text: 'Person' }), h('th', { text: 'Login' }), h('th', { text: 'Codes go to' }), h('th', { text: 'Devices' }), h('th', { text: '' })])]), pb])]));
      }
      ui.card.appendChild(h('div', { class: 'mfa-foot' }, [closeBtn(), h('span', { class: 'mfa-mute', style: 'font-size:12.5px', text: 'Sign-in codes ' + VERSION })]));
      if (msg) note(ui.card, 'ok', msg);
    }
    paint();
  }

  root.CesMfa = { VERSION: VERSION, gate: gate, manage: manage, _deviceFor: deviceFor };
})(window);
