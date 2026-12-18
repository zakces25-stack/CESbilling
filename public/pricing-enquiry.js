/* pricing-enquiry.js (CES, 18 Dec 2026). The ECOES / Xoserve gate on Price a meter (ISDP audit H11).
 *
 * CES: "have a button saying valid LOA on file or 'new business customer', and only then allows to price with
 * xoserve or ecoes. If not we price manually with our own details."
 *
 * So the card asks where the meter details come from. "Our own details" (the default) is today's desk: nothing is
 * searched and nothing is recorded. "ECOES / Xoserve" needs one of two things first:
 *   Valid LOA on file       an in-date LOA held in the desk for this meter's customer, ticked as checked
 *   New business customer   no LOA yet: who at the customer asked us for prices, when and how
 * Either way the search is written to the log BEFORE anything is looked up (who, when, which meter, which customer,
 * what it rests on). The Price button refuses while ECOES / Xoserve is chosen and no search is recorded for the
 * meter on screen, and the saved quote carries the search reference so the data can be found and deleted.
 *
 * WHERE THE RULE LIVES. In the database: enquiry_authorise() checks the LOA, the dates and that the session passed
 * the emailed sign-in code, and is the only thing that can write the log. This file is the form in front of it.
 *
 * API:  CesEnquiry.mount(sb, el, getMeter)  getMeter() -> { fuel: 'electricity'|'gas', meter_ref, customer_name } | null
 *       CesEnquiry.refresh()                the meter on screen changed: redraw (a recorded search is per meter)
 *       CesEnquiry.okToPrice()              false (with the reason on the card) when ECOES / Xoserve is chosen
 *                                           and no search is recorded for this meter
 *       CesEnquiry.tag()                    null, or { search_id, ref, service, basis } for the saved quote
 * Everything it draws sits under .enq-root, because pricing.html styles every label and input on the page.
 */
