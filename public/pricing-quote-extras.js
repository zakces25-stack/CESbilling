/*
 * pricing-quote-extras.js - the pricing desk's supplier picker (with logos), "+ Quote" for a supplier that has no
 * pricebook on the desk, and the gas zone from a full postcode. CES, 1 Dec 2026, build pricing 2026-12-01a.
 *
 * CES, 1 Dec 2026: "when pricing, and when selecting current supplier on our NHH & Gas pdf price sheets, have a drop
 * down option selecting each supplier so their logo appears. We also need the ability to click + quote, with this we
 * add a quote from a supplier which doesnt have a pricebook. This could be any supplier but should also include Drax +
 * PE Solutions. This should also include their logo next to their name as normal."
 *
 * THE SUPPLIER LIST is the desk's pricebook suppliers (pricebook_suppliers, 14) plus the suppliers CES's customers are
 * actually with that have no pricebook here, named as the portfolio names them (meter_contracts on 1 Dec 2026: Shell
 * Energy 467 contracts, Brook Green Supply 399, Crown Gas & Power 273, PE Solutions 242, Marble Power 60, Regent Gas
 * 31, Npower 31, Drax 11, Good Energy 7, Tem Energy 5 ...). Water retailers are left out: this desk prices energy.
 * Anyone else is typed in the picker's search box and used as typed, with no logo (a logo is never guessed).
 *
 * THE PICKER is one popover: a search box (role combobox) over a list (role listbox), arrow keys, Enter, Escape,
 * Tab. It is used for the current supplier ("What they pay now"), the current supplier of a meter typed in by hand,
 * and the supplier of a "+ Quote". The logo files are the page's own SUPPLIER_LOGO map (pricing.html), same origin,
 * so the quote PDF can draw them through a canvas.
 *
 * "+ QUOTE" adds a priced line the desk did not find in a pricebook: the rates a supplier's portal or account manager
 * gave. It is shaped exactly like a pricebook line, so it takes its place in the results by annual cost, is ticked for
 * the customer PDF, prints with its logo, goes in both Excel exports and is kept on the saved quote. It stays with the
 * meter while the meter is open (a re-price at a new uplift or start date keeps it) and goes when another meter is
 * picked. Rates are entered as the supplier quoted them, which normally already carries CES's uplift (the broker set
 * it on the supplier's portal): say how much, and the internal sheets and the commission disclosure use that figure
 * for that line. Untick "already include" and the run's uplift is added on top, as on every pricebook line.
 *
 * Pure helpers are on QuoteExtras._test for the Node tests.
 */
