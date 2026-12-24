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
 * 20 Dec 2026 (Zak): THE NEW PASSWORD. Straight after the 6-digit code (or a remembered device), a login that has not
 * set a new password since the rule came in (mfa_settings.password_change_from) chooses one before the desk opens:
 * at least 8 characters with at least one symbol, typed twice, then Confirm. The database says who must
 * (mfa_password_status); the edge function pricing-password enforces the rule and makes the change through Supabase
 * Auth as the person (it refuses the old password, keeps this session, signs the login out everywhere else). The
 * database also refuses the pricing engine to any session that passed the code after the rule came in until the
 * new password is set, so skipping this step in the browser gets nobody anywhere.
 *
 * 24 Dec 2026 (Zak): THE SECURITY QUESTION. Every 3 months each login answers a security question, straight after the
 * emailed code. The first time it chooses one from a list. While it is due the database does not accept a remembered
 * device, so the code is always asked with it. All of it is decided in the database (mfa_question_status,
 * mfa_question_give), and mfa_session_ok() refuses a session that owes an answer.
 *
 * API:  CesMfa.gate(sb, me)   -> Promise<boolean>   true once this session is verified (or the server says the
 *                                                    step is switched off) and any new password is set; false if
 *                                                    the person signs out instead
 *       CesMfa.manage(sb, me) -> opens "Sign-in codes": your address, remembered devices, and for portal admins
 *                                everybody's set-up with a reset button
 * Everything it draws sits under .mfa-root, because pricing.html styles every label and input on the page.
 */