(function (root) {
  'use strict';
  var VERSION = '2026-12-18.1';
  var S = { sb: null, el: null, get: null, source: 'own', basis: null, permit: null, loas: null, uc: null, ucName: null, forRef: '', err: '', busy: false };

  var CSS = ''
    + '.enq-root{margin-top:14px;padding:14px 16px;border:1.5px solid #c9d3e0;border-radius:11px;background:#f7f9fc;color:#16242c}'
    + '.enq-root *{box-sizing:border-box}'
    + '.enq-root .enq-h{margin:0 0 10px;font-size:13px;font-weight:800;color:#0b2545;text-transform:none;letter-spacing:0}'
    + '.enq-root .enq-seg{display:flex;gap:8px;flex-wrap:wrap}'
    + '.enq-root button.enq-opt{height:40px;padding:0 14px;border-radius:9px;border:1.5px solid #8794a4;background:#fff;color:#16242c;'
    + 'font:inherit;font-size:14px;font-weight:600;cursor:pointer}'
    + '.enq-root button.enq-opt[aria-pressed=true]{border-color:#1558d6;background:#1558d6;color:#fff}'
    + '.enq-root button.enq-go{height:40px;padding:0 16px;border-radius:9px;border:1.5px solid #1558d6;background:#1558d6;color:#fff;'
    + 'font:inherit;font-size:14px;font-weight:700;cursor:pointer}'
    + '.enq-root button:disabled{opacity:.55;cursor:default}'
    + '.enq-root button:focus-visible,.enq-root input:focus-visible,.enq-root select:focus-visible{outline:3px solid #9cc2ff;outline-offset:2px}'
    + '.enq-root p{margin:10px 0 0;font-size:13.5px;line-height:1.5;color:#3b4a57}'
    + '.enq-root .enq-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin-top:12px}'
    + '.enq-root label.enq-lab{display:block;margin:0 0 5px;font-size:12.5px;font-weight:700;color:#16242c;text-transform:none;letter-spacing:0}'
    + '.enq-root input.enq-in,.enq-root select.enq-in{display:block;width:100%;height:40px;padding:0 10px;border:1.5px solid #8794a4;'
    + 'border-radius:8px;font:inherit;font-size:14px;color:#16242c;background:#fff}'
    + '.enq-root label.enq-check{display:flex;align-items:flex-start;gap:9px;margin:12px 0 0;font-size:13.5px;font-weight:500;line-height:1.45;'
    + 'color:#16242c;text-transform:none;letter-spacing:0;cursor:pointer}'
    + '.enq-root label.enq-check input{width:18px;height:18px;flex:none;padding:0;margin:1px 0 0}'
    + '.enq-root .enq-err{margin-top:12px;padding:9px 12px;border-radius:8px;background:#fdecea;color:#8c1d18;font-size:13.5px;line-height:1.45}'
    + '.enq-root .enq-ok{margin-top:12px;padding:10px 12px;border-radius:8px;background:#e8f5ec;color:#12582a;font-size:13.5px;line-height:1.5}'
    + '.enq-root .enq-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:14px}';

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
  function ukDate(iso) {
    if (!iso) return '';
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
    return m ? m[3] + '/' + m[2] + '/' + m[1] : String(iso);
  }
  function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function words(e) { return (e && (e.message || e.error_description)) || 'That did not work. Try again.'; }

  /** The meter on screen, in the terms the gate needs. */
  function meter() {
    var m = S.get ? S.get() : null;
    if (!m) return null;
    var fuel = m.fuel === 'gas' ? 'gas' : 'electricity';
    var ref = String(m.meter_ref || '').replace(/\D/g, '');
    var good = fuel === 'gas' ? /^\d{6,10}$/.test(ref) : /^\d{13}$/.test(ref);
    return { fuel: fuel, service: fuel === 'gas' ? 'xoserve' : 'ecoes', serviceName: fuel === 'gas' ? 'Xoserve' : 'ECOES',
             ref: ref, good: good, customer: String(m.customer_name || '').trim() };
  }
  function permitFits(m) { return !!(S.permit && m && S.permit.meter_ref === m.ref && S.permit.service === m.service); }

  async function loadLoas(m) {
    S.loas = null; S.uc = null; S.ucName = null;
    var r = await S.sb.from('crm_meters').select('uc_customer_id,customer_name').eq('mpan', m.ref).limit(5);
    if (r.error) throw r.error;
    var rows = (r.data || []).filter(function (x) { return x.uc_customer_id; });
    if (!rows.length) { S.loas = []; return; }
    S.uc = rows[0].uc_customer_id; S.ucName = rows[0].customer_name || null;
    var l = await S.sb.rpc('enquiry_loas', { p_uc_customer_id: S.uc });
    if (l.error) throw l.error;
    S.loas = l.data || [];
  }

  async function record(payload, btn) {
    S.err = ''; S.busy = true; if (btn) { btn.disabled = true; btn.textContent = 'Recording...'; }
    var r = await S.sb.rpc('enquiry_authorise', { p: payload });
    S.busy = false;
    if (r.error) { S.err = words(r.error); render(); return; }
    S.permit = r.data; S.basis = null;
    render();
  }

  function render() {
    if (!S.el) return;
    if (!document.getElementById('enqCss')) { var st = document.createElement('style'); st.id = 'enqCss'; st.textContent = CSS; document.head.appendChild(st); }
    var m = meter();
    if (!m) { S.el.textContent = ''; return; }
    if (m.ref !== S.forRef) { S.forRef = m.ref; S.permit = null; S.basis = null; S.loas = null; S.uc = null; S.err = ''; S.source = 'own'; }
    var box = h('div', { class: 'enq-root', id: 'enqRoot' });
    box.appendChild(h('div', { class: 'enq-h', text: 'Where do the meter details come from?' }));
    box.appendChild(h('div', { class: 'enq-seg', role: 'group', 'aria-label': 'Where the meter details come from' }, [
      h('button', { class: 'enq-opt', type: 'button', id: 'enqOwn', 'aria-pressed': String(S.source === 'own'), text: 'Our own details', on: { click: function () { S.source = 'own'; S.basis = null; S.err = ''; render(); } } }),
      h('button', { class: 'enq-opt', type: 'button', id: 'enqSvc', 'aria-pressed': String(S.source === 'enquiry'), text: 'ECOES / Xoserve', on: { click: function () { S.source = 'enquiry'; S.err = ''; render(); } } }),
    ]));

    if (S.source === 'own') {
      box.appendChild(h('p', { text: 'Pricing with what the customer, their bill or our own records gave us. Nothing is searched and nothing is recorded.' }));
    } else if (!m.good) {
      box.appendChild(h('div', { class: 'enq-err', role: 'alert', text: m.fuel === 'gas'
        ? 'A Xoserve search needs the MPRN (6 to 10 digits). Find or type the meter first.'
        : 'An ECOES search needs the full 13-digit MPAN. Find or type the meter first.' }));
    } else if (permitFits(m)) {
      box.appendChild(h('div', { class: 'enq-ok', role: 'status', id: 'enqPermit' }, [
        h('b', { text: 'Search ' + S.permit.ref + ' recorded. ' }),
        'You can use ' + m.serviceName + ' details for ' + m.ref + '. This quote is marked as using them, and anything kept from the search is deleted by ' + ukDate(S.permit.delete_after) + '.',
      ]));
    } else {
      box.appendChild(h('p', { text: 'Before anything is looked up on ' + m.serviceName + ' for ' + m.ref + ', say what the search rests on. It is logged with your name.' }));
      box.appendChild(h('div', { class: 'enq-seg', role: 'group', 'aria-label': 'What the search rests on', style: 'margin-top:10px' }, [
        h('button', { class: 'enq-opt', type: 'button', id: 'enqLoa', 'aria-pressed': String(S.basis === 'loa_on_file'), text: 'Valid LOA on file', on: { click: function () {
          S.basis = 'loa_on_file'; S.err = ''; render();
          if (S.loas === null) loadLoas(m).then(render, function (e) { S.loas = []; S.err = words(e); render(); });
        } } }),
        h('button', { class: 'enq-opt', type: 'button', id: 'enqNew', 'aria-pressed': String(S.basis === 'new_business'), text: 'New business customer', on: { click: function () { S.basis = 'new_business'; S.err = ''; render(); } } }),
      ]));

      var purpose = h('select', { class: 'enq-in', id: 'enqPurpose' }, [
        h('option', { value: '', text: 'Choose...' }), h('option', { value: 'review', text: 'Review of their supply' }), h('option', { value: 'renewal', text: 'Renewal' }),
        h('option', { value: 'switch', text: 'Switch to a new supplier' }), h('option', { value: 'new_supply', text: 'New supply or new premises' }),
      ]);
      var cust = h('input', { class: 'enq-in', id: 'enqCustomer', type: 'text', value: m.customer || S.ucName || '', autocomplete: 'off' });

      if (S.basis === 'loa_on_file') {
        if (S.loas === null) box.appendChild(h('p', { text: 'Looking for this customer\'s LOAs...' }));
        else {
          var inDate = S.loas.filter(function (l) { return l.in_date; });
          if (!S.uc) box.appendChild(h('div', { class: 'enq-err', role: 'alert', text: 'This meter is not under a customer in the desk, so there is no LOA on file for it. Use New business customer, or price with our own details.' }));
          else if (!inDate.length) box.appendChild(h('div', { class: 'enq-err', role: 'alert', text: S.loas.length
            ? 'The LOA on file for ' + (S.ucName || 'this customer') + ' ran out on ' + ukDate(S.loas[0].valid_until) + '. No LOA, no search: get a new one signed, or price with our own details.'
            : 'There is no signed LOA on file for ' + (S.ucName || 'this customer') + '. No LOA, no search: get one signed, or price with our own details.' }));
          else {
            var pick = h('select', { class: 'enq-in', id: 'enqLoaPick' }, inDate.map(function (l) {
              return h('option', { value: l.loa_id, text: 'Signed ' + ukDate(l.signed_on) + (l.signatory ? ' by ' + l.signatory : '') + ', valid until ' + ukDate(l.valid_until) });
            }));
            var tick = h('input', { type: 'checkbox', id: 'enqLoaTick' });
            var go = h('button', { class: 'enq-go', type: 'button', id: 'enqRecord', text: 'Record the search' });
            go.addEventListener('click', function () {
              if (!purpose.value) { S.err = 'Say why the customer asked.'; return showErr(box); }
              if (!tick.checked) { S.err = 'Tick that you have checked the LOA covers this site and names ECOES and Xoserve.'; return showErr(box); }
              record({ service: m.service, meter_ref: m.ref, customer_name: cust.value.trim(), uc_customer_id: S.uc, purpose: purpose.value,
                       basis: 'loa_on_file', loa_id: pick.value, loa_checked: true }, go);
            });
            box.appendChild(h('div', { class: 'enq-grid' }, [
              h('div', null, [h('label', { class: 'enq-lab', for: 'enqCustomer', text: 'Customer' }), cust]),
              h('div', null, [h('label', { class: 'enq-lab', for: 'enqLoaPick', text: 'LOA on file' }), pick]),
              h('div', null, [h('label', { class: 'enq-lab', for: 'enqPurpose', text: 'Why they asked' }), purpose]),
            ]));
            box.appendChild(h('label', { class: 'enq-check', for: 'enqLoaTick' }, [tick, 'I have opened this LOA and checked that it covers this site and names ECOES and Xoserve.']));
            box.appendChild(h('div', { class: 'enq-row' }, [go]));
          }
        }
      } else if (S.basis === 'new_business') {
        var by = h('input', { class: 'enq-in', id: 'enqBy', type: 'text', autocomplete: 'off', placeholder: 'Name at the customer' });
        var on = h('input', { class: 'enq-in', id: 'enqOn', type: 'date', value: today(), max: today() });
        var how = h('select', { class: 'enq-in', id: 'enqHow' }, [
          h('option', { value: '', text: 'Choose...' }), h('option', { value: 'email', text: 'Email' }), h('option', { value: 'phone', text: 'Phone call' }),
          h('option', { value: 'in_person', text: 'In person' }), h('option', { value: 'web_form', text: 'Web form' }), h('option', { value: 'letter', text: 'Letter' }),
        ]);
        var noteIn = h('input', { class: 'enq-in', id: 'enqNote', type: 'text', autocomplete: 'off', placeholder: 'Where the request is kept' });
        var go2 = h('button', { class: 'enq-go', type: 'button', id: 'enqRecord', text: 'Record the search' });
        go2.addEventListener('click', function () {
          if (cust.value.trim().length < 2) { S.err = 'Say which business this is for.'; return showErr(box); }
          if (by.value.trim().length < 2) { S.err = 'Say who at the customer asked us for prices.'; return showErr(box); }
          if (!how.value) { S.err = 'Say how they asked.'; return showErr(box); }
          if (!purpose.value) { S.err = 'Say why the customer asked.'; return showErr(box); }
          record({ service: m.service, meter_ref: m.ref, customer_name: cust.value.trim(), uc_customer_id: S.uc || null, purpose: purpose.value,
                   basis: 'new_business', request_by: by.value.trim(), request_on: on.value, request_how: how.value, request_note: noteIn.value.trim() }, go2);
        });
        box.appendChild(h('p', { text: 'No LOA yet, so the search rests on the customer having asked us for prices on their own meter. Record that request. Never use this for a business that has not asked.' }));
        box.appendChild(h('div', { class: 'enq-grid' }, [
          h('div', null, [h('label', { class: 'enq-lab', for: 'enqCustomer', text: 'Business' }), cust]),
          h('div', null, [h('label', { class: 'enq-lab', for: 'enqBy', text: 'Who asked us' }), by]),
          h('div', null, [h('label', { class: 'enq-lab', for: 'enqOn', text: 'When' }), on]),
          h('div', null, [h('label', { class: 'enq-lab', for: 'enqHow', text: 'How' }), how]),
          h('div', null, [h('label', { class: 'enq-lab', for: 'enqPurpose', text: 'Why they asked' }), purpose]),
          h('div', null, [h('label', { class: 'enq-lab', for: 'enqNote', text: 'Note' }), noteIn]),
        ]));
        box.appendChild(h('div', { class: 'enq-row' }, [go2]));
      } else {
        box.appendChild(h('p', { text: 'Neither? Then choose Our own details and price manually.' }));
      }
    }
    if (S.err) box.appendChild(h('div', { class: 'enq-err', role: 'alert', id: 'enqErr', text: S.err }));
    S.el.textContent = '';
    S.el.appendChild(box);
  }
  function showErr(box) {
    var old = box.querySelector('#enqErr'); if (old) old.parentNode.removeChild(old);
    box.appendChild(h('div', { class: 'enq-err', role: 'alert', id: 'enqErr', text: S.err }));
  }

  function mount(sb, el, getMeter) { S.sb = sb; S.el = el; S.get = getMeter; render(); }
  function refresh() { render(); }
  function okToPrice() {
    var m = meter();
    if (!m || S.source === 'own') return true;
    if (permitFits(m)) return true;
    S.err = 'ECOES / Xoserve is chosen but no search is recorded for this meter. Record it above, or choose Our own details to price manually.';
    render();
    try { S.el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) { /* old browser */ }
    return false;
  }
  function tag() {
    var m = meter();
    if (!m || S.source !== 'enquiry' || !permitFits(m)) return null;
    return { search_id: S.permit.id, ref: S.permit.ref, service: S.permit.service, basis: S.permit.basis };
  }

  root.CesEnquiry = { VERSION: VERSION, mount: mount, refresh: refresh, okToPrice: okToPrice, tag: tag, _state: S };
})(window);