(function (root) {
  'use strict';
  var VERSION = '2026-12-01.1';

  // Suppliers with no pricebook on the desk. key: what a saved quote and the logo map use. aliases: how the
  // portfolio, UtilityClick and people write the same supplier. Keys must not collide with pricebook_suppliers.
  var EXTRA = [
    { key: 'drax',         name: 'Drax',               aliases: ['Drax Energy', 'Drax Energy Solutions', 'Drax Power', 'Haven Power'] },
    { key: 'pe_solutions', name: 'PE Solutions',       aliases: ['Pozitive', 'Pozitive Energy', 'PE Solutions (Pozitive)', 'Pozitive Energy Solutions'] },
    { key: 'shell_energy', name: 'Shell Energy',       aliases: ['Shell Energy Business', 'Shell Energy Retail', 'Shell'] },
    { key: 'brook_green',  name: 'Brook Green Supply', aliases: ['Brook Green', 'Brook Green Energy'] },
    { key: 'crown',        name: 'Crown Gas & Power',  aliases: ['Crown Gas and Power', 'Crown Gas', 'Crown'] },
    { key: 'marble_power', name: 'Marble Power',       aliases: ['Marble'] },
    { key: 'regent',       name: 'Regent Gas',         aliases: ['Regent'] },
    { key: 'npower',       name: 'Npower',             aliases: ['npower Business Solutions', 'Npower Business', 'E.ON Next (npower)'] },
    { key: 'good_energy',  name: 'Good Energy',        aliases: [] },
    { key: 'tem',          name: 'Tem Energy',         aliases: ['TEM'] },
    { key: 'octopus',      name: 'Octopus Energy',     aliases: ['Octopus', 'Octopus Energy Business'] },
    { key: 'opus',         name: 'Opus Energy',        aliases: ['Opus'] },
    { key: 'bryt',         name: 'Bryt Energy',        aliases: ['Bryt'] },
    { key: 'valda',        name: 'Valda Energy',       aliases: ['Valda'] },
  ];

  var TERMS = [12, 24, 36, 48, 60];

  // ── helpers ────────────────────────────────────────────────────────────────────────────────────────────────
  function str(v) { return v == null ? '' : String(v); }
  function escH(s) {
    return str(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  /** Lower case, "&" as "and", punctuation as single spaces: "Crown Gas & Power" = "crown gas and power". */
  function norm(s) { return str(s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim(); }
  /** The same, with the words people add or drop: "Shell Energy Business Ltd" = "shell energy". */
  function loose(s) {
    return norm(s).replace(/\b(ltd|limited|plc|uk|business|solutions|supply|retail|services|the)\b/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function slug(s) { return norm(s).replace(/\s+/g, '-').slice(0, 40) || 'supplier'; }
  function num(v) {
    var t = str(v).trim().replace(',', '.');
    if (t === '') return null;
    var n = Number(t);
    return isFinite(n) ? n : NaN;
  }
  /**
   * A desk global, or undefined. The page's let/const (QUOTE, CURRENT, METER, pickKey ...) are not window properties,
   * so pricing.html hands them over through __deskGet / __deskSet (its function declarations are on window anyway).
   */
  function g(name) {
    var w = typeof window !== 'undefined' ? window : root;
    if (w && typeof w.__deskGet === 'function') {
      var v = w.__deskGet(name);
      if (v !== undefined) return v;
    }
    return w ? w[name] : undefined;
  }
  function gset(name, v) {
    var w = typeof window !== 'undefined' ? window : root;
    if (w && typeof w.__deskSet === 'function') w.__deskSet(name, v);
  }
  function pageSuppliers() { var s = g('SUPPLIERS'); return Array.isArray(s) ? s : []; }

  // ── the directory ──────────────────────────────────────────────────────────────────────────────────────────
  /** Every supplier the picker offers: the pricebook ones first by name, then the rest, each once. */
  function directory() {
    var out = [], seen = {};
    pageSuppliers().forEach(function (s) {
      if (!s || !s.supplier_key || seen[s.supplier_key]) return;
      seen[s.supplier_key] = 1;
      out.push({ key: s.supplier_key, name: s.display_name || s.supplier_key, pricebook: true });
    });
    EXTRA.forEach(function (x) {
      if (seen[x.key] || out.some(function (o) { return loose(o.name) === loose(x.name); })) return;
      seen[x.key] = 1;
      out.push({ key: x.key, name: x.name, pricebook: false, aliases: x.aliases });
    });
    return out.sort(function (a, b) { return a.name.localeCompare(b.name, 'en-GB', { sensitivity: 'base' }); });
  }

  /**
   * Any supplier name, as the portfolio or a person writes it, to a directory key. The desk's own alias table
   * first (it decides renewals), then the names and aliases here. Null when nothing matches: a logo is never guessed.
   */
  function keyOf(name) {
    if (!str(name).trim()) return null;
    var ske = g('supplierKeyOf');
    var k = typeof ske === 'function' ? ske(name) : null;
    if (k) return k;
    var n = norm(name), l = loose(name);
    var i, x, names;
    for (i = 0; i < EXTRA.length; i++) {
      x = EXTRA[i]; names = [x.name].concat(x.aliases || []);
      if (names.some(function (a) { return norm(a) === n; })) return x.key;
    }
    for (i = 0; i < EXTRA.length; i++) {
      x = EXTRA[i]; names = [x.name].concat(x.aliases || []);
      if (l && names.some(function (a) { var la = loose(a); return la && la.length >= 4 && (l === la || l.indexOf(la + ' ') === 0); })) return x.key;
    }
    var sup = pageSuppliers();
    for (i = 0; i < sup.length; i++) {
      var ln = loose(sup[i].display_name);
      if (ln && ln.length >= 3 && (l === ln || l.indexOf(ln + ' ') === 0)) return sup[i].supplier_key;
    }
    return null;
  }

  /** A key's name: the pricebook's display name, else this list's. Null for a key nobody knows. */
  function nameOf(key) {
    if (!key) return null;
    var s = pageSuppliers().find(function (x) { return x.supplier_key === key; });
    if (s && s.display_name) return s.display_name;
    var x = EXTRA.find(function (e) { return e.key === key; });
    return x ? x.name : null;
  }

  function logoHtml(key, h) {
    var sl = g('supplierLogo');
    return key && typeof sl === 'function' ? sl(key, h || 20) : '';
  }

  // ── styles ─────────────────────────────────────────────────────────────────────────────────────────────────
  var STYLES = ''
    + '.qx-btn{display:inline-flex;align-items:center;gap:8px;width:100%;min-width:0;height:var(--field-h,35px);padding:0 10px;'
    + 'background:#fff;border:1px solid var(--line-2,#c6d1e3);border-radius:8px;font:inherit;font-size:12.5px;color:var(--text,#132039);'
    + 'cursor:pointer;text-align:left}'
    + '.qx-btn:hover{border-color:var(--cyan-dim,#9db3e2)}'
    + '.qx-btn:focus-visible{outline:none;border-color:var(--cyan-dim,#9db3e2);box-shadow:0 0 0 3px var(--cyan-glow,rgba(31,79,174,.08))}'
    + '.qx-btn.sm{height:30px;font-size:12px}'
    + '.qx-btn-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
    + '.qx-btn-name.ph{color:var(--muted,#526179)}'
    + '.qx-btn-car{color:var(--muted,#526179);font-size:11px}'
    + '.qx-btn img{height:18px!important;max-width:72px!important}'
    + '.qx-pop{position:fixed;z-index:80;background:#fff;border:1px solid var(--line-2,#c6d1e3);border-radius:10px;'
    + 'box-shadow:0 12px 32px rgba(19,32,57,.18);padding:8px;display:flex;flex-direction:column;gap:6px}'
    + '.qx-pop .qx-search{height:32px;font-size:12.5px;padding:4px 9px}'
    + '.qx-list{list-style:none;margin:0;padding:0;overflow:auto;max-height:300px}'
    + '.qx-opt{display:flex;align-items:center;gap:10px;padding:7px 8px;border-radius:7px;cursor:pointer;font-size:12.5px;'
    + 'color:var(--text,#132039);min-height:34px}'
    + '.qx-opt .qx-logo{flex:0 0 64px;display:flex;align-items:center}'
    + '.qx-opt .qx-logo img{height:20px!important;max-width:64px!important}'
    + '.qx-opt .qx-n{flex:1;min-width:0}'
    + '.qx-opt .qx-t{font-size:10px;color:var(--muted,#526179);white-space:nowrap}'
    + '.qx-opt[aria-selected="true"]{background:var(--cyan-glow,rgba(31,79,174,.08));outline:1px solid var(--cyan-dim,#9db3e2)}'
    + '.qx-opt.cur .qx-n{font-weight:700}'
    + '.qx-empty{padding:8px;font-size:12px;color:var(--muted,#526179)}'
    + '.qx-wrap{position:fixed;inset:0;z-index:60;background:rgba(10,18,36,.45);display:grid;place-items:center;padding:16px}'
    + '.qx-card{width:100%;max-width:720px;max-height:calc(100vh - 32px);overflow:auto;background:#fff;border-radius:14px;'
    + 'box-shadow:0 20px 50px rgba(0,0,0,.3);padding:22px}'
    + '.qx-card h2{font-size:17px;margin:0 0 6px}'
    + '.qx-card p{font-size:12.5px;color:var(--muted,#526179);line-height:1.55;margin:0 0 12px}'
    + '.qx-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px 14px}'
    + '.qx-f{min-width:0}.qx-f.w2{grid-column:span 2}.qx-f.all{grid-column:1/-1}'
    + '.qx-sec{grid-column:1/-1;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.07em;color:var(--text-2,#3d4c66);'
    + 'margin-top:4px;padding-top:10px;border-top:1px solid var(--line,#dde4ef)}'
    + '.qx-card label.qx-check{display:flex;align-items:center;gap:8px;text-transform:none;letter-spacing:0;font-size:12.5px;'
    + 'font-weight:500;color:var(--text,#132039);margin:0}'
    + '.qx-card label.qx-check input{width:auto;height:auto;margin:0}'
    + '.qx-inline{display:flex;align-items:center;gap:8px;flex-wrap:wrap}'
    + '.qx-inline input{width:90px}'
    + '.qx-hint{font-size:11px;color:var(--muted,#526179);margin-top:4px;line-height:1.45}'
    + '.qx-btns{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px;align-items:center}'
    + '.qx-msg{margin-top:12px}'
    + '.qx-x{background:none;border:1px solid var(--line-2,#c6d1e3);border-radius:6px;color:var(--text-2,#3d4c66);font:inherit;'
    + 'font-size:10.5px;padding:2px 7px;cursor:pointer;margin-left:6px}'
    + '.qx-x:hover{border-color:var(--fail,#b3261e);color:var(--fail,#b3261e)}'
    + '@media (max-width:640px){.qx-f.w2{grid-column:1/-1}.qx-card{padding:16px}}';

  function injectStyles() {
    if (typeof document === 'undefined' || document.getElementById('qxStyles')) return;
    var s = document.createElement('style'); s.id = 'qxStyles'; s.textContent = STYLES; document.head.appendChild(s);
  }

  // ── the picker ─────────────────────────────────────────────────────────────────────────────────────────────
  /**
   * The button that opens the picker. sel: {key, name} or null. The id is the button's; onclick is wired by the
   * caller (an inline handler, as the rest of the desk does).
   */
  function buttonHtml(id, sel, opt) {
    injectStyles();
    opt = opt || {};
    var name = sel && sel.name ? sel.name : '';
    return '<button type="button" class="qx-btn' + (opt.small ? ' sm' : '') + '" id="' + escH(id) + '" aria-haspopup="listbox"'
      + (opt.labelledby ? ' aria-labelledby="' + escH(opt.labelledby) + ' ' + escH(id) + '"' : '')
      + (opt.onclick ? ' onclick="' + escH(opt.onclick) + '"' : '') + '>'
      + (sel && sel.key ? logoHtml(sel.key, 18) : '')
      + '<span class="qx-btn-name' + (name ? '' : ' ph') + '">' + escH(name || opt.placeholder || 'Choose a supplier') + '</span>'
      + '<span class="qx-btn-car" aria-hidden="true">&#9662;</span></button>';
  }

  var PK = null;

  function closePicker(refocus) {
    if (!PK) return;
    var p = PK; PK = null;
    document.removeEventListener('mousedown', p.outside, true);
    window.removeEventListener('resize', p.place);
    window.removeEventListener('scroll', p.place, true);
    if (p.pop.parentNode) p.pop.parentNode.removeChild(p.pop);
    if (p.anchor) p.anchor.setAttribute('aria-expanded', 'false');
    if (refocus && p.anchor && document.body.contains(p.anchor)) p.anchor.focus();
  }

  /**
   * Open the picker under anchor. opt: { value: key or name now chosen, allowNone, noneLabel, label,
   * onPick(sel) } where sel is {key, name} (key null for a typed name) or null for "none".
   */
  function openPicker(anchor, opt) {
    closePicker(false);
    injectStyles();
    opt = opt || {};
    var pop = document.createElement('div');
    pop.className = 'qx-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', opt.label || 'Choose a supplier');
    pop.innerHTML = '<input class="qx-search" type="text" role="combobox" aria-expanded="true" aria-controls="qxList"'
      + ' aria-autocomplete="list" autocomplete="off" spellcheck="false" aria-label="Search suppliers, or type a name not on the list"'
      + ' placeholder="Search, or type a name not on the list">'
      + '<ul class="qx-list" id="qxList" role="listbox" aria-label="Suppliers"></ul>';
    document.body.appendChild(pop);
    var input = pop.querySelector('.qx-search'), list = pop.querySelector('.qx-list');
    var all = directory();
    var curKey = opt.value ? (all.some(function (d) { return d.key === opt.value; }) ? opt.value : keyOf(opt.value)) : null;
    var st = { items: [], active: 0 };

    var render = function () {
      var t = input.value.trim(), tn = norm(t), tl = loose(t);
      var hits = all.filter(function (d) {
        if (!tn) return true;
        return [d.name].concat(d.aliases || []).some(function (a) { return norm(a).indexOf(tn) >= 0 || (tl && loose(a).indexOf(tl) >= 0); });
      });
      var items = [];
      if (opt.allowNone && !tn) items.push({ none: true, name: opt.noneLabel || 'None / not known' });
      hits.forEach(function (d) { items.push(d); });
      var exact = hits.some(function (d) { return norm(d.name) === tn; });
      if (t && !exact) items.push({ typed: true, key: null, name: t });
      st.items = items;
      if (st.active >= items.length) st.active = Math.max(0, items.length - 1);
      list.innerHTML = items.length ? items.map(function (it, i) {
        var tag = it.none ? '' : it.typed ? 'not on the list: used as typed, no logo' : (opt.tagPricebook && it.pricebook ? 'pricebook on the desk' : '');
        return '<li class="qx-opt' + (it.key && it.key === curKey ? ' cur' : '') + '" role="option" id="qxo-' + i + '" data-i="' + i + '"'
          + ' aria-selected="' + (i === st.active ? 'true' : 'false') + '">'
          + '<span class="qx-logo">' + (it.key ? logoHtml(it.key, 20) : '') + '</span>'
          + '<span class="qx-n">' + (it.typed ? 'Use &ldquo;' + escH(it.name) + '&rdquo;' : escH(it.name)) + '</span>'
          + (tag ? '<span class="qx-t">' + escH(tag) + '</span>' : '') + '</li>';
      }).join('') : '<li class="qx-empty" role="presentation">Nothing by that name.</li>';
      input.setAttribute('aria-activedescendant', items.length ? 'qxo-' + st.active : '');
      var a = list.querySelector('[aria-selected="true"]');
      if (a && a.scrollIntoView) a.scrollIntoView({ block: 'nearest' });
    };
    var choose = function (i) {
      var it = st.items[i];
      if (!it) return;
      var cb = opt.onPick;
      closePicker(true);
      if (typeof cb === 'function') cb(it.none ? null : { key: it.key || null, name: it.name });
    };
    var move = function (d) {
      if (!st.items.length) return;
      st.active = (st.active + d + st.items.length) % st.items.length;
      render();
    };
    input.addEventListener('input', function () { st.active = 0; render(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(st.active); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePicker(true); }
      else if (e.key === 'Tab') { closePicker(false); }
    });
    list.addEventListener('click', function (e) {
      var li = e.target.closest ? e.target.closest('.qx-opt') : null;
      if (li) choose(Number(li.getAttribute('data-i')));
    });
    var place = function () {
      if (!document.body.contains(anchor)) { closePicker(false); return; }
      var r = anchor.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
      var w = Math.min(Math.max(r.width, 320), vw - 16);
      pop.style.width = w + 'px';
      var left = Math.min(Math.max(8, r.left), vw - w - 8);
      var h = pop.offsetHeight || 360;
      var top = r.bottom + 4;
      if (top + h > vh - 8 && r.top - 4 - h > 8) top = r.top - 4 - h;
      pop.style.left = left + 'px';
      pop.style.top = Math.max(8, Math.min(top, vh - h - 8)) + 'px';
    };
    var outside = function (e) {
      if (!PK) return;
      if (pop.contains(e.target) || anchor.contains(e.target)) return;
      closePicker(false);
    };
    PK = { pop: pop, anchor: anchor, outside: outside, place: place };
    anchor.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', outside, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    if (curKey) {
      st.active = -1;
      render();
      var ci = st.items.findIndex(function (it) { return it.key === curKey; });
      st.active = ci >= 0 ? ci : 0;
    }
    render();
    place();
    input.focus();
  }

  // ── the current supplier ("What they pay now") ─────────────────────────────────────────────────────────────
  /** The current supplier's key for its logo: the one picked, else whatever the name resolves to. */
  function currentKey() {
    var C = g('CURRENT'), M = g('METER');
    if (C && C.supplier_key) return C.supplier_key;
    return keyOf((C && C.supplier) || (M && M.supplier) || '');
  }
  function currentButtonHtml() {
    var C = g('CURRENT'), M = g('METER');
    var name = (C && C.supplier) || '';
    var key = name ? ((C && C.supplier_key) || keyOf(name)) : null;
    var ph = M && M.supplier ? M.supplier : 'who they are with';
    return buttonHtml('cur_supplier', name ? { key: key, name: name } : null,
      { placeholder: ph, small: true, onclick: 'QuoteExtras.openCurrentPicker(this)' });
  }
  function openCurrentPicker(btn) {
    var C = g('CURRENT');
    openPicker(btn, {
      label: 'Current supplier', value: C && (C.supplier_key || C.supplier),
      onPick: function (sel) { setCurrentSupplier(sel); },
    });
  }
  /** Picked from the list (or typed): the name prints on the PDF, the key brings the logo. */
  function setCurrentSupplier(sel) {
    var C = g('CURRENT');
    if (!C) C = { supplier: '', product: '', u: null, d: null, nt: null, ew: null, sc: null, source: 'typed', edited: true };
    C.supplier = sel ? sel.name : '';
    C.supplier_key = sel ? (sel.key || null) : null;
    if (C.source === 'portfolio') C.edited = true;
    gset('CURRENT', C);
    var Q = g('QUOTE'), rq = g('renderQuotes'), pc = g('paintCurrent');
    if (Q && typeof rq === 'function') rq();
    if (typeof pc === 'function') pc();
    var b = document.getElementById('cur_supplier');
    if (b) b.focus();
  }

  // ── the current supplier of a meter typed in by hand (#xSupplier stays as the value holder) ────────────────
  function mountManualSupplier() {
    var sel = document.getElementById('xSupplier');
    if (!sel || document.getElementById('xSupplierBtn')) { syncManualSupplier(); return; }
    injectStyles();
    sel.style.display = 'none';
    sel.setAttribute('aria-hidden', 'true');
    sel.tabIndex = -1;
    var holder = document.createElement('div');
    holder.id = 'xSupplierPick';
    sel.parentNode.insertBefore(holder, sel.nextSibling);
    var lab = sel.parentNode.querySelector('label[for="xSupplier"]');
    if (lab) { lab.id = 'xSupplierLab'; lab.setAttribute('for', 'xSupplierBtn'); }
    syncManualSupplier();
  }
  function manualSel() {
    var sel = document.getElementById('xSupplier');
    if (!sel) return null;
    var v = sel.value;
    if (!v) return null;
    if (v === '__other') return { key: null, name: 'Another supplier' };
    return { key: keyOf(v), name: v };
  }
  function syncManualSupplier() {
    var holder = document.getElementById('xSupplierPick');
    if (!holder) return;
    holder.innerHTML = buttonHtml('xSupplierBtn', manualSel(), {
      placeholder: 'None / not known: everything is an acquisition', labelledby: 'xSupplierLab',
      onclick: 'QuoteExtras.openManualPicker(this)' });
  }
  function openManualPicker(btn) {
    var s = manualSel();
    openPicker(btn, {
      label: 'Current supplier', value: s && (s.key || s.name), allowNone: true,
      noneLabel: 'None / not known: everything is an acquisition',
      onPick: function (pick) {
        var sel = document.getElementById('xSupplier');
        if (!sel) return;
        if (!pick) sel.value = '';
        else {
          var want = pick.name;
          var o = Array.prototype.find.call(sel.options, function (x) { return x.value && x.value.toLowerCase() === want.toLowerCase(); });
          if (!o) { o = document.createElement('option'); o.value = want; o.textContent = want; sel.appendChild(o); }
          sel.value = o.value;
        }
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        syncManualSupplier();
        var b = document.getElementById('xSupplierBtn'); if (b) b.focus();
      },
    });
  }

  // ── "+ Quote" ──────────────────────────────────────────────────────────────────────────────────────────────
  var MQ = { meter: null, list: [], seq: 0 };
  function meterKey() { var mk = g('meterKeyOf'), M = g('METER'); return typeof mk === 'function' ? mk(M) : str(M && (M.id || M.mpan)); }
  function listFor() {
    var k = meterKey();
    if (MQ.meter !== k) { MQ.meter = k; MQ.list = []; }
    return MQ.list;
  }
  function hasManual() { return listFor().length > 0; }

  /** Price a manual line on the run's consumption, exactly as the page prices a pricebook line. */
  function priceManual(r, Q) {
    var add = r.uplift_included ? 0 : Number(Q.uplift || 0);
    var up = function (v) { return v == null ? null : v + add; };
    var nr = g('normRegs'), ec = g('energyCost');
    var regs = typeof nr === 'function'
      ? nr({ u: up(r.unit_rate_p_kwh), d: up(r.day_rate_p_kwh), nt: up(r.night_rate_p_kwh), ew: up(r.eve_weekend_p_kwh) }, r.rate_structure)
      : { u: up(r.unit_rate_p_kwh), d: up(r.day_rate_p_kwh), nt: up(r.night_rate_p_kwh), ew: up(r.eve_weekend_p_kwh) };
    var e = typeof ec === 'function' && Q.kwh ? ec(regs, Q.kwh, r.rate_structure) : null;
    r.u = regs.u; r.d = regs.d; r.nt = regs.nt; r.ew = regs.ew;
    r.basis = e ? e.basis : null; r.single = !!(e && e.single);
    r.annual = e ? e.energy + (Number(r.standing_charge_p_day) || 0) * 365 / 100 : null;
    return r;
  }

  /** Put this meter's manual lines into a run (after every price, and after each add or remove). */
  function applyManual(Q) {
    if (!Q) return Q;
    var list = listFor();
    Q.shortlist = (Q.shortlist || []).filter(function (x) { return !x.manual; });
    list.forEach(function (r) {
      priceManual(r, Q);
      if (r.annual != null) Q.shortlist.push({ win: r, others: [], manual: true });
    });
    var t = {};
    Q.shortlist.forEach(function (x) { t[x.win.term_months] = 1; });
    Q.terms = Object.keys(t).map(Number).sort(function (a, b) { return a - b; });
    if (Q.terms.length && Q.terms.indexOf(g('QUOTE_TERM')) < 0) setQuoteTerm(Q.terms[0]);
    return Q;
  }
  function setQuoteTerm(t) { gset('QUOTE_TERM', Number(t)); }

  /** The uplift actually inside a line's rates: its own for a manual or commission-ladder line, else the run's. */
  function lineUplift(r, Q) {
    var run = Number((Q && Q.uplift) || 0);
    if (!r) return run;
    if (r.uplift_included) return r.ladder_step == null ? run : Number(r.ladder_step);
    return run;
  }

  /**
   * The commission sentence CES's disclosure opens with, for the lines on the document. One uplift on every line:
   * CES's own words, unchanged. Lines carrying different uplifts (a "+ Quote" entered with its own): the range,
   * so the disclosure is never lower than the truth.
   */
  function disclosureSentence(lines, runUplift, aq) {
    var money = function (v) { return '£' + (v >= 100 ? Math.round(v).toLocaleString('en-GB') : (v || 0).toFixed(2)); };
    var ups = (lines || []).map(function (l) { return l && l.lu != null && isFinite(Number(l.lu)) ? Number(l.lu) : Number(runUplift) || 0; });
    if (!ups.length) ups = [Number(runUplift) || 0];
    var lo = Math.min.apply(null, ups), hi = Math.max.apply(null, ups), a = Number(aq) || 0;
    if (Math.abs(hi - lo) < 0.00001) {
      return 'The prices quoted include ' + lo.toFixed(2) + ' p/kwh or estimated annual value of ' + money(lo * a / 100)
        + ' commission for Commercial Energy Solutions Ltd (CES).';
    }
    return 'The prices quoted include between ' + lo.toFixed(2) + ' and ' + hi.toFixed(2) + ' p/kwh (shown against each supplier '
      + 'on request), or an estimated annual value of ' + money(lo * a / 100) + ' to ' + money(hi * a / 100)
      + ' commission for Commercial Energy Solutions Ltd (CES).';
  }

  /** The badge and the Remove button a manual line carries in the results. */
  function manualCell(r) {
    if (!r || !r.manual) return '';
    var Q = g('QUOTE');
    return '<span class="pill p-warn" title="Added by hand with + Quote: rates as ' + escH(r.supplier_name || 'the supplier')
      + ' quoted them, not from a pricebook">added by hand</span>'
      + '<button type="button" class="qx-x" onclick="QuoteExtras.removeManual(\'' + escH(r.mid) + '\')"'
      + ' aria-label="Remove the ' + escH(r.supplier_name || '') + ' quote you added">Remove</button>'
      + '<div style="font-size:10.5px;color:var(--text-2);margin-top:3px">'
      + (r.uplift_included
          ? 'rates as quoted, with ' + Number(r.ladder_step || 0).toFixed(2) + 'p CES uplift already in them'
          : 'supplier’s own rates, with the ' + Number((Q && Q.uplift) || 0).toFixed(2) + 'p uplift added')
      + '</div>';
  }

  function removeManual(mid) {
    var list = listFor();
    var i = list.findIndex(function (r) { return r.mid === mid; });
    if (i < 0) return;
    var r = list[i];
    list.splice(i, 1);
    var P = g('PICKED'), pk = g('pickKey');
    if (P && typeof pk === 'function') P.delete(pk(r));
    var Q = g('QUOTE');
    applyManual(Q);
    refreshAfterChange(Q);
  }

  function refreshAfterChange(Q) {
    var rq = g('renderQuotes'), sq = g('saveQuote');
    if (Q && Q.shortlist.length) {
      var card = document.getElementById('quoteCard'); if (card) card.classList.remove('hide');
      if (typeof rq === 'function') rq();
    } else {
      var t = document.getElementById('quoteTables'); if (t) t.innerHTML = '<div class="note warn">Nothing to show. Press + Quote to add a supplier’s price.</div>';
      var tt = document.getElementById('termTabs'); if (tt) tt.innerHTML = '';
      var pb = document.getElementById('pickBar'); if (pb) pb.innerHTML = emptyBarHtml();
    }
    if (Q && typeof sq === 'function' && Q.shortlist.length) sq();
  }
  function emptyBarHtml() {
    return '<div class="pb-row"><button class="act" type="button" id="qxAddBtn" onclick="QuoteExtras.openAddQuote()">+ Quote</button>'
      + '<span style="font-size:12px;color:var(--muted)">Add a price from a supplier with no pricebook here, Drax or PE Solutions say.</span></div>';
  }

  /** The dialog. Rates entered per register of this meter, plus a single unit rate for a single-rate product. */
  function openAddQuote() {
    var Q = g('QUOTE'), M = g('METER');
    if (!Q || !M) { alert('Price the meter first, then add the supplier’s quote to the results.'); return; }
    injectStyles();
    var gas = M.utility === 'gas';
    var mr = g('meterRegisters');
    var regs = gas ? ['total'] : (typeof mr === 'function' ? mr() : ['total']);
    var multi = regs.length > 1 || regs[0] === 'night';
    var LAB = { day: 'Day rate (p/kWh)', night: regs[0] === 'night' ? 'Off-peak rate (p/kWh)' : 'Night rate (p/kWh)', ew: 'Evening & weekend rate (p/kWh)' };
    var termNow = Number(g('QUOTE_TERM')) || (Q.terms && Q.terms[0]) || 12;
    var upNow = Number(Q.uplift || 0);
    var st = { sel: null };

    var field = function (id, label, inner, cls, hint) {
      return '<div class="qx-f' + (cls ? ' ' + cls : '') + '"><label' + (id ? ' for="' + id + '"' : '') + (id ? ' id="' + id + 'Lab"' : '') + '>'
        + escH(label) + '</label>' + inner + (hint ? '<div class="qx-hint">' + hint + '</div>' : '') + '</div>';
    };
    var numIn = function (id, ph) { return '<input id="' + id + '" class="mono" inputmode="decimal" autocomplete="off" placeholder="' + escH(ph || '') + '">'; };
    var termOpts = TERMS.slice();
    if (termOpts.indexOf(termNow) < 0) termOpts.push(termNow);
    termOpts.sort(function (a, b) { return a - b; });

    var wrap = document.createElement('div');
    wrap.className = 'qx-wrap';
    wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-labelledby', 'qxTitle');
    wrap.innerHTML = '<div class="qx-card">'
      + '<h2 id="qxTitle">Add a supplier’s quote</h2>'
      + '<p>For a supplier with no pricebook on the desk (Drax, PE Solutions, anyone), or a price a supplier sent you. It joins '
      + 'the results by annual cost, prints on the customer PDF with its logo and is kept with this saved quote. '
      + (gas ? 'Gas' : 'This meter is ' + escH(regs.join(' / ').replace('total', 'single rate').replace('ew', 'evening & weekend')))
      + ', ' + Number(Q.aq || 0).toLocaleString('en-GB') + ' kWh a year from ' + escH(fmtDate(Q.start)) + '.</p>'
      + '<div class="qx-grid">'
      + field('', 'Supplier', '<div id="qxSupHold"></div>', 'w2')
      + field('qxProduct', 'Product name', '<input id="qxProduct" autocomplete="off" placeholder="e.g. Fixed 24 months">', 'w2')
      + field('qxTerm', 'Term', '<select id="qxTerm">' + termOpts.map(function (t) {
          return '<option value="' + t + '"' + (t === termNow ? ' selected' : '') + '>' + t + ' months</option>'; }).join('') + '</select>')
      + '<div class="qx-sec">Rates</div>'
      + (multi
          ? regs.map(function (r) { return field('qxR_' + r, LAB[r], numIn('qxR_' + r)); }).join('')
            + field('qxR_unit', 'Or one unit rate (p/kWh)', numIn('qxR_unit', 'single-rate product'), '',
                    'Only for a single-rate product on this meter. Leave the register rates empty.')
          : field('qxR_unit', 'Unit rate (p/kWh)', numIn('qxR_unit')))
      + field('qxSc', 'Standing charge (p/day)', numIn('qxSc', '0 if none'))
      + '<div class="qx-f all"><label class="qx-check"><input type="checkbox" id="qxInc" checked> These rates already include our uplift of</label>'
      + '<div class="qx-inline" style="margin-top:6px"><input id="qxIncUp" class="mono" inputmode="decimal" aria-label="Uplift already in these rates, p/kWh" value="'
      + upNow.toFixed(2) + '"><span style="font-size:12px;color:var(--text-2)">p/kWh</span></div>'
      + '<div class="qx-hint" id="qxIncHint">A supplier portal’s price normally has the uplift you set on it inside it. Untick to enter the '
      + 'supplier’s own rates and have this run’s ' + upNow.toFixed(2) + 'p added, as on every pricebook line.</div></div>'
      + '<div class="qx-f all"><label class="qx-check"><input type="checkbox" id="qxGreen"> Renewable (green) product</label></div>'
      + '</div>'
      + '<div class="qx-msg" id="qxMsg" role="status" aria-live="polite"></div>'
      + '<div class="qx-btns"><button class="act" type="button" id="qxSave">Add quote</button>'
      + '<button class="act ghost" type="button" id="qxCancel">Cancel</button></div></div>';
    document.body.appendChild(wrap);

    var $q = function (id) { return wrap.querySelector('#' + id); };
    var paintSup = function () {
      $q('qxSupHold').innerHTML = buttonHtml('qxSupBtn', st.sel, { placeholder: 'Choose a supplier' });
      $q('qxSupBtn').addEventListener('click', function () {
        openPicker($q('qxSupBtn'), { label: 'Supplier of this quote', value: st.sel && (st.sel.key || st.sel.name), tagPricebook: true,
          onPick: function (sel) { st.sel = sel; paintSup(); var b = $q('qxSupBtn'); if (b) b.focus(); } });
      });
    };
    paintSup();
    var inc = $q('qxInc'), incUp = $q('qxIncUp');
    inc.addEventListener('change', function () { incUp.disabled = !inc.checked; });
    var prevFocus = document.activeElement;
    var close = function () {
      closePicker(false);
      document.removeEventListener('keydown', onKey, true);
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      var back = document.getElementById('qxAddBtn') || prevFocus;
      if (back && back.focus) back.focus();
    };
    var onKey = function (e) {
      if (e.key === 'Escape' && !PK) { e.preventDefault(); close(); }
      if (e.key === 'Tab') {                          // keep focus inside the dialog
        var f = Array.prototype.filter.call(wrap.querySelectorAll('button,input,select'), function (x) { return !x.disabled && x.offsetParent !== null; });
        if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    wrap.addEventListener('mousedown', function (e) { if (e.target === wrap) close(); });
    $q('qxCancel').addEventListener('click', close);
    $q('qxSave').addEventListener('click', function () {
      var msg = $q('qxMsg');
      var say = function (t) { msg.innerHTML = '<div class="note bad">' + t + '</div>'; };
      var res = readForm({
        sel: st.sel, product: $q('qxProduct').value, term: $q('qxTerm').value,
        unit: $q('qxR_unit') ? $q('qxR_unit').value : '',
        day: $q('qxR_day') ? $q('qxR_day').value : '', night: $q('qxR_night') ? $q('qxR_night').value : '',
        ew: $q('qxR_ew') ? $q('qxR_ew').value : '', sc: $q('qxSc').value,
        inc: inc.checked, incUp: incUp.value, green: $q('qxGreen').checked,
      }, { gas: gas, regs: regs, rs: M.rate_structure || null });
      if (res.error) { say(escH(res.error)); return; }
      var r = res.row;
      r.mid = 'mq' + (++MQ.seq);
      priceManual(r, Q);
      if (r.annual == null) {
        say('Those rates cannot price this meter as it is set up (' + escH(regs.join(' / ')) + '). Give a rate for every register, or one unit rate.');
        return;
      }
      listFor().push(r);
      applyManual(Q);
      setQuoteTerm(r.term_months);
      var P = g('PICKED'), pk = g('pickKey'), sp = g('savePicked');
      if (P && typeof pk === 'function') P.add(pk(r));
      close();
      refreshAfterChange(Q);               // redraws the bar, so focus goes to the NEW + Quote button
      if (typeof sp === 'function') sp();
      var nb = document.getElementById('qxAddBtn'); if (nb) nb.focus();
    });
    var first = $q('qxSupBtn'); if (first) first.focus();
  }

  /**
   * A saved quote priced again ("Price again"): its manual lines come back as they were entered. Call once METER is the
   * saved quote's meter and before priceMeter. A line saved before 1 Dec 2026 has no manual lines, so nothing happens.
   */
  function restoreManual(lines) {
    var list = listFor();
    list.length = 0;
    (lines || []).forEach(function (l) {
      if (!l || !l.manual) return;
      var inc = l.inc !== false;
      var pick = function (incl, base) { return inc ? (incl == null ? null : Number(incl)) : (base == null ? null : Number(base)); };
      list.push({
        manual: true, mid: 'mq' + (++MQ.seq), supplier_key: l.key, supplier_name: l.name, product_key: 'manual',
        product_display: l.pname || l.product || 'Quoted price', product_name: l.pname || null, product_code: null,
        term_months: Number(l.term), sale_type: 'any', rate_structure: l.rs || 'single', green: !!l.green,
        sc_type: Number(l.sc) === 0 ? 'no_sc' : null, standing_charge_p_day: Number(l.sc) || 0, capacity_p_kva_month: null,
        unit_rate_p_kwh: pick(l.u, l.bu), day_rate_p_kwh: pick(l.d, l.bd), night_rate_p_kwh: pick(l.nt, l.bnt),
        eve_weekend_p_kwh: pick(l.ew, l.bew),
        uplift_included: inc, ladder_step: inc ? (l.lu == null ? 0 : Number(l.lu)) : null, set_uplift_p_kwh: null,
        bands: new Set(['—']), folded: 1, contract_end: null,
      });
    });
    return list.length;
  }

  function fmtDate(iso) {
    var s = str(iso).slice(0, 10).split('-');
    return s.length === 3 ? s[2] + '/' + s[1] + '/' + s[0] : str(iso);
  }

  /**
   * The dialog's boxes to a line, or {error}. Pure: the Node tests drive it directly.
   * f: {sel, product, term, unit, day, night, ew, sc, inc, incUp, green}; m: {gas, regs, rs}.
   */
  function readForm(f, m) {
    if (!f.sel || !str(f.sel.name).trim()) return { error: 'Choose the supplier (or type its name in the supplier search).' };
    var term = Math.round(Number(f.term));
    if (!isFinite(term) || term < 1 || term > 120) return { error: 'The term is in months, 1 to 120.' };
    var unit = num(f.unit), day = num(f.day), night = num(f.night), ew = num(f.ew), sc = num(f.sc);
    var rates = { unit: unit, day: day, night: night, ew: ew };
    for (var k in rates) {
      if (rates[k] !== null && (isNaN(rates[k]) || rates[k] < 0 || rates[k] > 300)) return { error: 'A rate is in pence per kWh, 0 to 300. Check the ' + (k === 'ew' ? 'evening & weekend' : k) + ' rate.' };
    }
    if (sc === null) return { error: 'Give the standing charge in pence per day (0 if there is none).' };
    if (isNaN(sc) || sc < 0 || sc > 5000) return { error: 'The standing charge is in pence per day, 0 to 5,000.' };
    var regs = m.regs || ['total'];
    var anyReg = day !== null || night !== null || ew !== null;
    if (unit === null && !anyReg) return { error: 'Give the unit rate' + (regs.length > 1 ? ', or the rate for each register' : '') + '.' };
    if (unit !== null && anyReg) return { error: 'Give either one unit rate or the register rates, not both.' };
    var incUp = 0;
    if (f.inc) {
      incUp = num(f.incUp);
      if (incUp === null || isNaN(incUp) || incUp < 0 || incUp > 10) return { error: 'The uplift already in the rates is in pence per kWh, 0 to 10.' };
    }
    var rs;
    if (unit !== null) rs = 'single';
    else if (m.gas) rs = 'single';
    else rs = m.rs || (regs.indexOf('ew') >= 0 ? (regs.indexOf('night') >= 0 ? 'day_night_ew' : 'eve_weekend') : regs[0] === 'night' ? 'off_peak' : 'day_night');
    if (unit === null && regs.length > 1) {
      var missing = regs.filter(function (r) { return rates[r] === null; });
      if (missing.length) return { error: 'Give a rate for every register (' + missing.join(', ').replace('ew', 'evening & weekend') + '), or one unit rate.' };
    }
    var name = str(f.sel.name).trim();
    var key = f.sel.key || ('other:' + slug(name));
    // product_key is the same for every manual line, so the tick key (pickKey: supplier, product, term, the supplier's
    // own rates) is the same when a saved quote is priced again and its manual lines are put back.
    return { row: {
      manual: true, supplier_key: key, supplier_name: name, product_key: 'manual',
      product_display: str(f.product).trim() || 'Quoted price', product_name: str(f.product).trim() || null, product_code: null,
      term_months: term, sale_type: 'any', rate_structure: rs, green: !!f.green,
      sc_type: sc === 0 ? 'no_sc' : null, standing_charge_p_day: sc, capacity_p_kva_month: null,
      unit_rate_p_kwh: unit, day_rate_p_kwh: day, night_rate_p_kwh: night, eve_weekend_p_kwh: ew,
      uplift_included: !!f.inc, ladder_step: f.inc ? incUp : null, set_uplift_p_kwh: null,
      bands: new Set(['—']), folded: 1, contract_end: null,
    } };
  }

  // ── the gas zone from a full postcode (pricing_gas_zone_lookup, 20261201_04) ──────────────────────────────
  /** {ldz, exit_zone, src, matched, grain, other} or null. Throws on a database error, like the page's q(). */
  async function gasZone(postcode) {
    var sb = g('sb');
    if (!sb || !str(postcode).trim()) return null;
    var res = await sb.rpc('pricing_gas_zone_lookup', { p_postcode: postcode });
    if (res.error) throw new Error(res.error.message || 'the gas zone lookup failed');
    var d = Array.isArray(res.data) ? res.data[0] : res.data;
    return d && d.ldz ? d : null;
  }

  root.QuoteExtras = {
    VERSION: VERSION, EXTRA: EXTRA,
    directory: directory, keyOf: keyOf, nameOf: nameOf,
    buttonHtml: buttonHtml, openPicker: openPicker, closePicker: closePicker,
    currentKey: currentKey, currentButtonHtml: currentButtonHtml, openCurrentPicker: openCurrentPicker, setCurrentSupplier: setCurrentSupplier,
    mountManualSupplier: mountManualSupplier, syncManualSupplier: syncManualSupplier, openManualPicker: openManualPicker,
    hasManual: hasManual, applyManual: applyManual, openAddQuote: openAddQuote, removeManual: removeManual, manualCell: manualCell,
    restoreManual: restoreManual,
    emptyBarHtml: emptyBarHtml, lineUplift: lineUplift, disclosureSentence: disclosureSentence,
    gasZone: gasZone,
    _test: { norm: norm, loose: loose, readForm: readForm, priceManual: priceManual, disclosureSentence: disclosureSentence, MQ: MQ },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.QuoteExtras;
})(typeof window !== 'undefined' ? window : this);
