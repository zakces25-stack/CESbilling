/*
 * pricing-crm-add.js - adding to the Customers section by hand (22 Dec 2026).
 *
 * Zak: "Within the pricing portal can we add a + add customer function, this should allow us to add a customer name
 * (pick a trading type), limited, sole trader, charity, or public sector. reg number, contact etc and only make the
 * company name needed to be filled out. Then within the customers contracts page and meters page we should be able to
 * add a meter (enter meter details), then in contract details we should be able to add a contract and list within it
 * as new business, live, or lead, out of contract. This should then allow us to price these meters with the NHH & Gas
 * multisite generator (obv we also pick the account manager)."
 *
 * What the four statuses mean (Zak's pick, 22 Dec 2026: "where the meter stands"):
 *   New business     a new contract CES has won for them; Upcoming until it starts, then Live
 *   Live             a CES contract in force (or lined up after the current one)
 *   Lead             their current contract with another supplier or broker (not via CES); the multisite generator
 *                    and Price a meter price from the day after it ends
 *   Out of contract  their last contract has ended and they are on out-of-contract rates; priced from tomorrow
 * The rates typed on a Lead or an Out of contract are what the customer pays now, so the multisite's Current Contract
 * and its Vs Current rows compare with them.
 *
 * Every write is a database function that checks the person is on the pricing team (migration 20261222_ac1:
 * crm_desk_add_customer, crm_desk_update_customer, crm_desk_add_meter, crm_desk_add_contract, crm_desk_remove). What it
 * adds is source 'desk', which the UtilityClick import never retires, with who added it and when. A broker or customer
 * login is refused by the database whatever this page shows; the page only offers it to the pricing team.
 *
 *   CrmAdd.create({ sb, esc, who }) -> api
 *     api.customer({ done(id, name), open(id) })      + Add customer (open: show a customer already on the desk)
 *     api.editCustomer(c, { done() })                  Edit details of a customer added on the desk
 *     api.meter(ctx, { done() })                        Add a meter (ctx: the company page's { c, meters })
 *     api.contract(ctx, { done(), mpan })              Add a contract (mpan: tick that meter to start with)
 *     api.remove(kind, row, { done() })                 Remove what was added on the desk: 'contract', 'meter', 'customer'
 *     api.mpanOk(s), api.parseMpan(s), api.postcode(s)  the checks the database makes, so the page can say so first
 *
 * The desk's page styles every label as an 11px upper-case caption and every input 100% wide at the field height
 * (feedback: a new module's radios rendered as giant circles). Everything here sits under .ca-root and undoes that.
 *
 * ASCII only. Special characters are HTML entities, never literal.
 */