(function (root) {
  'use strict';
  var VERSION = '2026-12-24.1';
  var STORE = 'ces-mfa-device';
  var FN = 'mfa-email';
  var PW_FN = 'pricing-password';
  // 20 Dec 2026: the new password's rule. pricing-password enforces the same on the server, in the same words.
  var PW_MIN = 8, PW_MAX_BYTES = 72;
  var POUND = String.fromCharCode(163);

  var CSS = ''
    + '.mfa-root{position:fixed;inset:0;z-index:6000;display:flex;align-items:flex-start;justify-content:center;overflow:auto;'
    + 'padding:8vh 16px 24px;background:rgba(9,20,38,.78);font-family:inherit;color:#16242c}'
    + '.mfa-root *{box-sizing:border-box}'
    + '.mfa-card{width:100%;max-width:440px;background:#fff;border-radius:14px;padding:26px 26px 22px;box-shadow:0 24px 60px rgba(0,0,0,.35)}'
    + '.mfa-card.wide{max-width:960px}'
    + '.mfa-root h2{margin:0 0 6px;font-size:20px;line-height:1.25;font-weight:800;color:#0b2545;letter-spacing:0;text-transform:none}'
    + '.mfa-root h3{margin:20px 0 8px;font-size:14px;font-weight:800;color:#0b2545;letter-spacing:0;text-transform:none}'
    + '.mfa-root p{margin:0 0 14px;font-size:14px;line-height:1.5;color:#3b4a57}'
    + '.mfa-root label.mfa-lab{display:block;margin:0 0 6px;font-size:13px;font-weight:700;color:#16242c;text-transform:none;letter-spacing:0}'
    + '.mfa-root .mfa-in{display:block;width:100%;height:46px;padding:0 13px;border:1.5px solid #8794a4;border-radius:9px;'
    + 'font:inherit;font-size:16px;color:#16242c;background:#fff}'
    + '.mfa-root input.mfa-code{font-size:24px;letter-spacing:6px;font-weight:700;text-align:center;font-variant-numeric:tabular-nums}'
    + '.mfa-root .mfa-in:focus{outline:3px solid #9cc2ff;outline-offset:1px;border-color:#1558d6}'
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
    + '.mfa-mute{color:#5c6b73}'
    + '.mfa-root label.mfa-lab.mfa-gap{margin-top:14px}'
    + '.mfa-root input.mfa-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);border:0}'
    + '.mfa-rules{list-style:none;margin:14px 0 0;padding:0;font-size:13.5px;color:#3b4a57}'
    + '.mfa-rules li{display:flex;align-items:center;gap:9px;margin:0 0 7px;line-height:1.35}'
    + '.mfa-tick{flex:none;position:relative;width:17px;height:17px;border-radius:50%;border:2px solid #8794a4;background:#fff}'
    + '.mfa-rules li.ok{color:#12582a}'
    + '.mfa-rules li.ok .mfa-tick{border-color:#1a7f3c;background:#1a7f3c}'
    + '.mfa-rules li.ok .mfa-tick:after{content:"";position:absolute;left:4px;top:1px;width:4px;height:8px;border:solid #fff;'
    + 'border-width:0 2px 2px 0;transform:rotate(45deg)}'
    + '.mfa-hide{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}';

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

  /** One call to an edge function (mfa-email unless named). supabase-js hides a refusal's words in error.context,
   *  so read them out; the whole reply rides along as e.info (pricing-password flags reauth, need_current, same). */
  async function call(sb, body, fn) {
    var r = await sb.functions.invoke(fn || FN, { body: body });
    if (r.error) {
      var msg = fn === PW_FN ? 'The password service did not answer. Check your connection and try again.'
        : 'The sign-in code service did not answer. Check your connection and try again.', status = 0, j = null;
      try {
        status = (r.error.context && r.error.context.status) || 0;
        j = await r.error.context.json();
        if (j && j.error) msg = j.error;
      } catch (_) { /* keep the plain words */ }
      var e = new Error(msg); e.status = status; e.info = j || {}; throw e;
    }
    return r.data || {};
  }

  /** 20 Dec 2026: the new password's rule, checked as the person types. Characters are counted the way Supabase
   *  Auth counts them (an emoji is one); a symbol is anything that is not a letter, a digit or a space. */
  function pwCheck(a, b) {
    a = String(a == null ? '' : a); b = String(b == null ? '' : b);
    var bytes = 0;
    try { bytes = new TextEncoder().encode(a).length; } catch (_) { bytes = a.length; }
    return { len: Array.from(a).length >= PW_MIN, sym: /[^\p{L}\p{N}\s]/u.test(a), same: a !== '' && a === b, bytes: bytes };
  }
  /** The first thing wrong, in the server's words, and which box to go back to. null = fine. */
  function pwProblem(a, b) {
    var c = pwCheck(a, b);
    if (!a) return { text: 'Type a new password.', box: 1 };
    if (!c.len) return { text: 'The new password needs at least ' + PW_MIN + ' characters.', box: 1 };
    if (!c.sym) return { text: 'The new password needs at least one symbol, such as ! ' + POUND + ' $ % & * ? @ or #.', box: 1 };
    if (c.bytes > PW_MAX_BYTES) return { text: 'That password is too long. Use ' + PW_MAX_BYTES + ' characters or fewer.', box: 1 };
    if (!c.same) return { text: 'The two passwords are not the same. Type the new password again in both boxes.', box: 2 };
    return null;
  }
  /** Must this login set a new password now? The database decides (mfa_password_status, migration 20261220_01).
   *  No such function on the server = the rule is not installed there, so nothing is due. Any other failure throws:
   *  the desk does not open on a guess. */
  async function pwStatus(sb) {
    var r = await sb.rpc('mfa_password_status');
    if (r.error) {
      if (r.error.code === 'PGRST202') { console.warn('mfa_password_status is not on the server yet: no new password asked for'); return { due: false }; }
      var e = new Error('Could not check whether this login needs a new password. Check your connection and try again.');
      e.status = r.error.code; throw e;
    }
    return r.data || {};
  }

  /** 24 Dec 2026: the security question. fn not on the server yet = the rule is not installed, so nothing is due.
   *  Any other failure throws: the desk does not open on a guess. */
  async function qRpc(sb, fn, args) {
    var r = await sb.rpc(fn, args);
    if (r.error) {
      if (r.error.code === 'PGRST202' && fn === 'mfa_question_status') { console.warn('mfa_question_status is not on the server yet: no security question asked'); return { due: false }; }
      var e = new Error('Could not check your security question. Check your connection and try again.');
      e.status = r.error.code; throw e;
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
      var ui = null, st = null, qs = {}, resendAt = 0, timer = null;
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
            afterCode();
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
          h('p', { text: 'To open the pricing portal we will email a 6-digit code to ' + st.email + '.'
            + (qs.due ? ' Every 3 months we also ask a security question, straight after the code.' : '') }),
          h('div', { class: 'mfa-row' }, [go]),
          h('p', { class: 'mfa-mute', style: 'margin:14px 0 0;font-size:13px', text: 'No longer use that mailbox? Ask a portal admin to reset your sign-in codes.' }),
        ]);
      }

      // 20 Dec 2026 (Zak): the new password comes straight after the code is confirmed (or a remembered device lets
      // this browser skip the code). Only a login the database says must (mfa_password_status) sees it.
      // 24 Dec 2026 (Zak): and before that, every 3 months, the security question.
      async function afterCode() {
        try { qs = await qRpc(sb, 'mfa_question_status'); }
        catch (e) { return failed(e, afterCode); }
        if (qs.due === true) return qs.needs_code ? challengeStep() : questionStep();
        afterQuestion();
      }

      function questionStep() {
        var fresh = !qs.question;
        var form = h('form', { id: 'mfaQForm', novalidate: true, autocomplete: 'off' });
        var pick = fresh ? h('select', { class: 'mfa-in', id: 'mfaQPick' }, [h('option', { value: '', text: 'Choose a question' })]
          .concat((qs.choices || []).map(function (c) { return h('option', { value: c, text: c }); }))) : null;
        var input = h('input', { class: 'mfa-in', id: 'mfaQAns', type: 'text', autocomplete: 'off', autocapitalize: 'off',
          spellcheck: 'false', maxlength: '100', 'aria-describedby': 'mfaQHelp' });
        var go = h('button', { class: 'mfa-btn', type: 'submit', id: 'mfaQGo', text: fresh ? 'Save my answer' : 'Continue' });
        form.addEventListener('submit', async function (ev) {
          ev.preventDefault();
          if (go.disabled) return;
          if (pick && !pick.value) { note(ui.card, 'err', 'Choose a question from the list.'); pick.focus(); return; }
          if (!input.value.trim()) { note(ui.card, 'err', 'Type your answer.'); input.focus(); return; }
          note(ui.card, '', '');
          busy(go, true, 'Checking...');
          var out;
          try { out = await qRpc(sb, 'mfa_question_give', { p_answer: input.value, p_question: pick ? pick.value : null }); }
          catch (e) { out = { error: e.message }; }
          if (out.ok) return afterQuestion();
          busy(go, false);
          note(ui.card, 'err', out.error || 'That did not work. Try again.');
          if (out.locked) { go.disabled = true; input.disabled = true; } else { input.select(); input.focus(); }
        });
        (fresh ? [h('label', { class: 'mfa-lab', for: 'mfaQPick', text: 'Question' }), pick] : [])
          .concat([h('label', { class: 'mfa-lab' + (fresh ? ' mfa-gap' : ''), for: 'mfaQAns', text: fresh ? 'Your answer' : qs.question }), input,
            h('p', { id: 'mfaQHelp', class: 'mfa-mute', style: 'margin:8px 0 0;font-size:13px', text: 'Capitals, spaces and punctuation do not matter.'
              + (fresh ? ' It is stored scrambled, so nobody at CES can read it back to you.' : ' Forgotten it? Ask a portal admin to reset it.') }),
            h('div', { class: 'mfa-row' }, [go])]).forEach(function (k) { form.appendChild(k); });
        draw([
          h('h2', { id: 'mfaTitle', text: fresh ? 'Set up your security question' : 'Your security question' }),
          h('p', { text: fresh ? 'Choose a question only you can answer. We ask it every 3 months, along with the code sent to your email.'
            : 'We ask this every 3 months, along with the code sent to your email.' }),
          form,
        ]);
      }

      async function afterQuestion() {
        var pw;
        try { pw = await pwStatus(sb); }
        catch (e) { return failedPw(e); }
        if (pw && pw.due === true) return passwordStep();
        done(true);
      }
      function failedPw(e) {
        draw([
          h('h2', { id: 'mfaTitle', text: 'New password' }),
          h('p', { text: 'Your sign-in was accepted.' }),
          h('div', { class: 'mfa-err', role: 'alert', text: e.message }),
          h('div', { class: 'mfa-row' }, [h('button', { class: 'mfa-btn', type: 'button', id: 'mfaPwRetry', text: 'Try again', on: { click: afterQuestion } })]),
        ]);
      }
      function loginName() {
        var e = String((me && me.email) || '');
        return e.indexOf('@') > 0 ? e.slice(0, e.indexOf('@')) : '';
      }
      function ruleItem(id, words) {
        return h('li', { id: id }, [h('span', { class: 'mfa-tick', 'aria-hidden': 'true' }), h('span', { text: words }),
          h('span', { class: 'mfa-hide', text: ': not yet' })]);
      }
      function mark(li, good) {
        li.classList.toggle('ok', !!good);
        li.lastChild.textContent = good ? ': done' : ': not yet';
      }

      function passwordStep() {
        var who = loginName();
        var form = h('form', { id: 'mfaPwForm', novalidate: true });
        // The login name, hidden, so a password manager files the new password under the right login.
        var userBox = who ? h('input', { class: 'mfa-sr', type: 'text', name: 'username', autocomplete: 'username', value: who,
          readonly: true, tabindex: '-1', 'aria-hidden': 'true' }) : null;
        var first = h('label', { class: 'mfa-lab', for: 'mfaPw1', text: 'New password' });
        var p1 = h('input', { class: 'mfa-in', id: 'mfaPw1', name: 'new-password', type: 'password', autocomplete: 'new-password',
          spellcheck: 'false', 'aria-describedby': 'mfaPwRules' });
        var p2 = h('input', { class: 'mfa-in', id: 'mfaPw2', name: 'confirm-password', type: 'password', autocomplete: 'new-password',
          spellcheck: 'false' });
        var show = h('input', { type: 'checkbox', id: 'mfaPwShow' });
        var rLen = ruleItem('mfaRuleLen', 'At least ' + PW_MIN + ' characters');
        var rSym = ruleItem('mfaRuleSym', 'At least one symbol, such as ! ' + POUND + ' $ % & * ? @ #');
        var rSame = ruleItem('mfaRuleSame', 'Both boxes the same');
        var go = h('button', { class: 'mfa-btn', type: 'submit', id: 'mfaPwGo', text: 'Confirm new password' });
        var cur = null;
        function refresh() { var c = pwCheck(p1.value, p2.value); mark(rLen, c.len); mark(rSym, c.sym); mark(rSame, c.same); }
        function addCurrent() {
          // Only when Supabase Auth is set to want it (Authentication settings): then ask, above the new one.
          cur = h('input', { class: 'mfa-in', id: 'mfaPwCur', name: 'current-password', type: show.checked ? 'text' : 'password',
            autocomplete: 'current-password' });
          form.insertBefore(h('label', { class: 'mfa-lab', for: 'mfaPwCur', text: 'Your current password' }), first);
          form.insertBefore(cur, first);
          first.classList.add('mfa-gap');
        }
        p1.addEventListener('input', refresh);
        p2.addEventListener('input', refresh);
        show.addEventListener('change', function () {
          var t = show.checked ? 'text' : 'password';
          p1.type = t; p2.type = t; if (cur) cur.type = t;
        });
        form.addEventListener('submit', async function (ev) {
          ev.preventDefault();
          if (go.disabled) return;
          var bad = pwProblem(p1.value, p2.value);
          if (bad) { note(ui.card, 'err', bad.text); (bad.box === 2 ? p2 : p1).focus(); return; }
          if (cur && !cur.value) { note(ui.card, 'err', 'Type your current password as well.'); cur.focus(); return; }
          note(ui.card, '', '');
          busy(go, true, 'Saving...');
          try {
            var body = { action: 'set', password: p1.value, confirm: p2.value };
            if (cur) body.current_password = cur.value;
            await call(sb, body, PW_FN);
            p1.value = ''; p2.value = ''; if (cur) cur.value = '';
            doneStep();
          } catch (e) {
            busy(go, false);
            var info = e.info || {};
            if (info.reauth) return reauthStep(e.message);
            if (info.need_current && !cur) addCurrent();
            note(ui.card, 'err', e.message);
            if (info.need_current) { cur.select(); cur.focus(); }
            else { p1.select(); p1.focus(); }
          }
        });
        [userBox, first, p1, h('label', { class: 'mfa-lab mfa-gap', for: 'mfaPw2', text: 'Type the new password again' }), p2,
          h('label', { class: 'mfa-check', for: 'mfaPwShow' }, [show, 'Show passwords']),
          h('ul', { class: 'mfa-rules', id: 'mfaPwRules' }, [rLen, rSym, rSame]),
          h('div', { class: 'mfa-row' }, [go])].forEach(function (k) { if (k) form.appendChild(k); });
        draw([
          h('h2', { id: 'mfaTitle', text: 'Choose a new password' }),
          h('p', { text: 'One more step before the pricing portal opens: set a new password for this login. You only do this once.' }),
          h('p', { class: 'mfa-mute', style: 'font-size:13px', text: 'It becomes the password for every CES portal you sign in to as '
            + (who ? '"' + who + '"' : 'this login') + ', and anywhere else this login is signed in will be signed out.' }),
          form,
        ]);
        refresh();
      }

      function doneStep() {
        var go = h('button', { class: 'mfa-btn', type: 'button', id: 'mfaPwDone', text: 'Open the pricing portal' });
        go.addEventListener('click', function () { done(true); });
        draw([
          h('h2', { id: 'mfaTitle', text: 'Password changed' }),
          h('div', { class: 'mfa-ok', role: 'status', style: 'margin:0', text: 'Your new password is set. Use it from now on, for every CES portal you sign in to with this login.' }),
          h('p', { style: 'margin:14px 0 0', text: 'Anywhere else this login was signed in has been signed out.' }),
          h('div', { class: 'mfa-row' }, [go]),
        ]);
      }

      function reauthStep(msg) {
        var go = h('button', { class: 'mfa-btn', type: 'button', id: 'mfaPwReauth', text: 'Sign in again' });
        go.addEventListener('click', function () { if (typeof opts.signOut === 'function') opts.signOut(); done(false); });
        draw([
          h('h2', { id: 'mfaTitle', text: 'Sign in again first' }),
          h('p', { text: msg }),
          h('div', { class: 'mfa-row' }, [go]),
        ]);
      }

      async function start() {
        // While the security question is due a remembered device is not offered, so the code is asked with it.
        try {
          qs = await qRpc(sb, 'mfa_question_status');
          st = await call(sb, { action: 'status', device: qs.needs_code ? '' : deviceFor(uid) });
        } catch (e) { return failed(e, start); }
        if (st.verified && !qs.needs_code) return afterCode();
        if (deviceFor(uid) && !qs.needs_code) dropDevice(uid);          // the token we held was not accepted: expired, forgotten or reset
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
    var mine, people = null, asked = {}, st;
    try {
      st = await call(sb, { action: 'status', device: deviceFor(uid) });
      mine = await call(sb, { action: 'devices' });
      if (st.admin) { people = (await call(sb, { action: 'admin_list' })).people || []; asked = await qRpc(sb, 'mfa_question_admin'); }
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
            // 20 Dec 2026: who has set the new password (mfa_admin_overview, migration 20261220_01)
            h('td', { text: p.password_due === true ? 'not yet' : (p.password_changed_at ? 'set ' + when(p.password_changed_at) : '') }),
            // 24 Dec 2026: the security question, and a reset for a forgotten answer
            h('td', null, asked[p.user_id] ? ['answered ' + when(asked[p.user_id]) + ' ', h('button', { class: 'mfa-link', type: 'button', text: 'Reset question', on: { click: async function () {
              if (!root.confirm('Reset the security question for ' + (p.name || p.login) + '? They will choose a new one, after the emailed code, the next time they sign in.')) return;
              try { asked = await qRpc(sb, 'mfa_question_admin', { p_reset: p.user_id }); paint('Security question reset for ' + (p.name || p.login) + '.'); }
              catch (e) { note(ui.card, 'err', e.message); }
            } } })] : ['not set up yet']),
            h('td', null, [p.email ? h('button', { class: 'mfa-link', type: 'button', text: 'Reset codes', on: { click: async function () {
              if (!root.confirm('Reset sign-in codes for ' + (p.name || p.login) + '? They will choose a mailbox again the next time they sign in, and their remembered devices are forgotten.')) return;
              try { await call(sb, { action: 'admin_reset', user_id: p.user_id }); people = (await call(sb, { action: 'admin_list' })).people || []; paint('Reset. ' + (p.name || p.login) + ' sets up again at the next sign-in.'); }
              catch (e) { note(ui.card, 'err', e.message); }
            } } }) : null]),
          ]));
        });
        ui.card.appendChild(h('div', { class: 'mfa-scroll' }, [h('table', null, [h('thead', null, [h('tr', null, [h('th', { text: 'Person' }), h('th', { text: 'Login' }), h('th', { text: 'Codes go to' }), h('th', { text: 'Devices' }), h('th', { text: 'New password' }), h('th', { text: 'Security question' }), h('th', { text: '' })])]), pb])]));
      }
      ui.card.appendChild(h('div', { class: 'mfa-foot' }, [closeBtn(), h('span', { class: 'mfa-mute', style: 'font-size:12.5px', text: 'Sign-in codes ' + VERSION })]));
      if (msg) note(ui.card, 'ok', msg);
    }
    paint();
  }

  root.CesMfa = { VERSION: VERSION, gate: gate, manage: manage, _deviceFor: deviceFor, _pwCheck: pwCheck, _pwProblem: pwProblem };
})(window);