(function (root) {
  'use strict';

  var VERSION = '2026-12-22.1';

  var TYPES = [['Limited Company', 'Limited company'], ['Sole Trader', 'Sole trader'], ['Charity', 'Charity'], ['Public Sector', 'Public sector']];
  var REG_LABEL = { '': 'Company or charity number', 'Limited Company': 'Company number', 'Sole Trader': 'Registration number, if any',
                    'Charity': 'Charity number', 'Public Sector': 'Reference, if any' };
  var STATUS = [
    ['new_business', 'New business', 'A new contract CES has won for them. It shows as Upcoming until it starts, then Live.'],
    ['live', 'Live', 'A CES contract in force now (or lined up after the current one).'],
    ['lead', 'Lead', 'Their current contract with another supplier or broker. The multisite generator prices from the day after it ends.'],
    ['out_of_contract', 'Out of contract', 'Their last contract has ended and they are on out-of-contract rates. The multisite generator prices from tomorrow.'],
  ];
  var STATUS_WORD = { new_business: 'New business', live: 'Live', lead: 'Lead', out_of_contract: 'Out of contract' };
  var METER_TYPES = [['single', 'Single rate'], ['day_night', 'Day / Night (Economy 7)'], ['eve_weekend', 'Day + Evening / Weekend'],
                     ['day_night_ew', 'Day / Night + Evening / Weekend'], ['off_peak', 'Off-peak only']];
  var PCS = [['00', '00 Half-hourly'], ['01', '01 Domestic unrestricted'], ['02', '02 Domestic Economy 7'], ['03', '03 Non-domestic unrestricted'],
             ['04', '04 Non-domestic Economy 7'], ['05', '05 Maximum demand (up to 20%)'], ['06', '06 Maximum demand (20-30%)'],
             ['07', '07 Maximum demand (30-40%)'], ['08', '08 Maximum demand (over 40%)']];
  // The rate boxes a meter of each type has on a contract (pence per kWh).
  var RATE_BOXES = { single: ['unit'], day_night: ['day', 'night'], eve_weekend: ['day', 'ew'], day_night_ew: ['day', 'night', 'ew'],
                     off_peak: ['night'], hh: ['unit', 'day', 'night'], gas: ['unit'] };
  var RATE_WORD = { unit: 'Unit', day: 'Day', night: 'Night', ew: 'Eve / wkend' };
  var SC_UNITS = [['p/day', 'p/day'], ['pounds/day', '&pound; a day'], ['pounds/month', '&pound; a month'], ['pounds/year', '&pound; a year']];
  var CAP_UNITS = [['p/kVA/month', 'p/kVA/month'], ['p/kVA/day', 'p/kVA/day (turned into per month)'], ['pounds/kVA/month', '&pound;/kVA/month']];
  var TERMS = ['12', '24', '36', '48', '60'];

  // ------------------------------------------------------------------ checks the database also makes
  function digits(s) { return String(s == null ? '' : s).replace(/\D/g, ''); }
  function mpanOk(s) {
    var d = digits(s);
    if (!/^\d{13}$/.test(d)) return false;
    var p = [3, 5, 7, 13, 17, 19, 23, 29, 31, 37, 41, 43], t = 0;
    for (var i = 0; i < 12; i++) t += Number(d[i]) * p[i];
    return (t % 11) % 10 === Number(d[12]);
  }
  /** "S 03 801 812 / 19 0001 2345 678" or 21 digits in a row: the profile class, MTC and LLFC, and the core. */
  function parseMpan(s) {
    var d = digits(s);
    if (d.length === 21) return { pc: d.slice(0, 2), mtc: d.slice(2, 5), llfc: d.slice(5, 8), core: d.slice(8) };
    return { core: d };
  }
  function postcode(s) {
    var x = String(s == null ? '' : s).toUpperCase().replace(/\s/g, '');
    if (!x) return '';
    return /^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/.test(x) ? x.slice(0, -3) + ' ' + x.slice(-3) : null;
  }
  function num(s) {
    var x = String(s == null ? '' : s).replace(/[,\s]/g, '');
    if (x === '') return null;
    return /^-?(\d+(\.\d*)?|\.\d+)$/.test(x) ? Number(x) : NaN;
  }
  function isoAddMonths(iso, months) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return '';
    var y = Number(m[1]), mo = Number(m[2]) - 1 + Number(months), day = Number(m[3]);
    var d = new Date(Date.UTC(y, mo, 1));
    var last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
    d.setUTCDate(d.getUTCDate() - 1);          // a 12-month contract from 1 April ends on 31 March
    return d.toISOString().slice(0, 10);
  }
  function londonToday() {
    try { return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' }); } catch (_) { return new Date().toISOString().slice(0, 10); }
  }
  function ukDate(iso) { var s = String(iso || '').slice(0, 10).split('-'); return s.length === 3 ? s[2] + '/' + s[1] + '/' + s[0] : ''; }

  // ------------------------------------------------------------------ styles
  var STYLES = [
    '.ca-ov{position:fixed;inset:0;z-index:90;background:rgba(10,18,36,.45);display:flex;align-items:flex-start;justify-content:center;padding:34px 16px;overflow:auto}',
    '.ca-dlg{background:#fff;border-radius:14px;box-shadow:0 24px 60px rgba(10,18,36,.3);width:100%;max-width:760px;display:flex;flex-direction:column;max-height:calc(100vh - 68px);color:var(--text)}',
    '.ca-dlg.wide{max-width:1120px}',
    '.ca-dlg.small{max-width:520px}',
    '.ca-hd{display:flex;align-items:center;gap:10px;padding:16px 20px 12px;border-bottom:1px solid var(--line)}',
    '.ca-root .ca-hd h2{font-size:17px;font-weight:800;color:var(--text);margin:0;text-transform:none;letter-spacing:0;flex:1;min-width:0}',
    '.ca-x{background:none;border:1px solid transparent;border-radius:8px;width:34px;height:34px;font-size:22px;line-height:1;color:var(--text-2);cursor:pointer;flex:0 0 auto}',
    '.ca-x:hover,.ca-x:focus-visible{border-color:var(--line-2);background:var(--panel-2);outline:none}',
    '.ca-bd{padding:14px 20px 16px;overflow:auto;flex:1 1 auto;min-height:0}',
    '.ca-ft{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:12px 20px 16px;border-top:1px solid var(--line);background:#fff;border-radius:0 0 14px 14px}',
    '.ca-ft .ca-msg{flex:1 1 260px;font-size:12.5px;line-height:1.5;color:var(--text-2);min-width:0}',
    '.ca-ft .ca-msg .bad{color:var(--fail);font-weight:700}.ca-ft .ca-msg .good{color:var(--ok);font-weight:700}',
    '.ca-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px 14px}',
    '.ca-root label.ca-f{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;text-transform:none;letter-spacing:0;color:var(--text-2);margin:0;min-width:0}',
    '.ca-root label.ca-f .opt{font-weight:500;color:var(--muted)}',
    '.ca-root .ca-cap{display:block}',
    '.ca-root textarea:focus{outline:none;border-color:var(--cyan-dim);box-shadow:0 0 0 3px var(--cyan-glow)}',
    '.ca-root .ca-units label.ca-f{white-space:nowrap}',
    '.ca-root label.ca-f input,.ca-root label.ca-f select,.ca-root label.ca-f textarea{height:34px;font-size:13px;font-weight:400;padding:6px 10px;width:100%}',
    '.ca-root label.ca-f textarea{height:64px;resize:vertical}',
    '.ca-root .ca-span2{grid-column:span 2}.ca-root .ca-all{grid-column:1/-1}',
    '@media (max-width:560px){.ca-root .ca-span2{grid-column:auto}}',
    '.ca-sec{font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin:16px 0 8px}',
    '.ca-bd > .ca-sec:first-child{margin-top:2px}',
    '.ca-sec .opt{text-transform:none;letter-spacing:0;font-weight:600}',
    '.ca-seg{display:flex;flex-wrap:wrap;gap:6px}',
    '.ca-root .ca-seg label{display:inline-flex;align-items:center;gap:6px;margin:0;font-size:12.5px;font-weight:700;text-transform:none;letter-spacing:0;color:var(--text-2);' +
      'border:1px solid var(--line-2);border-radius:999px;padding:6px 14px;cursor:pointer;background:#fff;position:relative;line-height:1.3}',
    '.ca-root .ca-seg label:hover{border-color:var(--cyan-dim);color:var(--text)}',
    '.ca-root .ca-seg input{position:absolute;opacity:0;width:1px;height:1px;margin:0;padding:0;pointer-events:none}',
    '.ca-root .ca-seg label.on{background:var(--cyan);border-color:var(--cyan);color:#fff}',
    '.ca-root .ca-seg label:focus-within{box-shadow:0 0 0 3px rgba(31,79,174,.25)}',
    '.ca-help{font-size:12px;color:var(--text-2);line-height:1.5;margin-top:6px}',
    '.ca-help.ok{color:var(--ok)}.ca-help.bad{color:var(--fail)}',
    '.ca-root .ca-check{display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;text-transform:none;letter-spacing:0;color:var(--text);margin:8px 0 0;cursor:pointer}',
    '.ca-root .ca-check input{width:16px;height:16px;flex:none;padding:0;margin:0}',
    '.ca-units{display:flex;gap:8px 16px;flex-wrap:wrap;align-items:center;font-size:12px;color:var(--text-2);margin:4px 0 8px}',
    '.ca-root .ca-units select{height:30px;font-size:12.5px;padding:3px 8px;width:auto}',
    '.ca-mtw{overflow:auto;border:1px solid var(--line);border-radius:10px;max-height:46vh}',
    '.ca-mt{width:100%;border-collapse:separate;border-spacing:0;font-size:12.5px}',
    '.ca-mt th{position:sticky;top:0;z-index:1;background:#f5f7fb;text-align:left;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;' +
      'color:var(--muted);padding:7px 8px;border-bottom:1px solid var(--line-2);white-space:nowrap}',
    '.ca-mt td{padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:middle}',
    '.ca-mt tbody tr:last-child td{border-bottom:0}',
    '.ca-mt tbody tr:hover{background:transparent}',
    '.ca-mt tr.off td:not(:first-child){opacity:.45}',
    '.ca-root .ca-mt input[type=checkbox]{width:16px;height:16px;padding:0;margin:0}',
    '.ca-root .ca-mt input[type=text]{height:30px;font-size:12.5px;padding:3px 7px;width:76px;font-family:"JetBrains Mono",monospace}',
    '.ca-ri{display:inline-flex;flex-direction:column;gap:2px;margin-right:6px;vertical-align:top}',
    '.ca-ri small{font-size:10.5px;font-weight:700;color:var(--muted)}',
    '.ca-mt .mono{font-family:"JetBrains Mono",monospace;font-size:12px;white-space:nowrap}',
    '.ca-mt .sm{font-size:11px;color:var(--muted);white-space:normal;max-width:240px}',
    '.ca-root .act.ca-go{min-width:120px}',
  ].join('\n');
  function injectStyles(doc) {
    if (doc.getElementById('caStyles')) return;
    var s = doc.createElement('style');
    s.id = 'caStyles';
    s.textContent = STYLES;
    doc.head.appendChild(s);
  }

  // ------------------------------------------------------------------ the module
  function create(opts) {
    var sb = opts.sb, esc = opts.esc, doc = opts.doc || root.document;
    var who = opts.who || function () { return ''; };
    var seq = 0;
    var teamCache = null, supplierCache = null;

    /** One dialog: a title, a body and a footer, closed by Cancel, the cross or Esc (twice if something was typed). */
    function dialog(o) {
      injectStyles(doc);
      var opener = doc.activeElement;
      var hid = 'caT' + (++seq);
      var ov = doc.createElement('div');
      ov.className = 'ca-ov';
      ov.innerHTML = '<div class="ca-dlg ca-root' + (o.size ? ' ' + o.size : '') + '" role="dialog" aria-modal="true" aria-labelledby="' + hid + '">' +
        '<div class="ca-hd"><h2 id="' + hid + '">' + o.title + '</h2><button type="button" class="ca-x" data-close aria-label="Close" title="Close">&times;</button></div>' +
        '<div class="ca-bd">' + o.body + '</div>' +
        '<div class="ca-ft"><div class="ca-msg" role="status" aria-live="polite"></div>' + o.foot + '</div></div>';
      doc.body.appendChild(ov);
      var dlg = ov.firstChild, msgEl = dlg.querySelector('.ca-msg');
      var dirty = false, armed = 0, closed = false;
      dlg.addEventListener('input', function (e) {
        dirty = true;
        // what the person changes answers the message (a tick that confirms something keeps it: it explains the tick)
        if (!(e.target && e.target.type === 'checkbox')) msgEl.innerHTML = '';
      });
      function close() {
        if (closed) return;
        closed = true;
        doc.removeEventListener('keydown', onKey, true);
        if (ov.parentNode) ov.parentNode.removeChild(ov);
        if (opener && opener.focus && doc.body.contains(opener)) { try { opener.focus(); } catch (_) { /* gone */ } }
        if (o.onClose) o.onClose();
      }
      function onKey(e) {
        if (closed) return;
        if (e.key === 'Escape') {
          e.preventDefault(); e.stopPropagation();
          if (!dirty || Date.now() - armed < 3000) { close(); return; }
          armed = Date.now();
          msgEl.innerHTML = 'Press Esc again to close without saving.';
          return;
        }
        if (e.key === 'Tab') {
          var f = [].filter.call(dlg.querySelectorAll('button,input,select,textarea,a[href],[tabindex]:not([tabindex="-1"])'), function (x) {
            return !x.disabled && x.offsetParent !== null;
          });
          if (!f.length) return;
          var first = f[0], last = f[f.length - 1];
          if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      }
      doc.addEventListener('keydown', onKey, true);
      [].forEach.call(dlg.querySelectorAll('[data-close]'), function (b) { b.addEventListener('click', close); });
      return {
        el: dlg, close: close,
        $: function (sel) { return dlg.querySelector(sel); },
        all: function (sel) { return [].slice.call(dlg.querySelectorAll(sel)); },
        msg: function (html) { msgEl.innerHTML = html || ''; },
        clean: function () { dirty = false; },
      };
    }

    /** A pill row of radios; the picked one is drawn filled (the class follows the radio, for browsers without :has). */
    function seg(name, list, value, label) {
      return '<div class="ca-seg" role="radiogroup" aria-label="' + esc(label) + '">' + list.map(function (x) {
        return '<label' + (x[0] === value ? ' class="on"' : '') + '><input type="radio" name="' + name + '" value="' + esc(x[0]) + '"' +
          (x[0] === value ? ' checked' : '') + '>' + x[1] + '</label>';
      }).join('') + '</div>';
    }
    function wireSeg(d, name, onChange) {
      d.all('input[name="' + name + '"]').forEach(function (r) {
        r.addEventListener('change', function () {
          d.all('input[name="' + name + '"]').forEach(function (x) { x.parentNode.classList.toggle('on', x.checked); });
          if (onChange) onChange(r.value);
        });
      });
    }
    function segVal(d, name) { var r = d.$('input[name="' + name + '"]:checked'); return r ? r.value : ''; }
    function val(d, id) { var el = d.$('#' + id); return el ? String(el.value || '').trim() : ''; }

    /** The account managers the desk lists (Settings > Account managers): the brokers and the names added there. */
    function team() {
      if (teamCache) return Promise.resolve(teamCache);
      return Promise.resolve(sb.from('pricing_team_v').select('manager_name, active').order('manager_name')).then(function (r) {
        var names = ((r && !r.error && r.data) || []).filter(function (x) { return x.active !== false && x.manager_name; })
          .map(function (x) { return String(x.manager_name).trim(); });
        teamCache = names.filter(function (n, i) { return names.indexOf(n) === i; });
        return teamCache;
      }, function () { return []; });
    }
    function fillTeam(sel, current, blank) {
      return team().then(function (names) {
        var list = names.slice();
        if (current && list.indexOf(current) < 0) list.unshift(current);
        sel.innerHTML = '<option value="">' + esc(blank) + '</option>' + list.map(function (n) {
          return '<option value="' + esc(n) + '"' + (n === current ? ' selected' : '') + '>' + esc(n) + '</option>';
        }).join('');
      });
    }
    /** The suppliers' names as the desk writes them (the contracts on file), for the supplier box's suggestions. */
    function suppliers() {
      if (supplierCache) return Promise.resolve(supplierCache);
      return Promise.resolve(sb.rpc('crm_supplier_names')).then(function (r) {
        supplierCache = ((r && !r.error && r.data) || []).map(function (x) { return x.supplier; }).filter(Boolean).slice(0, 80);
        return supplierCache;
      }, function () { return []; });
    }
    /** A refusal from the database in words, and its hint (duplicate:<id>, other_customer, overlap). */
    function errOf(r) {
      var e = r && r.error;
      if (!e) return null;
      var m = String(e.message || 'Something went wrong.');
      if (/permission denied|42501/.test(m + ' ' + (e.code || '')) && !/pricing team|added on the desk/.test(m)) m = 'Your login cannot do that here. Sign in again, or ask a portal admin.';
      if (/Could not find the function/.test(m)) m = 'The database is not ready for this yet (the 22 Dec 2026 update has not been applied). Nothing was saved.';
      return { message: m, hint: e.hint || '', code: e.code || '' };
    }

    // ================================================================ + Add customer / Edit details
    function customer(o, edit) {
      o = o || {};
      var c = edit || {};
      var type0 = c.legal_status && TYPES.some(function (t) { return t[0] === c.legal_status; }) ? c.legal_status : '';
      var body =
        '<div class="ca-grid"><label class="ca-f ca-all">Company name <input id="caCName" maxlength="160" autocomplete="off" aria-required="true" value="' + esc(c.name || '') + '"></label></div>' +
        '<div class="ca-sec">Trading type <span class="opt">(optional)</span></div>' + seg('caCType', TYPES, type0, 'Trading type') +
        '<div class="ca-grid" style="margin-top:12px">' +
          '<label class="ca-f"><span id="caCRegL">' + esc(REG_LABEL[type0]) + '</span><input id="caCReg" maxlength="20" autocomplete="off" value="' + esc(c.company_reg_number || '') + '"></label>' +
          (edit ? '' : '<label class="ca-f">Account manager <select id="caCAm"><option value="">Loading the team&hellip;</option></select></label>') +
        '</div>' +
        '<div class="ca-sec">Customer or lead</div>' + seg('caCLead', [['customer', 'Customer'], ['lead', 'Lead (a prospect, not a customer yet)']],
          c.is_lead ? 'lead' : 'customer', 'Customer or lead') +
        '<div class="ca-sec">Registered address <span class="opt">(optional)</span></div>' +
        '<div class="ca-grid"><label class="ca-f ca-span2">Address <input id="caCAddr" maxlength="300" autocomplete="off" value="' + esc(c.registered_address || '') + '"></label>' +
          '<label class="ca-f">Postcode <input id="caCPc" maxlength="10" autocomplete="off" value="' + esc(c.registered_postcode || '') + '"></label></div>' +
        (edit ? '' :
          '<div class="ca-sec">Main contact <span class="opt">(optional)</span></div>' +
          '<div class="ca-grid"><label class="ca-f">First name <input id="caCFirst" maxlength="80" autocomplete="off"></label>' +
            '<label class="ca-f">Last name <input id="caCLast" maxlength="80" autocomplete="off"></label>' +
            '<label class="ca-f">Job title <input id="caCJob" maxlength="120" autocomplete="off"></label>' +
            '<label class="ca-f">Email <input id="caCEmail" type="email" maxlength="200" autocomplete="off"></label>' +
            '<label class="ca-f">Phone <input id="caCPhone" type="tel" maxlength="40" autocomplete="off"></label>' +
            '<label class="ca-f">Mobile <input id="caCMobile" type="tel" maxlength="40" autocomplete="off"></label></div>' +
          '<div class="ca-grid" style="margin-top:12px"><label class="ca-f ca-all"><span class="ca-cap">Notes <span class="opt">(optional)</span></span><textarea id="caCNotes" maxlength="4000"></textarea></label></div>');
      var d = dialog({ title: edit ? 'Edit ' + esc(c.name) : 'Add a customer', body: body,
        foot: '<button type="button" class="act ghost" data-close>Cancel</button><button type="button" class="act ca-go" id="caCGo">' + (edit ? 'Save' : 'Add customer') + '</button>' });
      wireSeg(d, 'caCType', function (v) { d.$('#caCRegL').textContent = REG_LABEL[v] || REG_LABEL['']; });
      wireSeg(d, 'caCLead');
      if (!edit) fillTeam(d.$('#caCAm'), '', 'Choose later');
      d.$('#caCName').focus();
      var confirmDup = false;
      d.$('#caCGo').addEventListener('click', go);
      d.$('#caCName').addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
      function go() {
        var btn = d.$('#caCGo');
        var name = val(d, 'caCName').replace(/\s+/g, ' ');
        if (name.length < 2) { d.msg('<span class="bad">The company name is needed.</span>'); d.$('#caCName').focus(); return; }
        var pc = postcode(val(d, 'caCPc'));
        if (pc === null) { d.msg('<span class="bad">That postcode does not look right.</span>'); d.$('#caCPc').focus(); return; }
        var reg = val(d, 'caCReg').toUpperCase().replace(/[\s.]/g, '');
        if (reg && !/^[A-Z0-9/-]{2,20}$/.test(reg)) { d.msg('<span class="bad">That registration number does not look right.</span>'); d.$('#caCReg').focus(); return; }
        var p = { name: name, trading_type: segVal(d, 'caCType') || null, company_reg_number: reg || null, is_lead: segVal(d, 'caCLead') === 'lead',
                  registered_address: val(d, 'caCAddr') || null, registered_postcode: pc || null, by: who() || null };
        if (!edit) {
          var email = val(d, 'caCEmail');
          if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { d.msg('<span class="bad">That email address does not look right.</span>'); d.$('#caCEmail').focus(); return; }
          p.account_manager = val(d, 'caCAm') || null;
          p.notes = val(d, 'caCNotes') || null;
          p.contact = { first_name: val(d, 'caCFirst'), last_name: val(d, 'caCLast'), job_title: val(d, 'caCJob'), email: email,
                        phone: val(d, 'caCPhone'), mobile: val(d, 'caCMobile') };
          var anyContact = Object.keys(p.contact).some(function (k) { return p.contact[k]; });
          if (anyContact && !p.contact.first_name && !p.contact.last_name) {
            d.msg('<span class="bad">Give the contact&rsquo;s name too, or leave the contact empty.</span>'); d.$('#caCFirst').focus(); return;
          }
          if (!anyContact) delete p.contact;
        }
        if (confirmDup) p.confirm = ['duplicate'];
        btn.disabled = true; btn.textContent = edit ? 'Saving...' : 'Adding...';
        var call = edit ? sb.rpc('crm_desk_update_customer', { p_id: c.uc_customer_id, p: p }) : sb.rpc('crm_desk_add_customer', { p: p });
        Promise.resolve(call).then(function (r) {
          var e = errOf(r);
          if (e) {
            btn.disabled = false; btn.textContent = edit ? 'Save' : 'Add customer';
            var dup = /^duplicate:/.test(e.hint) ? e.hint.slice(10) : null;
            if (dup) {
              d.msg('<span class="bad">' + esc(e.message) + '</span> <button type="button" class="crm-link" id="caCOpen">Open it</button>' +
                ' &middot; <button type="button" class="crm-link" id="caCAnyway">' + (edit ? 'Save it anyway' : 'Add this one anyway') + '</button>');
              d.$('#caCOpen').addEventListener('click', function () { d.close(); if (o.open) o.open(dup); });
              d.$('#caCAnyway').addEventListener('click', function () { confirmDup = true; go(); });
            } else d.msg('<span class="bad">' + esc(e.message) + '</span>');
            return;
          }
          d.clean(); d.close();
          var res = r.data || {};
          if (o.done) o.done(res.uc_customer_id || c.uc_customer_id, res.name || name);
        }, function (err) {
          btn.disabled = false; btn.textContent = edit ? 'Save' : 'Add customer';
          d.msg('<span class="bad">' + esc(err && err.message ? err.message : String(err)) + '</span>');
        });
      }
      return d;
    }

    // ================================================================ Add a meter
    function meter(ctx, o) {
      o = o || {};
      var c = ctx.c, added = 0, confirmOther = false;
      var body =
        '<div class="ca-sec">Fuel</div>' + seg('caMFuel', [['electricity', 'Electricity'], ['gas', 'Gas']], 'electricity', 'Fuel') +
        '<div class="ca-grid" style="margin-top:12px">' +
          '<label class="ca-f ca-span2"><span id="caMIdL">MPAN (the 13-digit bottom line)</span><input id="caMId" class="mono" inputmode="numeric" autocomplete="off" maxlength="40"></label>' +
          '<label class="ca-f">Annual consumption (kWh) <input id="caMAq" inputmode="decimal" autocomplete="off"></label>' +
        '</div><div class="ca-help" id="caMIdMsg">Paste all 21 digits of the MPAN and the profile class, MTC and LLFC fill in.</div>' +
        '<div class="ca-grid" style="margin-top:14px"><label class="ca-f ca-all">Site <select id="caMSite"><option value="">A new site</option></select></label></div>' +
        '<div class="ca-grid" id="caMNew" style="margin-top:10px">' +
          '<label class="ca-f">Site name <input id="caMSName" maxlength="160" autocomplete="off" placeholder="' + esc(c.name) + '"></label>' +
          '<label class="ca-f">Address <input id="caMAddr" maxlength="160" autocomplete="off"></label>' +
          '<label class="ca-f">Town <input id="caMTown" maxlength="80" autocomplete="off"></label>' +
          '<label class="ca-f">Postcode <input id="caMPc" maxlength="10" autocomplete="off"></label>' +
        '</div>' +
        '<div id="caMElec"><div class="ca-sec">Meter details</div>' +
          '<div class="ca-grid">' +
            '<label class="ca-f">Profile class <select id="caMPcl"><option value="">Pick one</option>' + PCS.map(function (x) { return '<option value="' + x[0] + '">' + x[1] + '</option>'; }).join('') + '</select></label>' +
            '<label class="ca-f">Meter type <select id="caMReg"><option value="">Pick one</option>' + METER_TYPES.map(function (x) { return '<option value="' + x[0] + '">' + x[1] + '</option>'; }).join('') + '</select></label>' +
            '<label class="ca-f"><span class="ca-cap">SSC <span class="opt">optional</span></span><input id="caMSsc" class="mono" maxlength="4" inputmode="numeric" autocomplete="off"></label>' +
            '<label class="ca-f"><span class="ca-cap">LLFC <span class="opt">optional</span></span><input id="caMLlfc" class="mono" maxlength="3" autocomplete="off"></label>' +
            '<label class="ca-f"><span class="ca-cap">MTC <span class="opt">optional</span></span><input id="caMMtc" class="mono" maxlength="3" inputmode="numeric" autocomplete="off"></label>' +
            '<label class="ca-f"><span class="ca-cap">kVA <span class="opt">optional</span></span><input id="caMKva" inputmode="decimal" autocomplete="off"></label>' +
          '</div><div class="ca-help" id="caMRule"></div></div>' +
        '<div class="ca-grid" style="margin-top:12px"><label class="ca-f"><span class="ca-cap">Meter serial <span class="opt">optional</span></span><input id="caMSerial" maxlength="40" autocomplete="off"></label></div>' +
        '<div id="caMOther"></div>';
      var d = dialog({ title: 'Add a meter to ' + esc(c.name), body: body,
        foot: '<button type="button" class="act ghost" data-close id="caMClose">Close</button><button type="button" class="act ghost" id="caMMore">Add and add another</button>' +
              '<button type="button" class="act ca-go" id="caMGo">Add meter</button>',
        onClose: function () { if (added && o.done) o.done(); } });
      var gas = function () { return segVal(d, 'caMFuel') === 'gas'; };
      var sites = [];
      function paintSites(pick) {
        var sel = d.$('#caMSite');
        sel.innerHTML = '<option value="">A new site</option>' + sites.map(function (s) {
          return '<option value="' + esc(s.uc_site_id) + '">' + esc([s.site_name || 'Site with no name', s.address_1, s.postcode].filter(Boolean).join(', ')) + '</option>';
        }).join('');
        sel.value = pick || (sites.length === 1 ? sites[0].uc_site_id : '');
        d.$('#caMNew').classList.toggle('hide', !!sel.value);
      }
      Promise.resolve(sb.from('crm_sites').select('uc_site_id,site_name,address_1,address_3,postcode').eq('uc_customer_id', c.uc_customer_id).is('uc_removed_at', null).order('site_name').limit(500))
        .then(function (r) { sites = (r && !r.error && r.data) || []; paintSites(''); }, function () { paintSites(''); });
      d.$('#caMSite').addEventListener('change', function () { d.$('#caMNew').classList.toggle('hide', !!this.value); });
      function paintFuel() {
        var g = gas();
        d.$('#caMIdL').textContent = g ? 'MPRN' : 'MPAN (the 13-digit bottom line)';
        d.$('#caMElec').classList.toggle('hide', g);
        d.$('#caMIdMsg').textContent = g ? 'The gas meter point reference: 6 to 10 digits.' : 'Paste all 21 digits of the MPAN and the profile class, MTC and LLFC fill in.';
        d.$('#caMIdMsg').className = 'ca-help';
        checkId(); checkRule();
      }
      wireSeg(d, 'caMFuel', function () { confirmOther = false; d.$('#caMOther').innerHTML = ''; paintFuel(); });
      function checkId() {
        var raw = val(d, 'caMId'), m = d.$('#caMIdMsg');
        if (!raw) { m.className = 'ca-help'; return null; }
        if (gas()) {
          var g = digits(raw), ok = /^\d{6,10}$/.test(g) && g.length === raw.replace(/\s/g, '').length;
          m.className = 'ca-help ' + (ok ? 'ok' : 'bad');
          m.textContent = ok ? 'Looks right.' : 'An MPRN is 6 to 10 digits.';
          return ok ? g : null;
        }
        var p = parseMpan(raw);
        if (p.pc) {        // a full MPAN: fill in what it says, once
          if (!val(d, 'caMPcl')) d.$('#caMPcl').value = p.pc;
          if (!val(d, 'caMMtc')) d.$('#caMMtc').value = p.mtc;
          if (!val(d, 'caMLlfc')) d.$('#caMLlfc').value = p.llfc;
          d.$('#caMId').value = p.core;
          checkRule();
        }
        var core = p.core, ok2 = mpanOk(core);
        m.className = 'ca-help ' + (ok2 ? 'ok' : 'bad');
        m.textContent = ok2 ? 'Looks right.' : (/^\d{13}$/.test(core) ? 'The check digit (the last one) does not match: a typo?' : 'An MPAN core is 13 digits.');
        return ok2 ? core : null;
      }
      function checkRule() {
        var out = d.$('#caMRule');
        if (gas()) { out.textContent = ''; return true; }
        var pc = val(d, 'caMPcl'), reg = val(d, 'caMReg') || null;
        var R = root.CrmDesk && root.CrmDesk.rules;
        if (!pc) { out.className = 'ca-help'; out.textContent = 'The profile class is the first two digits of the MPAN top line on the bill.'; return false; }
        if (!R) { out.textContent = ''; return true; }
        var supply = pc === '00' ? 'HH' : 'NHH', v = R.pcRule(Number(pc), reg, supply, null);
        if (v === 'ok') { out.className = 'ca-help ok'; out.textContent = pc === '00' ? 'Half-hourly: priced on the HH price sheet, not the multisite.' : 'The profile class and the meter type fit.'; return true; }
        out.className = 'ca-help bad';
        out.textContent = v === 'missing' && !reg ? 'Pick the meter type.' : R.pcReason(Number(pc), reg, supply, null);
        return false;
      }
      d.$('#caMId').addEventListener('input', function () { confirmOther = false; d.$('#caMOther').innerHTML = ''; checkId(); });
      d.$('#caMPcl').addEventListener('change', checkRule);
      d.$('#caMReg').addEventListener('change', checkRule);
      paintFuel();
      d.$('#caMId').focus();
      d.$('#caMGo').addEventListener('click', function () { go(false); });
      d.$('#caMMore').addEventListener('click', function () { go(true); });
      function go(more) {
        var id = checkId();
        if (!id) { d.msg('<span class="bad">' + (gas() ? 'The MPRN is needed.' : 'The MPAN is needed.') + '</span> ' + esc(d.$('#caMIdMsg').textContent || '')); d.$('#caMId').focus(); return; }
        if (!gas() && !checkRule()) { d.msg('<span class="bad">' + esc(d.$('#caMRule').textContent) + '</span>'); d.$('#caMPcl').focus(); return; }
        var aq = num(val(d, 'caMAq'));
        if (aq !== null && !(aq >= 0)) { d.msg('<span class="bad">The annual consumption is a number of kWh.</span>'); d.$('#caMAq').focus(); return; }
        var site = val(d, 'caMSite'), pc = site ? '' : postcode(val(d, 'caMPc'));
        if (pc === null) { d.msg('<span class="bad">That postcode does not look right.</span>'); d.$('#caMPc').focus(); return; }
        var p = { uc_customer_id: c.uc_customer_id, fuel: gas() ? 'gas' : 'electricity', mpan: id, aq: aq === null ? null : String(aq),
                  meter_serial: val(d, 'caMSerial') || null, by: who() || null };
        if (site) p.uc_site_id = site;
        else p.new_site = { site_name: val(d, 'caMSName') || null, address_1: val(d, 'caMAddr') || null, town: val(d, 'caMTown') || null, postcode: pc || null };
        if (!gas()) {
          p.profile_class = val(d, 'caMPcl'); p.registers = val(d, 'caMReg') || null;
          p.ssc = val(d, 'caMSsc') || null; p.llfc = val(d, 'caMLlfc') || null; p.mtc = val(d, 'caMMtc') || null; p.kva = val(d, 'caMKva') || null;
        }
        if (confirmOther) p.confirm = ['other_customer'];
        var b1 = d.$('#caMGo'), b2 = d.$('#caMMore');
        b1.disabled = b2.disabled = true;
        d.msg('Adding...');
        Promise.resolve(sb.rpc('crm_desk_add_meter', { p: p })).then(function (r) {
          b1.disabled = b2.disabled = false;
          var e = errOf(r);
          if (e) {
            d.msg('<span class="bad">' + esc(e.message) + '</span>');
            if (e.hint === 'other_customer') {
              d.$('#caMOther').innerHTML = '<label class="ca-check"><input type="checkbox" id="caMOtherOk"> Add it to ' + esc(c.name) + ' as well (a change of tenancy, or the same company twice on the desk)</label>';
              d.$('#caMOtherOk').addEventListener('change', function () { confirmOther = this.checked; });
            }
            return;
          }
          added++;
          var res = r.data || {};
          if (!more) { d.clean(); d.close(); return; }
          // the next meter: same fuel and site (a new site is now one of theirs), a clean meter number
          if (res.new_site && res.uc_site_id) {
            sites.push({ uc_site_id: res.uc_site_id, site_name: val(d, 'caMSName') || c.name, address_1: val(d, 'caMAddr'), postcode: pc || '' });
            paintSites(res.uc_site_id);
          }
          ['caMId', 'caMAq', 'caMSerial', 'caMSsc', 'caMLlfc', 'caMMtc', 'caMKva'].forEach(function (k) { var el = d.$('#' + k); if (el) el.value = ''; });
          confirmOther = false; d.$('#caMOther').innerHTML = '';
          d.clean();
          paintFuel();
          d.msg('<span class="good">Added ' + esc(res.mpan || id) + '.</span> Now the next one.');
          d.$('#caMClose').textContent = 'Done (' + added + ' added)';
          d.$('#caMId').focus();
        }, function (err) {
          b1.disabled = b2.disabled = false;
          d.msg('<span class="bad">' + esc(err && err.message ? err.message : String(err)) + '</span>');
        });
      }
      return d;
    }

    // ================================================================ Add a contract
    function contract(ctx, o) {
      o = o || {};
      var c = ctx.c;
      var meters = (ctx.meters || []).filter(function (m) { return m.fuel === 'electricity' || m.fuel === 'gas'; });
      if (!meters.length) {
        var d0 = dialog({ title: 'Add a contract for ' + esc(c.name), size: 'small',
          body: '<p class="ca-help" style="margin:0">A contract goes on a meter, and ' + esc(c.name) + ' has no electricity or gas meter on the desk yet. Add the meter first.</p>',
          foot: '<button type="button" class="act ghost" data-close>Close</button>' + (o.addMeter ? '<button type="button" class="act ca-go" id="caK0">Add a meter</button>' : '') });
        if (o.addMeter) d0.$('#caK0').addEventListener('click', function () { d0.close(); o.addMeter(); });
        return d0;
      }
      var typeOf = function (m) {
        if (m.fuel === 'gas') return 'gas';
        if (String(m.supply_type || '').toUpperCase() === 'HH' || String(m.profile_class) === '0') return 'hh';
        return RATE_BOXES[m.registers] ? m.registers : 'single';
      };
      var typeWord = function (m) {
        var t = typeOf(m);
        if (t === 'gas') return 'Gas';
        if (t === 'hh') return 'Half-hourly';
        var f = METER_TYPES.filter(function (x) { return x[0] === t; })[0];
        return f ? f[1] : 'Electricity';
      };
      var pick = {};
      if (o.mpan) pick[o.mpan] = 1;
      else if (meters.length === 1) pick[meters[0].mpan] = 1;
      var anyElec = meters.some(function (m) { return m.fuel === 'electricity'; });
      var rows = meters.map(function (m, i) {
        var t = typeOf(m), on = !!pick[m.mpan];
        var rates = RATE_BOXES[t].map(function (k) {
          return '<span class="ca-ri"><small>' + RATE_WORD[k] + '</small><input type="text" inputmode="decimal" data-k="' + k + '" aria-label="' + RATE_WORD[k] +
            ' rate, meter ' + esc(m.mpan) + ', pence per kWh"' + (on ? '' : ' disabled') + '></span>';
        }).join('');
        return '<tr data-i="' + i + '"' + (on ? '' : ' class="off"') + '><td><input type="checkbox" data-tick="' + i + '"' + (on ? ' checked' : '') + ' aria-label="This contract covers ' + esc(m.mpan) + '"></td>' +
          '<td><span class="mono">' + esc(m.mpan) + '</span><div class="sm">' + esc(typeWord(m)) + (m.site_name ? ' &middot; ' + esc(m.site_name) : '') + '</div></td>' +
          '<td>' + rates + '</td>' +
          '<td><input type="text" inputmode="decimal" data-k="sc" aria-label="Standing charge, meter ' + esc(m.mpan) + '"' + (on ? '' : ' disabled') + '></td>' +
          '<td>' + (m.fuel === 'electricity' ? '<input type="text" inputmode="decimal" data-k="capacity" aria-label="Capacity charge, meter ' + esc(m.mpan) + '"' + (on ? '' : ' disabled') + '>' : '<span class="sm">&ndash;</span>') + '</td>' +
          '<td><input type="text" inputmode="decimal" data-k="aq" aria-label="Annual consumption in kWh, meter ' + esc(m.mpan) + '" value="' + (m.aq != null && m.aq !== '' ? esc(String(Math.round(Number(m.aq)))) : '') + '"' + (on ? '' : ' disabled') + '></td></tr>';
      }).join('');
      var body =
        '<div class="ca-sec">Status</div>' + seg('caKStat', STATUS.map(function (s) { return [s[0], s[1]]; }), '', 'Contract status') +
        '<div class="ca-help" id="caKStatHelp">Pick where the meter stands.</div>' +
        '<div class="ca-grid" style="margin-top:12px">' +
          '<label class="ca-f">Supplier <input id="caKSup" list="caKSups" maxlength="80" autocomplete="off"><datalist id="caKSups"></datalist></label>' +
          '<label class="ca-f"><span class="ca-cap">Product <span class="opt">optional</span></span><input id="caKProd" maxlength="120" autocomplete="off"></label>' +
          '<label class="ca-f">Account manager <select id="caKAm"><option value="">Loading the team&hellip;</option></select></label>' +
          '<label class="ca-f" id="caKCommW"><span class="ca-cap">Commission (p/kWh) <span class="opt">optional</span></span><input id="caKComm" inputmode="decimal" autocomplete="off"></label>' +
        '</div>' +
        '<div class="ca-grid" style="margin-top:10px">' +
          '<label class="ca-f"><span id="caKStartL">Start date</span><input id="caKStart" type="date"></label>' +
          '<label class="ca-f" id="caKTermW">Term <select id="caKTerm"><option value="">Set the end date instead</option>' + TERMS.map(function (t) { return '<option value="' + t + '">' + t + ' months</option>'; }).join('') + '</select></label>' +
          '<label class="ca-f"><span id="caKEndL">End date</span><input id="caKEnd" type="date"></label>' +
        '</div>' +
        '<div class="ca-sec" id="caKRatesH">Meters and rates</div><div class="ca-help" id="caKRatesHelp" style="margin:-2px 0 6px"></div>' +
        '<div class="ca-units"><span>Rates in p/kWh</span><label class="ca-f" style="flex-direction:row;align-items:center;gap:6px">Standing charge in <select id="caKScU">' +
          SC_UNITS.map(function (x) { return '<option value="' + x[0] + '">' + x[1] + '</option>'; }).join('') + '</select></label>' +
          (anyElec ? '<label class="ca-f" style="flex-direction:row;align-items:center;gap:6px">Capacity charge in <select id="caKCapU">' +
            CAP_UNITS.map(function (x) { return '<option value="' + x[0] + '">' + x[1] + '</option>'; }).join('') + '</select></label>' : '') + '</div>' +
        '<div class="ca-mtw"><table class="ca-mt"><thead><tr><th><input type="checkbox" id="caKAll" aria-label="Tick every meter"></th><th>Meter</th><th>Rates (p/kWh)</th>' +
          '<th>Standing charge</th><th>Capacity</th><th>AQ (kWh)</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        (meters.length > 1 ? '<button type="button" class="act ghost sm" id="caKCopy" style="margin-top:8px">Copy the first ticked meter&rsquo;s rates to the others of the same type</button>' : '') +
        '<div id="caKOver"></div>';
      var d = dialog({ title: 'Add a contract for ' + esc(c.name), size: 'wide', body: body,
        foot: '<button type="button" class="act ghost" data-close>Cancel</button><button type="button" class="act ca-go" id="caKGo">Add contract</button>' });
      var confirmOverlap = false;
      fillTeam(d.$('#caKAm'), c.account_manager || '', 'Nobody');
      suppliers().then(function (list) { d.$('#caKSups').innerHTML = list.map(function (s) { return '<option value="' + esc(s) + '"></option>'; }).join(''); });
      function status() { return segVal(d, 'caKStat'); }
      function paintStatus() {
        var s = status(), ooc = s === 'out_of_contract';
        var hit = STATUS.filter(function (x) { return x[0] === s; })[0];
        d.$('#caKStatHelp').textContent = hit ? hit[2] : 'Pick where the meter stands.';
        d.$('#caKCommW').classList.toggle('hide', !(s === 'new_business' || s === 'live'));
        d.$('#caKTermW').classList.toggle('hide', ooc);
        d.$('#caKStartL').textContent = ooc ? 'Last contract started (optional)' : 'Start date';
        d.$('#caKEndL').textContent = ooc ? 'Last contract ended on' : 'End date';
        d.$('#caKRatesHelp').textContent = s === 'out_of_contract' ? 'What they pay now, out of contract (their latest bill). The multisite generator compares its prices with these.'
          : s === 'lead' ? 'Their current rates (their bill). The multisite generator compares its prices with these.'
          : s ? 'The contract\'s rates.' : '';
        confirmOverlap = false; d.$('#caKOver').innerHTML = '';
      }
      wireSeg(d, 'caKStat', paintStatus);
      function endFromTerm() {
        var t = val(d, 'caKTerm'), s = val(d, 'caKStart');
        if (t && s && status() !== 'out_of_contract') d.$('#caKEnd').value = isoAddMonths(s, Number(t));
      }
      d.$('#caKTerm').addEventListener('change', endFromTerm);
      d.$('#caKStart').addEventListener('change', endFromTerm);
      d.$('#caKEnd').addEventListener('input', function () { if (val(d, 'caKTerm') && this.value !== isoAddMonths(val(d, 'caKStart'), Number(val(d, 'caKTerm')))) d.$('#caKTerm').value = ''; });
      function tickRow(tr, on) {
        tr.classList.toggle('off', !on);
        [].forEach.call(tr.querySelectorAll('input[data-k]'), function (x) { x.disabled = !on; });
        tr.querySelector('input[data-tick]').checked = on;
      }
      d.all('input[data-tick]').forEach(function (cb) {
        cb.addEventListener('change', function () { tickRow(cb.closest('tr'), cb.checked); confirmOverlap = false; d.$('#caKOver').innerHTML = ''; });
      });
      d.$('#caKAll').addEventListener('change', function () { var on = this.checked; d.all('tbody tr[data-i]').forEach(function (tr) { tickRow(tr, on); }); });
      if (d.$('#caKCopy')) d.$('#caKCopy').addEventListener('click', function () {
        var ticked = d.all('tbody tr[data-i]').filter(function (tr) { return tr.querySelector('input[data-tick]').checked; });
        if (ticked.length < 2) { d.msg('Tick two or more meters first.'); return; }
        var src = ticked[0], t0 = typeOf(meters[Number(src.getAttribute('data-i'))]), n = 0;
        ticked.slice(1).forEach(function (tr) {
          if (typeOf(meters[Number(tr.getAttribute('data-i'))]) !== t0) return;
          ['unit', 'day', 'night', 'ew', 'sc', 'capacity'].forEach(function (k) {
            var a = src.querySelector('input[data-k="' + k + '"]'), b = tr.querySelector('input[data-k="' + k + '"]');
            if (a && b) b.value = a.value;
          });
          n++;
        });
        d.msg(n ? 'Copied to ' + n + ' meter' + (n === 1 ? '' : 's') + '.' : 'No other ticked meter is the same type.');
      });
      d.all('.ca-seg input')[0].focus();
      d.$('#caKGo').addEventListener('click', go);
      function go() {
        var s = status();
        if (!s) { d.msg('<span class="bad">Pick the status: New business, Live, Lead or Out of contract.</span>'); d.all('.ca-seg input')[0].focus(); return; }
        var sup = val(d, 'caKSup').replace(/\s+/g, ' ');
        if (!sup) { d.msg('<span class="bad">The supplier is needed.</span>'); d.$('#caKSup').focus(); return; }
        var start = val(d, 'caKStart'), end = val(d, 'caKEnd'), term = val(d, 'caKTerm'), today = londonToday();
        if (s === 'out_of_contract') {
          if (!end) { d.msg('<span class="bad">When did the last contract end? That date is needed.</span>'); d.$('#caKEnd').focus(); return; }
          if (end >= today) { d.msg('<span class="bad">An out-of-contract meter&rsquo;s last contract has ended, so its end date is before today. If it is still running, pick Live or Lead.</span>'); d.$('#caKEnd').focus(); return; }
          if (start && start >= end) { d.msg('<span class="bad">The start date is after the end.</span>'); d.$('#caKStart').focus(); return; }
        } else {
          if (!start) { d.msg('<span class="bad">The start date is needed.</span>'); d.$('#caKStart').focus(); return; }
          if (!end && !term) { d.msg('<span class="bad">The end date or the term is needed.</span>'); d.$('#caKEnd').focus(); return; }
          var endIs = end || isoAddMonths(start, Number(term));
          if (endIs <= start) { d.msg('<span class="bad">The end date is before the start.</span>'); d.$('#caKEnd').focus(); return; }
          if (endIs < today) { d.msg('<span class="bad">That contract ended on ' + ukDate(endIs) + '. If the meter is out of contract now, pick Out of contract.</span>'); d.$('#caKEnd').focus(); return; }
        }
        var comm = num(val(d, 'caKComm'));
        if ((s === 'new_business' || s === 'live') && comm !== null && !(comm >= 0 && comm <= 10)) { d.msg('<span class="bad">The commission is between 0 and 10 p/kWh.</span>'); d.$('#caKComm').focus(); return; }
        var list = [], bad = null;
        d.all('tbody tr[data-i]').forEach(function (tr) {
          if (bad || !tr.querySelector('input[data-tick]').checked) return;
          var m = meters[Number(tr.getAttribute('data-i'))], x = { mpan: m.mpan };
          if (start) x.start = start;
          if (end) x.end = end; else if (term && s !== 'out_of_contract') x.term_months = term;
          [].forEach.call(tr.querySelectorAll('input[data-k]'), function (inp) {
            var k = inp.getAttribute('data-k'), v = String(inp.value || '').trim();
            if (!v) return;
            var n = num(v);
            if (n === null || isNaN(n) || n < 0) { bad = bad || { el: inp, why: 'Meter ' + m.mpan + ': "' + v + '" is not a number.' }; return; }
            if (k !== 'sc' && k !== 'capacity' && k !== 'aq' && (n > 300 || n < 1)) {
              bad = bad || { el: inp, why: 'Meter ' + m.mpan + ': ' + v + ' p/kWh? Rates are pence per kWh (24.5 for 24.5p).' }; return;
            }
            x[k] = String(n);
          });
          list.push(x);
        });
        if (bad) { d.msg('<span class="bad">' + esc(bad.why) + '</span>'); bad.el.focus(); return; }
        if (!list.length) { d.msg('<span class="bad">Tick the meter (or meters) the contract covers.</span>'); return; }
        var p = { uc_customer_id: c.uc_customer_id, status: s, supplier: sup, product: val(d, 'caKProd') || null, account_manager: val(d, 'caKAm') || null,
                  commission_p_kwh: (s === 'new_business' || s === 'live') && comm !== null ? String(comm) : null,
                  sc_unit: val(d, 'caKScU') || 'p/day', capacity_unit: (d.$('#caKCapU') && val(d, 'caKCapU')) || 'p/kVA/month', meters: list, by: who() || null };
        if (confirmOverlap) p.confirm = ['overlap'];
        var btn = d.$('#caKGo');
        btn.disabled = true; btn.textContent = 'Adding...';
        Promise.resolve(sb.rpc('crm_desk_add_contract', { p: p })).then(function (r) {
          btn.disabled = false; btn.textContent = 'Add contract';
          var e = errOf(r);
          if (e) {
            d.msg('<span class="bad">' + esc(e.message) + '</span>');
            if (e.hint === 'overlap') {
              d.$('#caKOver').innerHTML = '<label class="ca-check"><input type="checkbox" id="caKOverOk"> Add it anyway: I have checked the dates</label>';
              d.$('#caKOverOk').addEventListener('change', function () { confirmOverlap = this.checked; });
            }
            return;
          }
          d.clean(); d.close();
          if (o.done) o.done(r.data || {});
        }, function (err) {
          btn.disabled = false; btn.textContent = 'Add contract';
          d.msg('<span class="bad">' + esc(err && err.message ? err.message : String(err)) + '</span>');
        });
      }
      return d;
    }

    // ================================================================ Remove what was added on the desk
    function remove(kind, row, o) {
      o = o || {};
      var what = kind === 'contract' ? 'this contract' : kind === 'meter' ? 'meter ' + esc(row.mpan || '') : esc(row.name || 'this company');
      var line = kind === 'contract'
        ? esc(row.supplier || '') + ' on ' + esc(row.mpan || '') + (row.meter_start || row.meter_end ? ', ' + (row.meter_start ? ukDate(row.meter_start) + ' to ' : 'to ') + ukDate(row.meter_end) : '') +
          (row.meter_deal_status ? ' (' + esc(row.meter_deal_status) + ')' : '')
        : kind === 'meter' ? 'Its contracts added on the desk go with it, and its site if nothing else is on it.'
        : 'Its meters, sites, contacts and contracts added on the desk go with it.';
      var d = dialog({ title: 'Remove ' + what + '?', size: 'small',
        body: '<p class="ca-help" style="margin:0 0 8px">' + line + '</p><p class="ca-help" style="margin:0">It is marked removed with your name and the date, not deleted, so it can be brought back.</p>',
        foot: '<button type="button" class="act ghost" data-close>Cancel</button><button type="button" class="act ca-go" id="caRGo">Remove</button>' });
      d.$('#caRGo').focus();
      d.$('#caRGo').addEventListener('click', function () {
        var btn = this;
        btn.disabled = true;
        var id = kind === 'contract' ? String(row.id) : kind === 'meter' ? row.uc_meter_id : row.uc_customer_id;
        Promise.resolve(sb.rpc('crm_desk_remove', { p_kind: kind, p_id: id, p_by: who() || null })).then(function (r) {
          btn.disabled = false;
          var e = errOf(r);
          if (e) { d.msg('<span class="bad">' + esc(e.message) + '</span>'); return; }
          d.close();
          if (o.done) o.done(r.data || {});
        }, function (err) { btn.disabled = false; d.msg('<span class="bad">' + esc(err && err.message ? err.message : String(err)) + '</span>'); });
      });
      return d;
    }

    return {
      VERSION: VERSION,
      customer: function (o) { return customer(o, null); },
      editCustomer: function (c, o) { return customer(o, c); },
      meter: meter, contract: contract, remove: remove,
      mpanOk: mpanOk, parseMpan: parseMpan, postcode: postcode, isoAddMonths: isoAddMonths,
    };
  }

  root.CrmAdd = { VERSION: VERSION, create: create, STATUS: STATUS_WORD, _test: { mpanOk: mpanOk, parseMpan: parseMpan, postcode: postcode, isoAddMonths: isoAddMonths, num: num } };
})(typeof window !== 'undefined' ? window : globalThis);
