/**
 * NHH & Gas Multisite generator (pricing desk, 15 Dec 2026).
 *
 * CES: "Sometimes we get asked to build something called a NHH multisite, for this we currently have to search up
 * multiple meters one by one in UC and meticulously copy and paste into the multisite excel file. I would like you to
 * use the exact same formatting we currently have ... select with a little tickbox the MPANs / MPRNs we would like to
 * quote, then we select term and all that etc, and it uses the pricebooks only to generate a multisite separated by
 * supplier and term as they are currently. With the NHH simply hide the kva row ... It may also be nice to add a little
 * supplier logo next to the name ... We should also have a vertical search feature where we search MPAN / MPRN,
 * select start date (this should also work with different start dates for each meter), and AQ - however, this should
 * be autofilled anyway from our data." And: "If a supplier can price above 60% of meters, keep the supplier in. Also
 * give us the option to select/deselect suppliers we want quoted in the first place."
 *
 * Two halves:
 *
 *   fillMultisite(templateBytes, spec)  fills CES's OWN templates (public/quote-templates/nhh-multisite.xlsx is
 *        "HH Multi site Price sheet v3", gas-multisite.xlsx is "Price Sheet Gas Multisite v3", byte for byte as CES
 *        sent them). The rule learned on the single-site price sheets (supplier-quotes.js) holds here: nothing that is
 *        not being changed is re-serialised. The zip is opened, sheet1.xml / workbook.xml / sharedStrings.xml /
 *        [Content_Types].xml / the rels / the drawing are edited AS TEXT, and every other part (styles.xml, the theme,
 *        printer settings, customXml) is copied with its original compressed bytes. Every style number is READ from the
 *        template's own rows: the first, middle and last site row of each term block, the header, the totals and the
 *        Vs Current rows, the first nine (NHH) or seven (gas) supplier blocks. A term or a supplier beyond what the
 *        template holds repeats the template's last one.
 *
 *        17 Dec 2026 (CES): "a separate tab showing the cheapest supplier mix ... it should select the cheapest
 *        supplier for each term ... format as I have" (Zak's hand-made tab on a customer's gas multisite). The NHH and
 *        gas workbooks get a second sheet, "Cheapest supplier mix": the site columns and the current contract as on
 *        the first sheet, then for each term ONE block shaped like the current contract (supplier, its rates, Total
 *        Cost) holding, for every meter, whichever supplier on that term's sheet costs least for it, with Total Cost
 *        and Vs Current under it. Full supplier names ("keep the full name of suppliers"). Not on the 3-rate sheet
 *        ("dont add this feature to the 3 rate sheet") until 19 Dec 2026 (below).
 *
 *        19 Dec 2026 (CES, with two sheets: the generator's own NHH workbook with the mix moved by hand, and a hand-made
 *        one with a renewal comparison): "Lets get rid of the second cheapest supplier mix tab and move it to where
 *        demonstrated in the other pricesheet for all pricesheets and add the compare to renewal option". The mix is no
 *        longer a second tab: it is a block on the first sheet right after the current contract ("move the cheapest
 *        supplier mix to just infront of the current contract"). A renewal offer, when one is typed in, is the next
 *        block ("E.ON Next (Renewal)"), with Vs Current under it, and every supplier (and the mix) gets a Vs Renewal
 *        row under its Vs Current. "First we have to pick a logo or name (has to be size 18 font)": the supplier
 *        headings are the name alone, every one in the template's first heading style (18pt on the NHH sheet, where
 *        CES's template had the fourth supplier onwards at 12pt), and no logos.
 *
 *        19 Dec 2026, later (Zak: "automatically select the renewal rates and fill it out automatically to the 1/2/3
 *        year rates from the NHH multisite, but also have the small option to fill out [by hand]"): the page fills the
 *        renewal offer from the price run (the supplier's own renewal-book quote). When the offer IS that supplier's
 *        quote on every meter, its block is not drawn twice: a supplier marked hidden gets no block on the sheet but is
 *        still weighed by the mix, so the mix is what it was.
 *
 *        19 Dec 2026, later still (Adam, via Zak: "he doesnt want a full redesign, but he likes the banner at the top of
 *        the current HH price sheet ... incorporate this banner into all multisite price sheets"): spec.banner, the HH
 *        sheet's own CES banner (public/quote-templates/ces-banner.png, cut from that sheet's picture as it shows it),
 *        goes in a row of its own above everything: the picture at the size the HH sheet shows it, and the row filled
 *        with the banner's navy to the last column, so the band runs the width of the sheet.
 *
 *        19 Dec 2026, 15:17 (Zak: "the 3 rate meter design in general looks shit ... the green looks fucking shit.
 *        Lets redesign the 3 rate multisite to match the design format of the other 2 templates and lets also hide
 *        the FiT calculations"): public/quote-templates/elec-3rate-multisite.xlsx is CES's 3-rate sheet restyled to
 *        the NHH sheet's look (grey headings instead of green, the term in red on grey instead of cyan, 18pt names,
 *        the NHH row heights and Total Cost style, "PLEASE NOTE"), every formula, label and column as CES made it;
 *        the current contract's FITs column is hidden, as the NHH sheet's are. Templates are fetched with the module's
 *        version, so a changed template is never served from a cache.
 *
 *        19 Dec 2026, 15:54 (Zak: "ensure the 3 rate meter also has the cheapest supplier mix section infront of
 *        current contract section", "in front of" meaning where the NHH and gas sheets have it): the 3-rate sheet gets
 *        the mix block too, right after Current Rates, shaped like it (Supplier, Day, Night, Ev/Wkend, FITs hidden,
 *        Standing Charge, Total Cost) with Total Cost under it. A meter's cost for the pick counts its Ev/Wkend kWh, as
 *        the row formula does.
 *
 *        19 Dec 2026, 16:33 (Zak: "the vs current section seems to have dissapeared. On the compare to renewal sheet,
 *        firstly it should show vs current and then vs renewal beneath that. Secondly, the cheapest supplier mix
 *        section should be to the right of the Renewal rates ... Also ensure we can generate the (vs renewal)
 *        pricesheet, even without filling out every small renewal quote"): the 3-rate sheet, which has no Vs row of its
 *        own, gets Vs Current (and Vs Renewal under it) drawn in its Total Cost row's style, under every supplier and
 *        the mix; the renewal offer comes straight after the current contract, then the mix, then the suppliers, on
 *        every sheet; and an offer with some meters or terms not filled in still goes on: those show "No price" and
 *        every comparison with the offer is like for like, on the meters both have a price for.
 *
 *        19 Dec 2026, 18:35 (Zak: "with corona, their standard product on our portal shows up as fixed and their fixed
 *        product doesnt show up at all. Lets please add their fixed and standard product (both) into the price
 *        sheets"): a supplier whose products are separate offers (the matcher marks them: product_line) gets one block
 *        per product, "Corona Energy (Fixed)" and "Corona Energy (Standard)", each priced, ticked, compared and picked
 *        by the mix on its own. A supplier's renewal offer filled from the run takes the cheaper of its products, as it
 *        did when only one could show.
 *
 *   mount(host, deps)  the page: find meters (portfolio or UtilityClick), one row each with its own start date and
 *        consumption, terms, uplift, the suppliers to ask, then every meter through pricing_match_rates (the same
 *        server match the desk's Price a meter uses) with the desk's own sale-type gate, uplift and annual maths
 *        (normRegs / energyCost are passed in from pricing.html, not copied).
 *
 * 22 Dec 2026 (Zak: "+ add customer ... add a meter ... add a contract and list within it as new business, live, or lead,
 * out of contract. This should then allow us to price these meters with the NHH & Gas multisite generator"): the desk's own
 * contract records (crm_contracts, imported or added by hand on a company page) now give a meter its Current Contract
 * rates when no broker-portfolio contract has them running today, so a Lead's or an out-of-contract meter's Vs Current is
 * against what the customer pays now. A meter whose last contract is marked Out of Contract, with nothing running or
 * lined up, is priced from tomorrow and said so (not "start date guessed"). Lead, Live and New business need nothing new:
 * crm_meters_v already gives the day after their end. A company's meters come in with one press (addCrmCustomer: the
 * company page's button, and "Add every ... meter of" for a company found in the CRM data). A meter whose broker-portfolio
 * contract is running with rates is read exactly as before.
 *
 * Only the logins switched on for it see the page (isOwner). It reads nothing a pricing login cannot already read.
 */
(function (root) {
  'use strict';
  var VERSION = '2026-12-22.1';
  // 19 Dec 2026: a block's key is its supplier, or its supplier and product ("corona~Fixed") where a supplier's
  // products are separate offers. The supplier part is what ticks, logos, names and the renewal match go by.
  function supOf(key) { var k = String(key == null ? '' : key), i = k.indexOf('~'); return i < 0 ? k : k.slice(0, i); }
  function lineOf(key) { var k = String(key == null ? '' : key), i = k.indexOf('~'); return i < 0 ? null : k.slice(i + 1); }
  function lineKey(r) { return r.supplier_key + (r.product_line ? '~' + r.product_line : ''); }
  var NO_PRICE = 'No price';
  // 19 Dec 2026: the CES banner. The picture is the HH price sheet's own banner at the height that sheet shows it
  // (1,402,395 EMU, 110.4pt); its row is a little taller, so the row's navy shows above and below it rather than the
  // white of the next row (a picture a hair taller than its row left a one-pixel step at its end)
  var BANNER_PT = 112, BANNER_PIC_PT = 110.4, BANNER_NAVY = 'FF26345A';

  // 15 Dec 2026 (CES): "only add this to my account 'zak'". 16 Dec 2026: "please add the NHH multisite and gas
  // generator to Ben's account". Who has it is a switch on the login now: profiles.pricing_multisite, which
  // staff_whoami() returns as multisite (Zak and Ben). The next person is a database change, not a deploy.
  function isOwner(me) {
    return !!(me && me.multisite === true);
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════
  // The zip, opened and closed without disturbing what is inside (as supplier-quotes.js does).
  // ═════════════════════════════════════════════════════════════════════════════════════════
  var CRC = (function () {
    var t = new Int32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
    return t;
  })();
  function crc32(buf) {
    var c = -1;
    for (var i = 0; i < buf.length; i++) c = (c >>> 8) ^ CRC[(c ^ buf[i]) & 0xFF];
    return (c ^ -1) >>> 0;
  }
  function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      return Promise.reject(new Error('this browser cannot open the multisite template (no DecompressionStream); use Chrome, Edge or a current Firefox'));
    }
    var ds = new DecompressionStream('deflate-raw');
    var w = ds.writable.getWriter(); w.write(bytes); w.close();
    return new Response(ds.readable).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }
  function unzip(buf) {
    var dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), dec = new TextDecoder();
    var eocd = -1;
    for (var i = buf.length - 22; i >= 0 && i > buf.length - 66000; i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
    if (eocd < 0) throw new Error('the multisite template is not a readable .xlsx');
    var n = dv.getUint16(eocd + 10, true), at = dv.getUint32(eocd + 16, true);
    var entries = [], byName = {};
    for (var k = 0; k < n; k++) {
      if (dv.getUint32(at, true) !== 0x02014b50) throw new Error('the multisite template zip index is damaged');
      var method = dv.getUint16(at + 10, true), crc = dv.getUint32(at + 16, true);
      var csize = dv.getUint32(at + 20, true), usize = dv.getUint32(at + 24, true);
      var nlen = dv.getUint16(at + 28, true), elen = dv.getUint16(at + 30, true), clen = dv.getUint16(at + 32, true);
      var lho = dv.getUint32(at + 42, true);
      var name = dec.decode(buf.subarray(at + 46, at + 46 + nlen));
      // The LOCAL header's extra field can differ in length from the central one: the payload is found from the local.
      var lnlen = dv.getUint16(lho + 26, true), lelen = dv.getUint16(lho + 28, true);
      var start = lho + 30 + lnlen + lelen;
      var e = { name: name, method: method, crc: crc, csize: csize, usize: usize, raw: buf.subarray(start, start + csize) };
      entries.push(e); byName[name] = e;
      at += 46 + nlen + elen + clen;
    }
    return { entries: entries, byName: byName };
  }
  function readPart(zip, name) {
    var e = zip.byName[name];
    if (!e) return Promise.resolve(null);
    if (e.method === 0) return Promise.resolve(new TextDecoder().decode(e.raw));
    return inflateRaw(e.raw).then(function (b) { return new TextDecoder().decode(b); });
  }
  /**
   * Write the archive back: untouched entries keep their exact compressed bytes, CRC and method; edited text parts and
   * new parts (the logos, a drawing the gas template never had) go in STORED. Pinned timestamp: same input, same bytes.
   */
  function rezip(zip, edits, drop, added) {
    var enc = new TextEncoder(), locals = [], central = [], offset = 0, count = 0;
    var DOS_TIME = 0, DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
    var list = zip.entries.map(function (e) { return e; });
    (added || []).forEach(function (a) { list.push({ name: a.name, added: a.data }); });
    list.forEach(function (e) {
      if (drop && drop.indexOf(e.name) >= 0) return;
      var data, method, crc, usize;
      if (e.added) {
        data = typeof e.added === 'string' ? enc.encode(e.added) : e.added;
        method = 0; crc = crc32(data); usize = data.length;
      } else if (Object.prototype.hasOwnProperty.call(edits, e.name)) {
        data = enc.encode(edits[e.name]); method = 0; crc = crc32(data); usize = data.length;
      } else { data = e.raw; method = e.method; crc = e.crc; usize = e.usize; }
      var name = enc.encode(e.name);
      var lh = new Uint8Array(30), dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0, true);
      dv.setUint16(8, method, true); dv.setUint16(10, DOS_TIME, true); dv.setUint16(12, DOS_DATE, true);
      dv.setUint32(14, crc, true); dv.setUint32(18, data.length, true); dv.setUint32(22, usize, true);
      dv.setUint16(26, name.length, true); dv.setUint16(28, 0, true);
      locals.push(lh, name, data);
      var ch = new Uint8Array(46), cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
      cv.setUint16(8, 0, true); cv.setUint16(10, method, true); cv.setUint16(12, DOS_TIME, true); cv.setUint16(14, DOS_DATE, true);
      cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, usize, true);
      cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true);
      central.push(ch, name);
      offset += 30 + name.length + data.length; count++;
    });
    var cdSize = central.reduce(function (n, b) { return n + b.length; }, 0);
    var eocd = new Uint8Array(22), ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, count, true); ev.setUint16(10, count, true);
    ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
    var parts = locals.concat(central, [eocd]), total = 0;
    parts.forEach(function (b) { total += b.length; });
    var out = new Uint8Array(total), p = 0;
    parts.forEach(function (b) { out.set(b, p); p += b.length; });
    return out;
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════
  // CES's three multisite templates, measured (15 Dec 2026).
  //
  // A term block is: title row ("12 Months"), the header row (customer name, "Current Contract", one merged supplier
  // name per block), the column headings, the site rows, Total Cost, Vs Current (not on the 3-rate sheet), then the
  // spacer rows before the next block. Columns are given 1-based (A = 1).
  // ═════════════════════════════════════════════════════════════════════════════════════════
  var LAYOUTS = {
    electricity: {
      key: 'electricity', label: 'NHH', file: 'nhh-multisite.xlsx', title: 'HH Multi site v3',
      titles: [2, 12, 22],         // the 12, 24 and 36 month blocks
      siteRows: 4, vsRow: true,    // rows 5-8 in the first block
      footer: 31,                  // PLEASE NOTE and the commission paragraph
      supStart: 16, supWidth: 6, supBlocks: 9,       // P..BQ: nine suppliers of six columns
      // NHH has no capacity charge: CES's own NHH multisite for one customer hid H (KVA), L and every supplier's capacity
      // column (the FITs columns are hidden in the template already). "simply hide the kva row".
      hideCols: [8, 12], hideSupOffsets: [2],
      col: { mpan: 2, top: 3, start: 4, site: 5, day: 6, night: 7, kva: 8,
             curSupplier: 9, curDay: 10, curNight: 11, curCap: 12, curFits: 13, curSc: 14, curTotal: 15 },
      cust: 2, curLabel: 9, curTotValue: 14,
      sup: { day: 0, night: 1, cap: 2, fits: 3, sc: 4, total: 5, totValue: 4, vsValue: 5 },
      commission: true,
      mix: true,                   // the "Cheapest Supplier Mix" block (17 Dec 2026 a tab; 19 Dec 2026 after the current contract)
      // 19 Dec 2026: every supplier heading in the first block's style. CES's template has its first three supplier
      // headings at 18pt and the other six at 12pt ("has to be size 18 font").
      headStyleBlock: 0,
    },
    gas: {
      key: 'gas', label: 'Gas', file: 'gas-multisite.xlsx', title: 'Gas Multisite v3',
      titles: [2, 11, 20], siteRows: 3, vsRow: true, footer: 28,
      supStart: 10, supWidth: 3, supBlocks: 7,       // J..AD: seven suppliers of three columns
      hideCols: [], hideSupOffsets: [],
      col: { site: 2, mprn: 3, aq: 4, start: 5, curSupplier: 6, curUnit: 7, curSc: 8, curTotal: 9 },
      cust: 2, curLabel: 6, curTotValue: 8,
      sup: { unit: 0, sc: 1, total: 2, totValue: 1, vsValue: 2 },
      commission: true,
      mix: true,
      headStyleBlock: 0,
    },
    // 15 Dec 2026 (CES): "for any eve/weekend meter please use the attached multisite formatting" (Elec Multisite
    // 3 rates, a hotel's sheet). Day, Night and Ev/Wkend EAC; the current contract with its own
    // FITs column; five supplier blocks of Day, Night, Ev/Wkend, Standing Charge and Total; no Vs Current row; a
    // first and a last site row only; no commission sentence in its note.
    // 19 Dec 2026: the template restyled to the NHH sheet's look (see the top of this file); the rows, columns and
    // formulas below are unchanged by it.
    three: {
      key: 'three', label: 'Elec 3 rate', file: 'elec-3rate-multisite.xlsx', title: 'Elec Multisite 3 rates',
      titles: [2, 10, 18], siteRows: 2, vsRow: false,
      footer: 26,                  // the note; rows 24-25 close the last block
      supStart: 16, supWidth: 5,
      // P..AO. CES's third block (Z..AE) carries a hidden, empty FiT column (AC) the others do not have, and the
      // 36-month block has four suppliers, not five. Every block on the output is the same five columns.
      tplBlocks: [[16, 17, 18, 19, 20], [21, 22, 23, 24, 25], [26, 27, 28, 30, 31], [32, 33, 34, 35, 36], [37, 38, 39, 40, 41]],
      // The supplier boxes in CES's sheet were edited by hand and five of the fifteen lost their left border on the
      // last site row (P6, U6, AK6, P14, AF22 ...). Every block is drawn as the one block whose box is whole: the
      // first supplier of the 36-month block (P21:T22).
      styleBlock: 0, siteStyleTerm: 2,
      fit: [[2, 0.9, 'site'], [9, 1.05, 'supplier']],     // [column, width per character, what it holds]
      // CES's Night and Ev/Wkend EAC show "531.00" on the first site row and "7250" on the last, beside a Day EAC of
      // "1,066"; the last row's Ev/Wkend rates drop to three decimals. Each column shows one format on every row:
      // its first row's, and every EAC as the Day EAC (#,##0).
      fmtCols: { 6: 3, 7: 3 }, sameFmtDown: true,
      // 19 Dec 2026 (Zak: "hide the FiT calculations"): the current contract's FITs column (M), hidden as the NHH
      // sheet's are. Its formula still adds it in; nothing is ever put in it (no supplier block has one). The mix
      // block takes the current contract's widths, so its FITs column is hidden too.
      hideCols: [13], hideSupOffsets: [],
      // 19 Dec 2026, 15:54 (Zak): the Cheapest Supplier Mix, right after Current Rates, as on the NHH and gas sheets
      mix: true,
      col: { site: 2, start: 3, mpan: 4, day: 5, night: 6, ew: 7, utility: 8,
             curSupplier: 9, curDay: 10, curNight: 11, curEw: 12, curFits: 13, curSc: 14, curTotal: 15 },
      cust: 2, curLabel: 9, curTotValue: 14,
      // 19 Dec 2026, 16:33 (Zak: "the vs current section seems to have dissapeared ... it should show vs current and
      // then vs renewal beneath that"): CES's 3-rate sheet has no Vs row of its own, so Vs Current (and Vs Renewal)
      // rows are drawn in its Total Cost row's style, the figure where the total is
      vsSynth: true,
      sup: { day: 0, night: 1, ew: 2, sc: 3, total: 4, totValue: 3, vsValue: 3 },
      commission: false,
    },
  };
  /** The template's supplier blocks, each as the template column of every output offset. */
  function blocksOf(L) {
    if (L.tplBlocks) return L.tplBlocks;
    var out = [];
    for (var j = 0; j < L.supBlocks; j++) {
      var b = [];
      for (var off = 0; off < L.supWidth; off++) b.push(L.supStart + j * L.supWidth + off);
      out.push(b);
    }
    return out;
  }

  function colName(n) { var s = ''; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  function colNum(s) { var n = 0; for (var i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64); return n; }
  var xesc = function (v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c];
    }).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  };
  /** A number as Excel stores it: no float noise (21.363000000000003), no exponent for small rates. */
  function num(v) {
    var x = Number(v);
    if (!isFinite(x)) return null;
    var s = String(Number(x.toFixed(6)));
    return /e/i.test(s) ? x.toFixed(6) : s;
  }
  /** Excel's serial for a yyyy-mm-dd date (1900 system, the 1899-12-30 epoch). */
  function serial(iso) {
    var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000);
  }

  // ── the sheet, read into rows and cells ────────────────────────────────────────────────────
  function splitSheet(xml) {
    var a = xml.indexOf('<sheetData>'), b = xml.indexOf('</sheetData>');
    if (a < 0 || b < 0) throw new Error('the multisite template has no sheetData');
    return { head: xml.slice(0, a + 11), body: xml.slice(a + 11, b), tail: xml.slice(b) };
  }
  /** Every row, by number: { attrs, cells: { colNumber: { s, t, other, inner } } }. Scanned, not regex-matched. */
  function readRows(body) {
    var out = {}, i = 0;
    while (i < body.length) {
      var s = body.indexOf('<row ', i); if (s < 0) break;
      var te = body.indexOf('>', s);
      var selfClose = body[te - 1] === '/';
      var end = selfClose ? te + 1 : body.indexOf('</row>', te) + 6;
      var tag = body.slice(s, te + 1);
      var r = Number((tag.match(/\br="(\d+)"/) || [])[1]);
      var attrs = tag.replace(/^<row\b/, '').replace(/\/?>$/, '').replace(/\s*\br="\d+"/, '').replace(/\s*\bspans="[^"]*"/, '');
      var cells = {};
      if (!selfClose) {
        var inner = body.slice(te + 1, end - 6), j = 0;
        while (j < inner.length) {
          var cs = inner.indexOf('<c ', j); if (cs < 0) break;
          var ce = inner.indexOf('>', cs);
          var ctag = inner.slice(cs, ce + 1);
          var cself = inner[ce - 1] === '/';
          var cend = cself ? ce + 1 : inner.indexOf('</c>', ce) + 4;
          var ref = (ctag.match(/\br="([A-Z]+)\d+"/) || [])[1];
          if (ref) {
            var other = ctag.replace(/^<c\b/, '').replace(/\/?>$/, '')
              .replace(/\s*\br="[^"]*"/, '').replace(/\s*\bs="[^"]*"/, '').replace(/\s*\bt="[^"]*"/, '');
            cells[colNum(ref)] = { s: (ctag.match(/\bs="(\d+)"/) || [])[1] || null,
                                   t: (ctag.match(/\bt="(\w+)"/) || [])[1] || null,
                                   other: other.trim(), inner: cself ? '' : inner.slice(ce + 1, cend - 4) };
          }
          j = cend;
        }
      }
      if (r) out[r] = { attrs: attrs, cells: cells };
      i = end;
    }
    return out;
  }
  function cellOut(col, row, c) {
    var s = c.s == null ? '' : ' s="' + c.s + '"';
    var o = c.other ? ' ' + c.other : '';
    if (c.kind === 'str') return '<c r="' + colName(col) + row + '"' + s + o + ' t="inlineStr"><is><t xml:space="preserve">' + xesc(c.value) + '</t></is></c>';
    if (c.kind === 'f') return '<c r="' + colName(col) + row + '"' + s + o + '><f>' + xesc(c.value) + '</f></c>';
    if (c.kind === 'n') return '<c r="' + colName(col) + row + '"' + s + o + '><v>' + c.value + '</v></c>';
    if (c.kind === 'label') return '<c r="' + colName(col) + row + '"' + s + o + (c.t ? ' t="' + c.t + '"' : '') + '>' + c.inner + '</c>';
    return '<c r="' + colName(col) + row + '"' + s + o + '/>';
  }
  /** A template cell as it goes into the output: a label (shared string) keeps its words, anything else only its style. */
  function carry(tc) {
    if (!tc) return null;
    if (tc.t === 's' && tc.inner) return { s: tc.s, other: tc.other, kind: 'label', t: 's', inner: tc.inner };
    return { s: tc.s, other: tc.other, kind: 'blank' };
  }

  /**
   * The template's cell styles, opened only when a style has to be derived (styles.xml is otherwise copied untouched).
   * stripTop(s): the same style without its top border, appended to cellXfs (and its border to borders) when the
   * template has no such style already. The 3-rate sheet has a first and a last site row and nothing between; a
   * middle row is the first row without the line across its top.
   */
  function readStyles(xml) {
    if (!xml) return null;
    var cx = xml.match(/(<cellXfs\b[^>]*>)([\s\S]*?)(<\/cellXfs>)/), bx = xml.match(/(<borders\b[^>]*>)([\s\S]*?)(<\/borders>)/);
    if (!cx || !bx) return null;
    var items = function (inner, tag) {
      return inner.match(new RegExp('<' + tag + '\\b[^>]*\\/>|<' + tag + '\\b[^>]*>[\\s\\S]*?<\\/' + tag + '>', 'g')) || [];
    };
    var xfs = items(cx[2], 'xf'), borders = items(bx[2], 'border'), nX = xfs.length, nB = borders.length;
    var fx = xml.match(/(<fonts\b[^>]*>)([\s\S]*?)(<\/fonts>)/);
    var fonts = fx ? items(fx[2], 'font') : [], nF = fonts.length;
    var flx = xml.match(/(<fills\b[^>]*>)([\s\S]*?)(<\/fills>)/);
    var fills = flx ? items(flx[2], 'fill') : [], nL = fills.length;
    return {
      /** A plain style filled with one solid colour (19 Dec 2026: the banner row's navy), appended once. */
      solid: function (argb) {
        if (!flx) return 0;
        var f = '<fill><patternFill patternType="solid"><fgColor rgb="' + argb + '"/><bgColor indexed="64"/></patternFill></fill>';
        var fid = fills.indexOf(f);
        if (fid < 0) { fills.push(f); fid = fills.length - 1; }
        var nx = '<xf numFmtId="0" fontId="0" fillId="' + fid + '" borderId="0" xfId="0" applyFill="1"/>';
        var nid = xfs.indexOf(nx);
        if (nid < 0) { xfs.push(nx); nid = xfs.length - 1; }
        return nid;
      },
      /**
       * The same style in bold (17 Dec 2026: the supplier picked on the "Cheapest supplier mix" tab is bold, as on
       * Zak's own tab). An existing bold twin of the font is used when the template has one; otherwise it is appended.
       */
      bold: function (s) {
        var x = xfs[s];
        if (!x || !fx) return s;
        var fid = Number((x.match(/\bfontId="(\d+)"/) || [])[1] || 0), f = fonts[fid];
        if (!f || /<b\/>|<b val="(?:1|true)"\/>/.test(f)) return s;
        var bf = /^<font\b[^>]*\/>$/.test(f) ? f.replace(/\/>$/, '><b/></font>') : f.replace(/^(<font\b[^>]*>)/, '$1<b/>');
        var nfid = fonts.indexOf(bf);
        if (nfid < 0) { fonts.push(bf); nfid = fonts.length - 1; }
        var nx = /\bfontId="/.test(x) ? x.replace(/\bfontId="\d+"/, 'fontId="' + nfid + '"') : x.replace(/^<xf\b/, '<xf fontId="' + nfid + '"');
        nx = /\bapplyFont="/.test(nx) ? nx.replace(/\bapplyFont="[^"]*"/, 'applyFont="1"') : nx.replace(/^<xf\b/, '<xf applyFont="1"');
        var nid = xfs.indexOf(nx);
        if (nid < 0) { xfs.push(nx); nid = xfs.length - 1; }
        return nid;
      },
      stripTop: function (s) {
        var x = xfs[s];
        if (!x) return s;
        var bid = Number((x.match(/\bborderId="(\d+)"/) || [])[1] || 0), b = borders[bid];
        if (!b) return s;
        var nb = b.replace(/<top\b[^>]*\/>|<top\b[^>]*>[\s\S]*?<\/top>/, '<top/>');
        if (nb === b) return s;
        var nbid = borders.indexOf(nb);
        if (nbid < 0) { borders.push(nb); nbid = borders.length - 1; }
        var nx = /\bborderId="/.test(x) ? x.replace(/\bborderId="\d+"/, 'borderId="' + nbid + '"') : x.replace(/^<xf\b/, '<xf borderId="' + nbid + '"');
        var nid = xfs.indexOf(nx);
        if (nid < 0) { xfs.push(nx); nid = xfs.length - 1; }
        return nid;
      },
      fmtOf: function (s) { var x = xfs[s]; return x ? Number((x.match(/\bnumFmtId="(\d+)"/) || [])[1] || 0) : null; },
      /** The same style with another number format (appended when the template has no such style). */
      withFmt: function (s, id) {
        var x = xfs[s];
        if (!x || Number((x.match(/\bnumFmtId="(\d+)"/) || [])[1] || 0) === id) return s;
        var nx = /\bnumFmtId="/.test(x) ? x.replace(/\bnumFmtId="\d+"/, 'numFmtId="' + id + '"') : x.replace(/^<xf\b/, '<xf numFmtId="' + id + '"');
        if (!/\bapplyNumberFormat="1"/.test(nx)) nx = nx.replace(/\s*\bapplyNumberFormat="[^"]*"/, '').replace(/^<xf\b/, '<xf applyNumberFormat="1"');
        var nid = xfs.indexOf(nx);
        if (nid < 0) { xfs.push(nx); nid = xfs.length - 1; }
        return nid;
      },
      changed: function () { return xfs.length !== nX || borders.length !== nB || fonts.length !== nF || fills.length !== nL; },
      xml: function () {
        var out = xml
          .replace(cx[0], function () { return cx[1].replace(/\bcount="\d+"/, 'count="' + xfs.length + '"') + xfs.join('') + cx[3]; })
          .replace(bx[0], function () { return bx[1].replace(/\bcount="\d+"/, 'count="' + borders.length + '"') + borders.join('') + bx[3]; });
        if (fx && fonts.length !== nF) {
          out = out.replace(fx[0], function () { return fx[1].replace(/\bcount="\d+"/, 'count="' + fonts.length + '"') + fonts.join('') + fx[3]; });
        }
        if (flx && fills.length !== nL) {
          out = out.replace(flx[0], function () { return flx[1].replace(/\bcount="\d+"/, 'count="' + fills.length + '"') + fills.join('') + flx[3]; });
        }
        return out;
      },
    };
  }

  /**
   * Fill a CES multisite template.
   *
   * spec = { fuel: 'electricity'|'gas', layout: 'electricity'|'gas'|'three' (defaults to the fuel's),
   *          customer, uplift (p/kWh), totalKwh,
   *          meters: [ { mpan, top, start (yyyy-mm-dd), site, day, night  (NHH)   |  site, mpan, aq, start (gas)  |
   *                      site, start, mpan, day, night, ew (3 rate),
   *                      current: { supplier, day, night, sc } (NHH) | { supplier, unit, sc } (gas) |
   *                               { supplier, day, night, ew, sc } (3 rate) } ],
   *          terms: [ { months, suppliers: [ { name, partial, logo: { name, bytes, w, h } | null,
   *                                             rows: [ { day, night, sc } | { unit, sc } | { day, night, ew, sc } | null,
   *                                                     one per meter ] } ] } ],
   *          renewal: { name: 'E.ON Next (Renewal)', terms: { 12: [ one row per meter, shaped as a supplier's ], ... } }
   *                   (optional; null for a meter the offer has no price for: its block shows "No price" there and is
   *                   compared on the other meters; the block comes first, before the mix) }
   *
   * Resolves { bytes, notes, layout }.
   */
  function fillMultisite(templateBytes, spec) {
    var L = LAYOUTS[spec.layout] || LAYOUTS[spec.fuel === 'gas' ? 'gas' : 'electricity'];
    var zip = unzip(templateBytes);
    var names = ['xl/worksheets/sheet1.xml', 'xl/workbook.xml', 'xl/sharedStrings.xml', '[Content_Types].xml',
                 'xl/_rels/workbook.xml.rels', 'xl/worksheets/_rels/sheet1.xml.rels', 'xl/drawings/drawing1.xml',
                 'xl/drawings/_rels/drawing1.xml.rels', 'xl/styles.xml', 'docProps/app.xml'];
    return Promise.all(names.map(function (n) { return readPart(zip, n); })).then(function (P) {
      var sheet = P[0], book = P[1], strings = P[2], types = P[3], bookRels = P[4], sheetRels = P[5];
      var drawing = P[6], drawingRels = P[7], stylesXml = P[8], appXml = P[9];
      if (!sheet || !book) throw new Error('the multisite template is missing its worksheet');
      var notes = [];
      var S3 = splitSheet(sheet), T = readRows(S3.body);
      var meters = spec.meters || [], terms = spec.terms || [];
      if (!meters.length) throw new Error('there are no meters to put on the sheet');
      if (!terms.length) throw new Error('there are no terms to put on the sheet');
      var N = meters.length, NS = L.siteRows, NB = L.titles.length;
      var blockLen = 4 + NS + (L.vsRow ? 1 : 0);      // title, header, headings, the sites, Total Cost, Vs Current
      L.titles.forEach(function (t) {
        for (var r = t; r < t + blockLen; r++) if (!T[r]) throw new Error('the multisite template does not have the expected rows (row ' + r + ' is missing)');
      });

      // ── the supplier blocks: where each one sits in the template, and how many each term block has ────────
      var TB = blocksOf(L), W = TB[0].length;
      var tplAt = {};
      TB.forEach(function (cols, j) { cols.forEach(function (c, off) { tplAt[c] = { j: j, off: off }; }); });
      var tplEnd = 0;
      TB.forEach(function (cols) { tplEnd = Math.max(tplEnd, cols[cols.length - 1]); });
      var avail = L.titles.map(function (t) {
        var head = T[t + 1].cells, n = 0;
        TB.forEach(function (cols, j) { if (head[cols[0]]) n = j + 1; });
        return n || TB.length;
      });
      // the template block a supplier's cells are drawn from, in a given term block (and, for the widths, overall)
      var srcBlock = function (b, j) { return L.styleBlock != null ? L.styleBlock : Math.min(j, avail[b] - 1); };
      var colBlock = function (j) { return L.styleBlock != null ? L.styleBlock : Math.min(j, TB.length - 1); };

      // ── 19 Dec 2026: the renewal offer ─────────────────────────────────────────────────────────────────────
      // 16:33 (Zak: "ensure we can generate the (vs renewal) pricesheet, even without filling out every small renewal
      // quote"): an offer no longer needs every meter. When the offer has a price for any meter at any term on the
      // sheet, every term gets the renewal block, first after the current contract ("the cheapest supplier mix section
      // should be to the right of the Renewal rates"): a meter without the offer's rates shows "No price" (the block
      // is named "... (4/5 sites)", as a supplier that misses a site is), and every comparison with it is like for
      // like, on the meters both sides priced. A term the offer has no price for at all shows "No price" throughout
      // and has no Vs Renewal row.
      var renName = spec.renewal && spec.renewal.name ? String(spec.renewal.name) : null;
      var renRowsOf = function (months) {
        var tt = renName && spec.renewal.terms ? spec.renewal.terms[months] : null;
        return meters.map(function (m, i) { return tt && tt[i] ? tt[i] : null; });
      };
      var hasRenSheet = !!renName && terms.some(function (t) { return renRowsOf(t.months).some(Boolean); });
      var renCardOf = function (term) {
        var rows = renRowsOf(term.months), have = rows.filter(Boolean).length;
        return { name: renName + (have && have < N ? ' (' + have + '/' + N + ' sites)' : ''), renewal: true, partial: have < N, have: have,
                 logo: null, rows: rows };
      };
      // Each term's blocks of the supplier width ("cards"): the renewal offer first when the sheet has one, then the
      // suppliers. Every card is drawn the way a supplier is. A supplier marked hidden (19 Dec 2026: its own quote is
      // the renewal offer, already drawn as the renewal block) gets no block; the mix below still weighs it.
      var cardsOf = function (term) {
        return (hasRenSheet ? [renCardOf(term)] : [])
          .concat((term.suppliers || []).filter(function (s) { return !s.hidden; }));
      };

      // ── 19 Dec 2026: the cheapest supplier mix, a block the current contract's shape right after it (right after
      // the renewal offer when the sheet has one) ──────────────────────────────────────────────────────────────
      var C0 = L.col, cS = C0.curSupplier, cT = C0.curTotal;
      var WM = L.mix ? cT - cS + 1 : 0;
      var RW = hasRenSheet ? W : 0;                            // the renewal offer's block, before the mix
      var m0 = L.supStart + RW, m1 = m0 + WM - 1;
      var mc = function (c) { return c - cS + m0; };          // a current-contract column, on the mix block

      // ── how many cards the sheet needs: the most any term has ─────────────────────────────────
      var S = 0;
      terms.forEach(function (t) { S = Math.max(S, cardsOf(t).length); });
      // card 0 is the renewal offer when the sheet has one: first, then the mix, then the suppliers
      var supCol = function (j, off) {
        if (RW) return j === 0 ? L.supStart + off : L.supStart + RW + WM + (j - 1) * W + off;
        return L.supStart + WM + j * W + off;
      };
      var lastCol = Math.max(L.supStart - 1 + RW + WM, supCol(S - 1, W - 1));

      // ── the merges, read per block and per role so they can be laid down again at any size ─────
      var mergeRe = /<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"\/>/g, mm;
      var roleOf = function (b, r) {
        var off = r - L.titles[b];
        if (off === 0) return 'title'; if (off === 1) return 'head'; if (off === 2) return 'cols';
        if (off >= 3 && off < 3 + NS) return 'site';
        if (off === 3 + NS) return 'tot';
        if (L.vsRow && off === 4 + NS) return 'vs';
        return null;
      };
      var byBlock = L.titles.map(function () { return []; }), preMerges = [], footMerges = [];
      while ((mm = mergeRe.exec(S3.tail))) {
        var c1 = colNum(mm[1]), r1 = Number(mm[2]), c2 = colNum(mm[3]), r2 = Number(mm[4]);
        if (r1 < L.titles[0]) { preMerges.push([c1, r1, c2, r2]); continue; }
        if (r1 >= L.footer) { footMerges.push([c1, r1, c2, r2]); continue; }
        var b = -1;
        for (var k = 0; k < NB; k++) if (r1 >= L.titles[k] && r1 < L.titles[k] + blockLen) b = k;
        var role = b >= 0 ? roleOf(b, r1) : null;
        if (!role || role === 'site') { notes.push('A merged cell in the template at ' + mm[1] + mm[2] + ' was not carried over.'); continue; }
        if (c1 < L.supStart) { byBlock[b].push({ role: role, dr: r2 - r1, left: [c1, c2] }); continue; }
        var a1 = tplAt[c1], a2 = tplAt[c2];
        if (!a1 || !a2 || a1.j !== a2.j) { notes.push('A merged cell in the template at ' + mm[1] + mm[2] + ' was not carried over.'); continue; }
        byBlock[b].push({ role: role, dr: r2 - r1, j: a1.j, off: a1.off, span: a2.off - a1.off });
      }

      // ── styles a middle site row needs (the 3-rate sheet has none of its own) ───────────────
      var styleBook = null, midCache = {};
      var styleOps = function () {
        if (!styleBook) styleBook = readStyles(stylesXml) || { stripTop: function (x) { return x; }, fmtOf: function () { return null; },
                                                               withFmt: function (x) { return x; }, bold: function (x) { return x; },
                                                               changed: function () { return false; } };
        return styleBook;
      };
      var midStyle = function (s) {
        if (s == null) return s;
        if (midCache[s] == null) midCache[s] = String(styleOps().stripTop(Number(s)));
        return midCache[s];
      };

      // ── the cheapest supplier mix: for every term and meter, the supplier on that term's sheet with the lowest Total
      // Cost for that meter (one that cannot price every meter counts for those it can; on a tie the first on the sheet).
      // The renewal offer is what the quotes are measured against, not one of them, so it is never picked. A supplier
      // hidden because its quote is the renewal block (19 Dec 2026) is weighed like the rest: the mix does not change.
      var isGas = L.key === 'gas';
      var fig = function (v) { var s0 = v == null || v === '' ? null : num(v); return s0 == null ? 0 : Number(s0); };
      // (an Ev/Wkend figure only on the 3-rate sheet: an NHH meter and its rates have none, so the term adds nothing there)
      var annualOf = function (m, q) {
        return isGas ? (fig(q.unit) * fig(m.aq) + fig(q.sc) * 365) / 100
                     : (fig(q.day) * fig(m.day) + fig(q.night) * fig(m.night) + fig(q.ew) * fig(m.ew) + fig(q.sc) * 365) / 100;
      };
      var fullName = function (name) { return String(name == null ? '' : name).replace(/\s*\(\d+\/\d+ sites\)\s*$/, ''); };
      var picks = !L.mix ? [] : terms.map(function (term) {
        return meters.map(function (m, i) {
          var best = null;
          (term.suppliers || []).forEach(function (s, j) {
            var q = (s.rows || [])[i];
            if (!q) return;                                   // "No price" on the sheet
            var a = annualOf(m, q);
            if (best == null || a < best.annual - 1e-9) best = { j: j, annual: a, name: fullName(s.name), q: q };
          });
          return best;
        });
      });
      var MIX_TITLE = 'Cheapest Supplier Mix';

      // ── the rows ───────────────────────────────────────────────────────────────────────────
      var out = [];          // { r, attrs, cells: { col: cellSpec } }
      var R = 0;
      var emit = function (tplRow, fill) {
        R += 1;
        var t = T[tplRow] || { attrs: '', cells: {} };
        var row = { r: R, attrs: t.attrs, cells: {} };
        if (fill) fill(row, t);
        out.push(row);
        return R;
      };
      // left of the supplier area: copied as labels / styles
      var copyLeft = function (row, t) {
        Object.keys(t.cells).forEach(function (c) { c = Number(c); if (c < L.supStart) row.cells[c] = carry(t.cells[c]); });
      };
      // the cards for `count` cards, each from its template block in template term block b (or, for the heading row,
      // the one block every heading is drawn from)
      var copySup = function (row, t, count, b, pick) {
        for (var j = 0; j < count; j++) {
          var src = TB[pick ? pick(b, j) : srcBlock(b, j)];
          for (var off = 0; off < W; off++) {
            var tc = t.cells[src[off]];
            if (tc) row.cells[supCol(j, off)] = carry(tc);
          }
        }
      };
      var headSrc = function (b, j) { return L.headStyleBlock != null ? L.headStyleBlock : srcBlock(b, j); };
      // the mix block, on rows shaped like the current contract's: that row's current-contract cells, moved across
      var copyMix = function (row, t, labels) {
        if (!WM) return;
        for (var c = cS; c <= cT; c++) {
          var tc = t.cells[c];
          if (!tc) continue;
          var x = carry(tc);
          row.cells[mc(c)] = labels || !x ? x : { s: x.s, other: x.other, kind: 'blank' };
        }
      };
      var setCell = function (row, col, kind, value, tplRowCells) {
        var base = row.cells[col] || carry(tplRowCells && tplRowCells[col]) || { s: null, other: '' };
        row.cells[col] = { s: base.s, other: base.other, kind: value == null || value === '' ? 'blank' : kind, value: value };
      };
      // the comparison under a total: "(a-b)" on the NHH and 3-rate sheets, "SUM(a-b)" as CES's gas sheet writes it
      var diffF = function (a, b) { return isGas ? 'SUM(' + a + '-' + b + ')' : '(' + a + '-' + b + ')'; };
      // the words the template itself puts under a supplier ("Total Cost"; "Vs Current" on the NHH sheet, "vs Current"
      // on the gas sheet), so the mix block and the Vs Renewal rows read the same way as the rest of that sheet
      var sst = (strings || '').match(/<si>[\s\S]*?<\/si>/g) || [];
      var labelText = function (tc, fallback) {
        if (!tc || tc.t !== 's') return fallback;
        var si = sst[Number((tc.inner.match(/<v>(\d+)<\/v>/) || [])[1])];
        if (!si) return fallback;
        var txt = (si.match(/<t\b[^>]*>[\s\S]*?<\/t>/g) || []).map(function (x) { return x.replace(/<[^>]+>/g, ''); }).join('');
        txt = txt.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim();
        return txt || fallback;
      };
      var tplLabel = function (row, fallback) { var tr = T[row]; return labelText(tr && tr.cells[TB[0][0]], fallback); };
      var TOT_WORDS = tplLabel(L.titles[0] + 3 + NS, 'Total Cost');
      var VS_WORDS = L.vsRow ? tplLabel(L.titles[0] + 4 + NS, 'Vs Current') : 'Vs Current';
      var VSR_WORDS = /current/i.test(VS_WORDS) ? VS_WORDS.replace(/current/i, function (w) { return w[0] === 'C' ? 'Renewal' : 'renewal'; }) : 'Vs Renewal';
      // the template's first supplier block on a total-shaped row: its label, its middle and its last cell (the mix
      // block's Total Cost, Vs Current and Vs Renewal rows are drawn from these, as on the 17 Dec tab)
      var mixTotalRow = function (row, tr, label, f) {
        var src = TB[0], lab = carry(tr.cells[src[0]]), mid = tr.cells[src[1]] || {}, end = tr.cells[src[W - 1]] || {};
        row.cells[m0] = { s: lab ? lab.s : null, other: lab ? lab.other : '', kind: 'str', value: label };
        for (var c = m0 + 1; c < m1; c++) row.cells[c] = { s: mid.s || null, other: mid.other || '', kind: 'blank' };
        row.cells[m1] = { s: end.s || null, other: end.other || '', kind: 'f', value: f };
      };
      // 19 Dec 2026: the CES banner, in a row of its own above everything, filled with the banner's navy to the last
      // column so the band runs the width of the sheet; the picture is laid on it below, with the logos
      var BANNER = spec.banner && spec.banner.bytes && spec.banner.w > 0 && spec.banner.h > 0 ? spec.banner : null;
      var TOP = 0;
      if (BANNER) {
        var navy = String(styleOps().solid(BANNER_NAVY));
        emit(0, function (row) {
          row.attrs = 'ht="' + BANNER_PT + '" customHeight="1"';
          for (var bc = 1; bc <= lastCol; bc++) row.cells[bc] = { s: navy, other: '', kind: 'blank' };
        });
        TOP = 1;
      }
      // the template's rows before the first block (row 1)
      for (var r0 = 1; r0 < L.titles[0]; r0++) emit(r0, copyLeft);

      var blocks = [];       // per output term: { title, head, cols, s0, s1, tot, vs, vsr }
      var firstTot = null;
      terms.forEach(function (term, k) {
        var b = Math.min(k, NB - 1), t0 = L.titles[b];
        var sups = term.suppliers || [], cards = cardsOf(term), nC = cards.length;
        var hasRen = !!(cards[0] && cards[0].renewal);
        // the offer's prices at this term: none (its block shows "No price" and nothing is compared with it), some, or all
        var renHave = hasRen ? cards[0].have : 0, renPartial = hasRen && renHave < N;
        var B = { sups: sups, cards: cards, renewal: hasRen, renHave: renHave, b: b, k: k };
        B.title = emit(t0, function (row, t) {
          copyLeft(row, t); copySup(row, t, nC, b); copyMix(row, t);
          setCell(row, 2, 'str', term.months + ' Months', t.cells);
        });
        B.head = emit(t0 + 1, function (row, t) {
          copyLeft(row, t); copySup(row, t, nC, b, headSrc); copyMix(row, t);
          setCell(row, L.cust, 'str', spec.customer || '', t.cells);
          cards.forEach(function (s, j) {
            // the template's sample names (gas: Ecotricity, EDF ...; 3 rate: Crown Gas & Power, Pozitive ...) never survive
            for (var off = 0; off < W; off++) {
              var c = supCol(j, off);
              if (row.cells[c] && row.cells[c].kind === 'label') row.cells[c] = { s: row.cells[c].s, other: row.cells[c].other, kind: 'blank' };
            }
            setCell(row, supCol(j, 0), 'str', s.name);
          });
          if (WM) setCell(row, m0, 'str', MIX_TITLE);
        });
        B.cols = emit(t0 + 2, function (row, t) { copyLeft(row, t); copySup(row, t, nC, b); copyMix(row, t, true); });
        B.s0 = R + 1;
        meters.forEach(function (m, i) {
          var shape = N === 1 ? 'last' : (i === 0 ? 'first' : (i === N - 1 ? 'last' : 'mid'));
          var synth = shape === 'mid' && NS < 3;        // no middle row in the template: the first, without its top line
          var at = function (tb) {
            var tt = L.titles[tb];
            return shape === 'first' || synth ? tt + 3 : (shape === 'last' ? tt + 2 + NS : tt + 4);
          };
          var sb = L.siteStyleTerm != null ? L.siteStyleTerm : b;
          var tL = T[at(b)], tS = T[at(sb)], tLF = T[L.titles[b] + 3], tSF = T[L.titles[sb] + 3];
          // the cell's style: a middle row's without its top line, and (3 rate) its column's one number format
          var st = function (s, col, first) {
            if (s == null) return s;
            if (synth) s = midStyle(s);
            var want = L.fmtCols && L.fmtCols[col] != null ? L.fmtCols[col]
                     : (L.sameFmtDown && first && first.s != null ? styleOps().fmtOf(Number(first.s)) : null);
            return want == null ? s : String(styleOps().withFmt(Number(s), want));
          };
          emit(at(b), function (row) {
            // style only: the template's sample formulas and values never survive
            Object.keys(tL.cells).forEach(function (c) {
              c = Number(c);
              if (c < L.supStart) row.cells[c] = { s: st(tL.cells[c].s, c, tLF.cells[c]), other: tL.cells[c].other, kind: 'blank' };
            });
            for (var j = 0; j < nC; j++) {
              var src = TB[srcBlock(sb, j)];
              for (var off = 0; off < W; off++) {
                var tc = tS.cells[src[off]];
                if (tc) row.cells[supCol(j, off)] = { s: st(tc.s, null, tSF.cells[src[off]]), other: tc.other, kind: 'blank' };
              }
            }
            fillSiteRow(L, row, m, cards, i, supCol);
            if (WM) {
              // the mix: the current contract's own cells for this row, the supplier picked in bold, its rates and the
              // current contract's formula moved across
              for (var c2 = cS; c2 <= cT; c2++) if (row.cells[c2]) row.cells[mc(c2)] = { s: row.cells[c2].s, other: row.cells[c2].other, kind: 'blank' };
              var p = picks[k][i], supS = row.cells[cS] ? row.cells[cS].s : null;
              var put = function (col, kind, v) {
                var x = row.cells[col] || { s: null, other: '' };
                row.cells[col] = { s: x.s, other: x.other, kind: v == null || v === '' ? 'blank' : kind, value: v };
              };
              var nOut = function (v) { return v == null || v === '' ? null : num(v); };
              row.cells[m0] = { s: supS == null ? supS : String(styleOps().bold(Number(supS))), other: row.cells[cS] ? row.cells[cS].other : '',
                                kind: 'str', value: p ? p.name : NO_PRICE };
              var r = row.r;
              if (!p) put(mc(cT), 'str', NO_PRICE);
              else if (isGas) {
                put(mc(C0.curUnit), 'n', nOut(p.q.unit));
                put(mc(C0.curSc), 'n', nOut(p.q.sc));
                put(mc(cT), 'f', gasTotal(colName(mc(C0.curUnit)), colName(mc(C0.curSc)), r));
              } else if (L.key === 'three') {
                // 19 Dec 2026: the 3-rate sheet's mix, with its Ev/Wkend rate and the current contract's own row formula
                put(mc(C0.curDay), 'n', nOut(p.q.day));
                put(mc(C0.curNight), 'n', nOut(p.q.night));
                put(mc(C0.curEw), 'n', nOut(p.q.ew));
                put(mc(C0.curSc), 'n', nOut(p.q.sc));
                put(mc(cT), 'f', threeTotal(L, colName(mc(C0.curDay)), colName(mc(C0.curNight)), colName(mc(C0.curEw)),
                                            colName(mc(C0.curSc)), r, colName(mc(C0.curFits))));
              } else {
                put(mc(C0.curDay), 'n', nOut(p.q.day));
                put(mc(C0.curNight), 'n', nOut(p.q.night));
                put(mc(C0.curSc), 'n', nOut(p.q.sc));
                put(mc(cT), 'f', nhhTotal(colName(mc(C0.curDay)), colName(mc(C0.curNight)), colName(mc(C0.curCap)),
                                          colName(mc(C0.curFits)), colName(mc(C0.curSc)), r));
              }
            }
          });
        });
        B.s1 = R;
        var mixHole = WM ? picks[k].some(function (x) { return !x; }) : false;
        var rng = function (col) { var cn = colName(col); return cn + B.s0 + ':' + cn + B.s1; };
        // the Vs rows' template row: the sheet's own (NHH, gas); the 3-rate sheet has none, so they are drawn in the
        // style of its Total Cost row (19 Dec 2026, 16:33: "it should show vs current and then vs renewal beneath that")
        var vsTpl = L.vsRow ? t0 + 4 + NS : t0 + 3 + NS, hasVs = !!(L.vsRow || L.vsSynth);
        var tplTot = T[t0 + 3 + NS], tplVs = T[vsTpl];
        B.tot = emit(t0 + 3 + NS, function (row, t) {
          copyLeft(row, t); copySup(row, t, nC, b);
          var ct = colName(L.col.curTotal);
          setCell(row, L.curTotValue, 'f', 'SUM(' + ct + B.s0 + ':' + ct + B.s1 + ')', t.cells);
          cards.forEach(function (s, j) {
            var tc = colName(supCol(j, L.sup.total));
            // an offer with no price at this term: "No price", not a sum of nothing that reads as £0
            if (s.renewal && !s.have) setCell(row, supCol(j, L.sup.totValue), 'str', NO_PRICE);
            else setCell(row, supCol(j, L.sup.totValue), 'f', 'SUM(' + tc + B.s0 + ':' + tc + B.s1 + ')');
          });
          if (WM) mixTotalRow(row, tplTot, TOT_WORDS, 'SUM(' + rng(m1) + ')');
        });
        if (firstTot == null) firstTot = B.tot;
        var curBase = '$' + colName(L.curTotValue) + '$' + firstTot;
        // A supplier that cannot price every meter is compared on the meters it CAN price: the other side's cost of
        // those meters only, so a missing site never reads as a saving.
        var likeForLike = function (totCol, otherTotCol) {
          return 'SUMIF(' + rng(totCol) + ',"<>' + NO_PRICE + '",' + rng(otherTotCol) + ')';
        };
        // a Vs row's cells: the template's own Vs row (NHH, gas), or (3 rate) the Total Cost row's cards relabelled,
        // nothing under the current contract
        var vsCells = function (row, t, words) {
          if (L.vsRow) { copyLeft(row, t); copySup(row, t, nC, b); return; }
          copySup(row, t, nC, b);
          cards.forEach(function (s, j) { setCell(row, supCol(j, 0), 'str', words); });
        };
        // both sides over the meters both priced: this side's cost of them, less the other side's (an offer that
        // misses a meter is compared on the others only)
        var bothPriced = function (aCol, bCol) {
          return diffF('SUMIF(' + rng(bCol) + ',"<>' + NO_PRICE + '",' + rng(aCol) + ')', 'SUMIF(' + rng(aCol) + ',"<>' + NO_PRICE + '",' + rng(bCol) + ')');
        };
        if (hasVs) B.vs = emit(vsTpl, function (row, t) {
          vsCells(row, t, VS_WORDS);
          cards.forEach(function (s, j) {
            // no offer at this term: nothing to compare it with
            if (s.renewal && !s.have) { setCell(row, supCol(j, L.sup.vsValue), 'str', NO_PRICE); return; }
            var sum = colName(supCol(j, L.sup.totValue)) + B.tot;
            var base = s.partial ? likeForLike(supCol(j, L.sup.total), L.col.curTotal) : curBase;
            setCell(row, supCol(j, L.sup.vsValue), 'f', diffF(sum, base));
          });
          if (WM) mixTotalRow(row, tplVs, VS_WORDS, diffF(colName(m1) + B.tot, mixHole ? likeForLike(m1, cT) : curBase));
        });
        // 19 Dec 2026: Vs Renewal, under Vs Current, for every supplier and the mix (not the offer itself), on a term
        // the offer has a price for
        if (hasVs && hasRen && renHave) B.vsr = emit(vsTpl, function (row, t) {
          vsCells(row, t, VSR_WORDS);
          for (var off = 0; off < W; off++) delete row.cells[supCol(0, off)];
          var renSum = '$' + colName(supCol(0, L.sup.totValue)) + '$' + B.tot, renTot = supCol(0, L.sup.total);
          // a part offer and a line that share no meter: nothing to compare, so "No price" (a sum over no meters reads £0)
          var renRows = cards[0].rows;
          var shares = function (rows) { return (rows || []).some(function (q, i) { return q && renRows[i]; }); };
          cards.forEach(function (s, j) {
            if (j === 0) return;
            setCell(row, supCol(j, 0), 'str', VSR_WORDS);
            var sum = colName(supCol(j, L.sup.totValue)) + B.tot;
            if (renPartial) {
              if (shares(s.rows)) setCell(row, supCol(j, L.sup.vsValue), 'f', bothPriced(supCol(j, L.sup.total), renTot));
              else setCell(row, supCol(j, L.sup.vsValue), 'str', NO_PRICE);
              return;
            }
            var base = s.partial ? likeForLike(supCol(j, L.sup.total), renTot) : renSum;
            setCell(row, supCol(j, L.sup.vsValue), 'f', diffF(sum, base));
          });
          if (WM) {
            mixTotalRow(row, tplVs, VSR_WORDS, renPartial ? bothPriced(m1, renTot)
                                                          : diffF(colName(m1) + B.tot, mixHole ? likeForLike(m1, renTot) : renSum));
            if (renPartial && !shares(picks[k])) row.cells[m1] = { s: row.cells[m1].s, other: row.cells[m1].other, kind: 'str', value: NO_PRICE };
          }
        });
        // the spacer rows after this block: the template's own (after its first or second block); after the last
        // block, whatever the template has between its last block and the footer (the 3-rate sheet: rows 24-25)
        var gb = k < terms.length - 1 ? Math.min(b, NB - 2) : NB - 1;
        var g0 = L.titles[gb] + blockLen, g1 = k < terms.length - 1 ? (gb + 1 < NB ? L.titles[gb + 1] : g0) : L.footer;
        for (var g = g0; g < g1; g++) emit(g, function (row, t) { copyLeft(row, t); copySup(row, t, nC, gb); copyMix(row, t); });
        blocks.push(B);
      });
      // the footer: the note, the commission paragraph and everything below, as the template has them
      var delta = (R + 1) - L.footer;
      Object.keys(T).map(Number).filter(function (r) { return r >= L.footer; }).sort(function (a, b) { return a - b; })
        .forEach(function (r) {
          var t = T[r];
          var row = { r: r + delta, attrs: t.attrs, cells: {} };
          Object.keys(t.cells).forEach(function (c) { row.cells[c] = t.cells[c].inner ? { s: t.cells[c].s, other: t.cells[c].other, kind: 'label', t: t.cells[c].t, inner: t.cells[c].inner } : carry(t.cells[c]); });
          out.push(row);
          if (r + delta > R) R = r + delta;
        });

      // A supplier logo sits above the name in the header row. CES's NHH and gas headers are 60-odd points tall;
      // the 3-rate one was 28 (60.75 since its 19 Dec 2026 restyle), which would put the logo on the name: a row
      // that short is made tall enough for both.
      var LOGO_HEAD_PT = 39;
      blocks.forEach(function (B) {
        if (!B.cards.some(function (s) { return s.logo && s.logo.bytes; })) return;
        var row = out[B.head - 1];
        var ht = Number(((row.attrs || '').match(/\bht="([\d.]+)"/) || [])[1]) || 15;
        if (ht >= LOGO_HEAD_PT) return;
        row.attrs = /\bht="/.test(row.attrs) ? row.attrs.replace(/\bht="[\d.]+"/, 'ht="' + LOGO_HEAD_PT + '"') : (row.attrs + ' ht="' + LOGO_HEAD_PT + '"');
        if (!/\bcustomHeight=/.test(row.attrs)) row.attrs += ' customHeight="1"';
      });

      out.forEach(function (row) { Object.keys(row.cells).forEach(function (c) { if (row.cells[c] && Number(c) > lastCol) lastCol = Number(c); }); });
      var rowXml = function (row, cellMap) {
        var cols = Object.keys(cellMap).map(Number).sort(function (a, b) { return a - b; });
        var cells = cols.map(function (c) { return cellMap[c] ? cellOut(c, row.r, cellMap[c]) : ''; }).join('');
        // A height the template stores is kept as a fixed height. Excel shows it the same either way; LibreOffice
        // re-measured the unfixed ones after placing the logos, and each block's logo slid onto its supplier's name.
        var attrs = (row.attrs || '').trim();
        if (/\bht="/.test(attrs) && !/\bcustomHeight=/.test(attrs)) attrs += ' customHeight="1"';
        return '<row r="' + row.r + '"' + (attrs ? ' ' + attrs : '') + (cells ? '>' + cells + '</row>' : '/>');
      };
      var body = out.map(function (row) { return rowXml(row, row.cells); }).join('');

      // ── merges, laid down again ───────────────────────────────────────────────────────────
      var mref = function (c1, r1, c2, r2) { return '<mergeCell ref="' + colName(c1) + r1 + ':' + colName(c2) + r2 + '"/>'; };
      var mList = [];        // [c1, r1, c2, r2], in the order they are written
      preMerges.forEach(function (m) { mList.push([m[0], m[1] + TOP, m[2], m[3] + TOP]); });
      blocks.forEach(function (B) {
        var rowOf = { title: B.title, head: B.head, cols: B.cols, tot: B.tot, vs: B.vs };
        byBlock[B.b].forEach(function (m) {
          var r = rowOf[m.role];
          if (r == null) return;
          if (m.left) { mList.push([m.left[0], r, m.left[1], r + m.dr]); return; }
          for (var j = 0; j < B.cards.length; j++) {
            if (srcBlock(B.b, j) !== m.j) continue;
            var c = supCol(j, m.off);
            mList.push([c, r, c + m.span, r + m.dr]);
            // Vs Renewal is a Vs Current row: the same merges, on every card but the offer itself
            if (m.role === 'vs' && B.vsr != null && j > 0) mList.push([c, B.vsr, c + m.span, B.vsr + m.dr]);
            // (3 rate) the Vs rows are drawn as the Total Cost row: its merges, on them too
            if (L.vsSynth && m.role === 'tot') {
              if (B.vs != null) mList.push([c, B.vs, c + m.span, B.vs + m.dr]);
              if (B.vsr != null && j > 0) mList.push([c, B.vsr, c + m.span, B.vsr + m.dr]);
            }
          }
        });
        // the mix: its title across the block; each total-shaped row's label across all but the last column
        if (WM) {
          mList.push([m0, B.head, m1, B.head]);
          [B.tot, B.vs, B.vsr].forEach(function (r) { if (r != null) mList.push([m0, r, m1 - 1, r]); });
        }
      });
      footMerges.forEach(function (m) { mList.push([m[0], m[1] + delta, m[2], m[3] + delta]); });
      var mOut = mList.map(function (m) { return mref(m[0], m[1], m[2], m[3]); });

      // ── columns: the template's widths, the extra suppliers' from its last block, NHH's capacity hidden ──────
      var tplCols = {};
      var colsXml = (S3.head.match(/<cols>([\s\S]*?)<\/cols>/) || [])[1] || '';
      colsXml.replace(/<col\b([^>]*?)\/>/g, function (_, a) {
        var mn = Number((a.match(/\bmin="(\d+)"/) || [])[1]), mx = Number((a.match(/\bmax="(\d+)"/) || [])[1]);
        var rest = a.replace(/\s*\bmin="\d+"/, '').replace(/\s*\bmax="\d+"/, '').trim();
        for (var c = mn; c <= Math.min(mx, tplEnd + 1); c++) tplCols[c] = rest;
        return '';
      });
      var outCols = {};
      for (var c = 1; c < L.supStart; c++) if (tplCols[c] != null) outCols[c] = tplCols[c];
      for (var j = 0; j < S; j++) {
        var srcCols = TB[colBlock(j)];
        for (var off = 0; off < W; off++) {
          var tcd = tplCols[srcCols[off]];
          if (tcd != null) outCols[supCol(j, off)] = tcd;
        }
      }
      var defW = Number((S3.head.match(/<sheetFormatPr[^>]*\bdefaultColWidth="([\d.]+)"/) || [])[1]) || 8.7109375;
      var hide = function (c) {
        var a = outCols[c];
        if (a == null) a = 'width="' + defW + '" customWidth="1"';
        if (!/\bhidden="1"/.test(a)) a = a.replace(/\s*\bhidden="[^"]*"/, '') + ' hidden="1"';
        outCols[c] = a.trim();
      };
      L.hideCols.forEach(hide);
      for (var j2 = 0; j2 < S; j2++) L.hideSupOffsets.forEach(function (o) { hide(supCol(j2, o)); });
      // the mix block takes the current contract's widths (NHH: Capacity and FITs hidden); its supplier column is
      // wide enough for the longest full name picked, in bold (on the gas sheet "United Gas & Power" needs 22)
      if (WM) {
        for (var c5 = cS; c5 <= cT; c5++) if (outCols[c5] != null) outCols[mc(c5)] = outCols[c5];
        var longestPick = 0;
        picks.forEach(function (ps) { ps.forEach(function (x) { longestPick = Math.max(longestPick, (x ? x.name : NO_PRICE).length); }); });
        var needW = Math.min(60, Math.ceil(longestPick * 1.1) + 2);
        var supA = outCols[m0], supW = supA ? Number((supA.match(/\bwidth="([\d.]+)"/) || [])[1]) : defW;
        if (needW > (isFinite(supW) ? supW : defW)) {
          var restS = (supA || '').replace(/\s*\bwidth="[^"]*"/, '').replace(/\s*\bbestFit="[^"]*"/, '').replace(/\s*\bcustomWidth="[^"]*"/, '').trim();
          outCols[m0] = ('width="' + needW + '" ' + restS + ' customWidth="1"').replace(/\s+/g, ' ');
        }
      }
      // Columns that grow to their longest text, never narrower than CES made them. The 3-rate sheet's site column is
      // 31 wide and cut a long address ("91-95 Example Road, Exampletown, EX1 1AA") off at the date; its current-supplier column
      // is 11 wide, which CES's "Crown" fits and "Crown Gas & Power" does not (it wrapped over the row below).
      (L.fit || []).forEach(function (fc) {
        var col = fc[0], per = fc[1], key = fc[2], longest = 0;
        meters.forEach(function (m) {
          var v = key === 'supplier' ? (m.current || {}).supplier : m[key];
          longest = Math.max(longest, String(v == null ? '' : v).length);
        });
        var need = Math.min(90, Math.ceil(longest * per) + 2);
        var sa = outCols[col];
        var w0 = sa ? Number((sa.match(/\bwidth="([\d.]+)"/) || [])[1]) : defW;
        if (need > (isFinite(w0) ? w0 : defW)) {
          var restA = (sa || '').replace(/\s*\bwidth="[^"]*"/, '').replace(/\s*\bbestFit="[^"]*"/, '').replace(/\s*\bcustomWidth="[^"]*"/, '').trim();
          outCols[col] = ('width="' + need + '" ' + restA + ' customWidth="1"').replace(/\s+/g, ' ');
        }
      });
      var colsOut = Object.keys(outCols).map(Number).sort(function (a, b) { return a - b; })
        .map(function (c) { return '<col min="' + c + '" max="' + c + '" ' + outCols[c] + '/>'; }).join('');
      // what the template set for every column after its last supplier (the gas and 3-rate sheets' style for the
      // empty columns), after the output's last supplier
      var colEnd = Math.max(L.supStart - 1 + RW + WM, supCol(S - 1, W - 1));
      if (tplCols[tplEnd + 1] != null) colsOut += '<col min="' + (colEnd + 1) + '" max="16384" ' + tplCols[tplEnd + 1] + '/>';

      var head = S3.head.replace(/<cols>[\s\S]*?<\/cols>/, colsOut ? '<cols>' + colsOut + '</cols>' : '')
        .replace(/<dimension ref="[^"]*"\/>/, '<dimension ref="A1:' + colName(lastCol) + R + '"/>')
        // the templates were saved scrolled across (NHH opened at column E) with a cell selected: open at the top
        .replace(/\s*topLeftCell="[^"]*"/, '')
        .replace(/<selection\b[^>]*\/>/, '<selection activeCell="A1" sqref="A1"/>');
      var tail = S3.tail.replace(/<mergeCells\b[^>]*>[\s\S]*?<\/mergeCells>/, mOut.length ? '<mergeCells count="' + mOut.length + '">' + mOut.join('') + '</mergeCells>' : '');

      // ── the logos ─────────────────────────────────────────────────────────────────────────
      var edits = {}, added = [], drop = [];
      var pics = [], media = {}, mediaN = 0;
      if (BANNER) {
        // the HH price sheet's banner at the height that sheet shows it, in the middle of its row
        mediaN += 1; media['ces-banner'] = { n: mediaN, bytes: BANNER.bytes, file: 'ces-banner.png' };
        var bcy = Math.round(BANNER_PIC_PT * 12700);
        pics.push({ col: 0, colOff: 0, row: 0, rowOff: Math.round((BANNER_PT - BANNER_PIC_PT) / 2 * 12700), cy: bcy, cx: Math.round(bcy * BANNER.w / BANNER.h), media: mediaN,
                    name: 'Commercial Energy Solutions', label: 'CES banner' });
      }
      var colPx = function (c) {
        var a = outCols[c];
        if (a && /\bhidden="1"/.test(a)) return 0;
        var w = a ? Number((a.match(/\bwidth="([\d.]+)"/) || [])[1]) : defW;
        if (!isFinite(w)) w = defW;
        return Math.floor(((256 * w + Math.floor(128 / 7)) / 256) * 7);
      };
      blocks.forEach(function (B) {
        B.cards.forEach(function (s, j) {
          var lg = s.logo;
          if (!lg || !lg.bytes || !(lg.w > 0) || !(lg.h > 0)) return;
          if (!media[lg.name]) { mediaN += 1; media[lg.name] = { n: mediaN, bytes: lg.bytes }; }
          var width = 0;
          for (var off = 0; off < W; off++) width += colPx(supCol(j, off));
          var h = 20, w = Math.round(lg.w * h / lg.h);
          var maxW = Math.max(24, Math.min(110, width - 16));
          if (w > maxW) { h = Math.max(8, Math.round(h * maxW / w)); w = maxW; }
          // centred over the block, near the top of the header cell, clear of the centred name below it
          var x = Math.max(0, Math.round((width - w) / 2)), c0 = supCol(j, 0);
          while (c0 < supCol(j, W - 1) && x >= colPx(c0)) { x -= colPx(c0); c0 += 1; }
          pics.push({ col: c0 - 1, colOff: x * 9525, row: B.head - 1, rowOff: 5 * 9525, cx: w * 9525, cy: h * 9525,
                      media: media[lg.name].n, name: s.name });
        });
      });
      var picXml = pics.map(function (p, i) {
        return '<xdr:oneCellAnchor><xdr:from><xdr:col>' + p.col + '</xdr:col><xdr:colOff>' + p.colOff + '</xdr:colOff>'
          + '<xdr:row>' + p.row + '</xdr:row><xdr:rowOff>' + p.rowOff + '</xdr:rowOff></xdr:from>'
          + '<xdr:ext cx="' + p.cx + '" cy="' + p.cy + '"/>'
          + '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="' + (5001 + i) + '" name="' + xesc(p.label || 'Supplier logo ' + (i + 1)) + '" descr="' + xesc(p.name) + '"/>'
          + '<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>'
          + '<xdr:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rIdMsLogo' + p.media + '"/>'
          + '<a:stretch><a:fillRect/></a:stretch></xdr:blipFill>'
          + '<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + p.cx + '" cy="' + p.cy + '"/></a:xfrm>'
          + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>';
      }).join('');
      var mediaRels = Object.keys(media).map(function (k) {
        var m = media[k];
        return '<Relationship Id="rIdMsLogo' + m.n + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/' + (m.file || 'ms-logo' + m.n + '.png') + '"/>';
      }).join('');
      Object.keys(media).forEach(function (k) { added.push({ name: 'xl/media/' + (media[k].file || 'ms-logo' + media[k].n + '.png'), data: media[k].bytes }); });

      if (drawing) {
        // The NHH template's drawing holds 41 invisible "AutoShape" leftovers (old web-image placeholders) under the
        // commission paragraph. They move down with it, so they never sit over a cell someone has to click.
        var shifted = drawing.replace(/<xdr:(from|to)>([\s\S]*?)<\/xdr:\1>/g, function (whole, tag, inner) {
          return '<xdr:' + tag + '>' + inner.replace(/<xdr:row>(\d+)<\/xdr:row>/, function (w, n) {
            var r1 = Number(n) + 1;
            return '<xdr:row>' + (r1 >= L.footer ? r1 + delta - 1 : r1 - 1 + TOP) + '</xdr:row>';
          }) + '</xdr:' + tag + '>';
        });
        if (pics.length) shifted = shifted.replace('</xdr:wsDr>', picXml + '</xdr:wsDr>');
        edits['xl/drawings/drawing1.xml'] = shifted;
        if (pics.length) {
          if (drawingRels) edits['xl/drawings/_rels/drawing1.xml.rels'] = drawingRels.replace('</Relationships>', mediaRels + '</Relationships>');
          else added.push({ name: 'xl/drawings/_rels/drawing1.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + mediaRels + '</Relationships>' });
        }
      } else if (pics.length) {
        // The gas and 3-rate templates have no drawing: one is added, with its relationship and content type.
        added.push({ name: 'xl/drawings/drawing1.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
          + '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
          + picXml + '</xdr:wsDr>' });
        added.push({ name: 'xl/drawings/_rels/drawing1.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
          + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + mediaRels + '</Relationships>' });
        var relXml = '<Relationship Id="rIdMsDrawing" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>';
        if (sheetRels) edits['xl/worksheets/_rels/sheet1.xml.rels'] = sheetRels.replace('</Relationships>', relXml + '</Relationships>');
        else added.push({ name: 'xl/worksheets/_rels/sheet1.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
          + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + relXml + '</Relationships>' });
        // <drawing> goes after pageSetup / headerFooter and before legacyDrawing, tableParts and extLst (schema order)
        var at = -1;
        ['<legacyDrawing', '<legacyDrawingHF', '<drawingHF', '<picture', '<oleObjects', '<controls', '<webPublishItems', '<tableParts', '<extLst', '</worksheet>']
          .some(function (tag) { var i = tail.indexOf(tag); if (i >= 0) { at = i; return true; } return false; });
        tail = tail.slice(0, at) + '<drawing r:id="rIdMsDrawing"/>' + tail.slice(at);
        if (types && types.indexOf('/xl/drawings/drawing1.xml') < 0) {
          types = types.replace('</Types>', '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>');
        }
      }
      if (pics.length && types && !/<Default Extension="png"/i.test(types)) {
        types = types.replace(/(<Types\b[^>]*>)/, '$1<Default Extension="png" ContentType="image/png"/>');
      }

      edits['xl/worksheets/sheet1.xml'] = head + body + tail;

      // What the mix picked, for the page and the tests (19 Dec 2026: on the first sheet, no second tab).
      var mix = !WM ? null : { cols: [colName(m0), colName(m1)],
        terms: blocks.map(function (B, k) {
          return { months: terms[k].months, rows: [B.s0, B.s1], tot: B.tot, vs: B.vs, vsr: B.vsr == null ? null : B.vsr,
                   picks: picks[k].map(function (x) { return x ? { supplier: x.name, annual: Math.round(x.annual * 100) / 100 } : null; }) };
        }) };

      if (styleBook && styleBook.changed()) edits['xl/styles.xml'] = styleBook.xml();

      // Every formula is written without a cached value: Excel and LibreOffice must calculate on opening.
      var calc = book.match(/<calcPr\b[^>]*\/>/);
      if (calc) {
        var c2c = calc[0].indexOf('fullCalcOnLoad') >= 0 ? calc[0].replace(/fullCalcOnLoad="[^"]*"/, 'fullCalcOnLoad="1"')
                                                         : calc[0].replace(/\/>$/, ' fullCalcOnLoad="1"/>');
        book = book.replace(calc[0], c2c);
      } else book = book.replace('</workbook>', '<calcPr fullCalcOnLoad="1"/></workbook>');
      // CES's 3-rate workbook was saved with its window minimised: Excel opened it as an empty grey frame.
      book = book.replace(/(<workbookView\b[^>]*?)\s+minimized="(?:1|true)"/, '$1');
      edits['xl/workbook.xml'] = book;

      // The commission sentence, as CES fill it by hand ("0.8p/kwh or estimated annual value of £813.70").
      if (strings && L.commission) {
        var filled = fillCommission(strings, spec.uplift, spec.totalKwh);
        if (!filled.done) notes.push('The commission sentence was not found in the template, so it is as CES left it.');
        edits['xl/sharedStrings.xml'] = filled.xml;
      }
      if (zip.byName['xl/calcChain.xml']) {
        drop.push('xl/calcChain.xml');
        if (types) types = types.replace(/<Override PartName="\/xl\/calcChain\.xml"[^>]*\/>/, '');
        if (bookRels) edits['xl/_rels/workbook.xml.rels'] = bookRels.replace(/<Relationship[^>]*calcChain\.xml"[^>]*\/>/, '');
      }
      // Excel for the web leaves deleted content in a "[trash]" folder of the zip (the 3-rate template carries one):
      // nothing refers to it, so it does not go out with a customer's quote.
      zip.entries.forEach(function (e) { if (/^\[trash\]\//.test(e.name)) drop.push(e.name); });
      if (types) edits['[Content_Types].xml'] = types;
      return { bytes: rezip(zip, edits, drop, added), notes: notes,
               layout: { key: L.key, rows: R, lastCol: colName(lastCol), blocks: blocks, mix: mix } };
    });
  }

  /** One site row: the meter's facts, the current contract, and each supplier's rates (or "No price"). */
  function fillSiteRow(L, row, m, sups, i, supCol) {
    var r = row.r, C = L.col;
    var put = function (col, kind, v) {
      var base = row.cells[col] || { s: null, other: '' };
      row.cells[col] = { s: base.s, other: base.other, kind: v == null || v === '' ? 'blank' : kind, value: v };
    };
    var n = function (v) { return v == null || v === '' ? null : num(v); };
    var cur = m.current || {};
    if (L.key === 'gas') {
      put(C.site, 'str', m.site || '');
      // The MPR column is General (the MPAN column on the NHH sheet is Text): a plain number, as CES type it, so Excel
      // shows no "number stored as text" flag. Anything with a leading zero or a letter stays text.
      var mprn = String(m.mpan || '');
      put(C.mprn, /^[1-9]\d{0,14}$/.test(mprn) ? 'n' : 'str', mprn);
      put(C.aq, 'n', n(m.aq));
      put(C.start, 'n', serial(m.start));
      put(C.curSupplier, 'str', cur.supplier || '');
      if (cur.known !== false) {
        put(C.curUnit, 'n', n(cur.unit));
        put(C.curSc, 'n', n(cur.sc));
        put(C.curTotal, 'f', gasTotal(colName(C.curUnit), colName(C.curSc), r));
      }
      sups.forEach(function (s, j) {
        var q = (s.rows || [])[i];
        var tc = supCol(j, L.sup.total);
        if (!q) { put(tc, 'str', NO_PRICE); return; }
        put(supCol(j, L.sup.unit), 'n', n(q.unit));
        put(supCol(j, L.sup.sc), 'n', n(q.sc));
        put(tc, 'f', gasTotal(colName(supCol(j, L.sup.unit)), colName(supCol(j, L.sup.sc)), r));
      });
      return;
    }
    if (L.key === 'three') {
      put(C.site, 'str', m.site || '');
      put(C.start, 'n', serial(m.start));
      // The MPAN column is formatted "0" on this sheet: CES typed the MPAN as a number.
      var mp = String(m.mpan || '');
      put(C.mpan, /^[1-9]\d{0,14}$/.test(mp) ? 'n' : 'str', mp);
      // A register the meter does not have is left empty, as on CES's own sheet (the single-rate row has a Day EAC only).
      var eac = function (v) { return v == null || v === '' || !(Number(v) > 0) ? null : num(v); };
      put(C.day, 'n', eac(m.day));
      put(C.night, 'n', eac(m.night));
      put(C.ew, 'n', eac(m.ew));
      put(C.utility, 'str', 'Elec');
      put(C.curSupplier, 'str', cur.supplier || '');
      if (cur.known !== false) {
        put(C.curDay, 'n', n(cur.day));
        put(C.curNight, 'n', n(cur.night));
        put(C.curEw, 'n', n(cur.ew));
        put(C.curSc, 'n', n(cur.sc));
        put(C.curTotal, 'f', threeTotal(L, colName(C.curDay), colName(C.curNight), colName(C.curEw), colName(C.curSc), r, colName(C.curFits)));
      }
      sups.forEach(function (s, j) {
        var q = (s.rows || [])[i];
        var tc = supCol(j, L.sup.total);
        if (!q) { put(tc, 'str', NO_PRICE); return; }
        put(supCol(j, L.sup.day), 'n', n(q.day));
        put(supCol(j, L.sup.night), 'n', n(q.night));
        put(supCol(j, L.sup.ew), 'n', n(q.ew));
        put(supCol(j, L.sup.sc), 'n', n(q.sc));
        put(tc, 'f', threeTotal(L, colName(supCol(j, L.sup.day)), colName(supCol(j, L.sup.night)), colName(supCol(j, L.sup.ew)),
                                colName(supCol(j, L.sup.sc)), r, null));
      });
      return;
    }
    put(C.mpan, 'str', m.mpan || '');
    put(C.top, 'str', m.top || '');
    put(C.start, 'n', serial(m.start));
    put(C.site, 'str', m.site || '');
    put(C.day, 'n', n(m.day == null ? 0 : m.day));
    put(C.night, 'n', n(m.night == null ? 0 : m.night));
    put(C.curSupplier, 'str', cur.supplier || '');
    // a current contract that could not be costed is left off (known: false), not half shown
    if (cur.known !== false) {
      put(C.curDay, 'n', n(cur.day));
      put(C.curNight, 'n', n(cur.night));
      put(C.curSc, 'n', n(cur.sc));
      put(C.curTotal, 'f', nhhTotal(colName(C.curDay), colName(C.curNight), colName(C.curCap), colName(C.curFits), colName(C.curSc), r));
    }
    sups.forEach(function (s, j) {
      var q = (s.rows || [])[i];
      var tc = supCol(j, L.sup.total);
      if (!q) { put(tc, 'str', NO_PRICE); return; }
      put(supCol(j, L.sup.day), 'n', n(q.day));
      put(supCol(j, L.sup.night), 'n', n(q.night));
      put(supCol(j, L.sup.sc), 'n', n(q.sc));
      put(tc, 'f', nhhTotal(colName(supCol(j, L.sup.day)), colName(supCol(j, L.sup.night)), colName(supCol(j, L.sup.cap)),
                            colName(supCol(j, L.sup.fits)), colName(supCol(j, L.sup.sc)), r));
    });
  }
  // CES's own row formulas, exactly as the templates carry them.
  function nhhTotal(D, Nt, Cp, F, S, r) {
    return '(' + D + r + '*$F' + r + ')/100+(' + Nt + r + '*$G' + r + ')/100+(' + Cp + r + '*$H' + r + '*12)/100+('
      + S + r + '*365)/100+(' + F + r + '*$F' + r + '+' + F + r + '*$G' + r + ')/100';
  }
  function gasTotal(U, S, r) { return '(' + U + r + '*$D' + r + ')/100+(' + S + r + '*365)/100'; }
  /** 3 rate: "(J5*$E5)/100+(K5*$F5)/100+(L5*$G5)/100+(N5*365)/100+(M5*(E5+F5+G5))/100"; a supplier's has no FITs. */
  function threeTotal(L, D, Nt, Ew, S, r, F) {
    var e = colName(L.col.day), f = colName(L.col.night), g = colName(L.col.ew);
    var x = '(' + D + r + '*$' + e + r + ')/100+(' + Nt + r + '*$' + f + r + ')/100+(' + Ew + r + '*$' + g + r + ')/100+(' + S + r + '*365)/100';
    return F ? x + '+(' + F + r + '*(' + e + r + '+' + f + r + '+' + g + r + '))/100' : x;
  }

  /** The commission placeholders in CES's disclaimer (NHH: "include p/kwh or estimated annual value of £ commission"). */
  function fillCommission(xml, uplift, totalKwh) {
    var u = Number(uplift) || 0;
    var pen = String(Number(u.toFixed(4)));
    var ann = '£' + (u * (Number(totalKwh) || 0) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    var done = 0;
    var out = xml
      .replace(/include [\d.]*p\/kwh or estimated annual value of £[\d,.]* commission/g, function () { done++; return 'include ' + pen + 'p/kwh or estimated annual value of ' + ann + ' commission'; })
      .replace(/include [\d.]*p\/kwh commission or estimated annual value of £[\d,.]* for/g, function () { done++; return 'include ' + pen + 'p/kwh commission or estimated annual value of ' + ann + ' for'; });
    return { xml: out, done: done };
  }

  /** A PNG's own width and height, from its IHDR (no image decoding, so it runs in the tests too). */
  function pngSize(bytes) {
    if (!bytes || bytes.length < 24) return null;
    var sig = [137, 80, 78, 71, 13, 10, 26, 10];
    for (var i = 0; i < 8; i++) if (bytes[i] !== sig[i]) return null;
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { w: dv.getUint32(16), h: dv.getUint32(20) };
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════
  // Pricing, the desk's way. normRegs / energyCost / supplierKeyOf come from pricing.html (passed in), so a meter costs
  // here exactly what it costs on Price a meter.
  // ═════════════════════════════════════════════════════════════════════════════════════════
  var REGS = { single: ['total'], day_night: ['day', 'night'], eve_weekend: ['day', 'ew'], day_night_ew: ['day', 'night', 'ew'], off_peak: ['night'] };
  // CES's names for the meter types (the desk's Registers list), in the order the desk lists them.
  var TYPE_WORDS = { single: 'Standard', day_night: 'Economy 7', eve_weekend: 'Evening / weekend',
                     day_night_ew: 'Evening / weekend / night', off_peak: 'Off peak' };
  // 15 Dec 2026 (CES): "for any eve/weekend meter please use the attached multisite formatting". An electricity list
  // with one of these on it goes on CES's Elec Multisite 3 rates sheet, every meter of it.
  var EW_TYPES = { eve_weekend: 1, day_night_ew: 1 };
  // The split a meter of these types is given when none is held on it: the one every such meter in the portfolio
  // holds (34 evening/weekend meters at 80/20, 46 three-register meters at 60/20/20, 15 Dec 2026).
  var DEFAULT_SPLIT = { eve_weekend: { day: 80, ew: 20 }, day_night_ew: { day: 60, night: 20, ew: 20 } };
  var REG_WORDS = { day: 'day', night: 'night', ew: 'evening & weekend' };

  /** The kWh object energyCost reads, from a basket entry. */
  function kwhOf(e) {
    var regs = e.fuel === 'gas' ? ['total'] : (REGS[e.rs] || ['total']);
    var k = { regs: regs, day: 0, night: 0, ew: 0, total: 0 };
    var v = function (x) { var n = Number(String(x == null ? '' : x).replace(/[^0-9.]/g, '')); return isFinite(n) ? n : 0; };
    if (regs.length === 1 && regs[0] === 'total') k.total = v(e.kwh.total);
    else {
      if (regs.indexOf('day') >= 0) k.day = v(e.kwh.day);
      if (regs.indexOf('night') >= 0) k.night = v(e.kwh.night);
      if (regs.indexOf('ew') >= 0) k.ew = v(e.kwh.ew);
      k.total = k.day + k.night + k.ew;
    }
    return k;
  }
  /** What the sheet's Day EAC and Night EAC columns hold for this consumption (gas: the AQ is the "day"). */
  function sheetKwh(k) {
    if (k.regs.length === 1 && k.regs[0] === 'total') return { day: k.total, night: 0 };
    if (k.regs.length === 1 && k.regs[0] === 'night') return { day: 0, night: k.night || k.total };
    return { day: k.day, night: k.night };
  }
  /**
   * The rates for the sheet's Day and Night columns, so that CES's row formula (Day rate x Day EAC + Night rate x
   * Night EAC) comes to exactly what energyCost charged. Same branches, in the same order, as energyCost.
   * null when the sheet cannot carry it (a three-register price).
   */
  function sheetRates(normRegs, rates, k, rs) {
    var x = normRegs(rates, rs), u = x.u, d = x.d, nt = x.nt, ew = x.ew;
    var multi = k.regs.length > 1, sk = sheetKwh(k);
    var both = function (v) { return { day: sk.day ? v : null, night: sk.night ? v : null }; };
    if (u != null) return both(u);
    if (d != null && nt != null) {
      if (!multi) return both(d);
      if (k.regs.indexOf('ew') >= 0) return null;
      return { day: d, night: nt };
    }
    if (d != null && ew != null && nt == null) {
      if (!multi) return both(d);
      if (k.ew) return null;
      return both(d);
    }
    var oneIsWhole = rs == null || rs === 'single' || rs === 'any';
    var single = d != null ? d : (nt != null ? nt : null);
    if (single != null && oneIsWhole) return both(single);
    if (nt != null && d == null && k.regs.length === 1 && k.regs[0] === 'night') return { day: null, night: nt };
    return null;
  }
  /** £ a year of energy the sheet's own formula will show for these column rates. */
  function sheetEnergy(cols, k) {
    var sk = sheetKwh(k);
    return ((cols.day || 0) * sk.day + (cols.night || 0) * sk.night) / 100;
  }
  /** The 3-rate sheet's Day, Night and Ev/Wkend EAC for this consumption. */
  function sheetKwh3(k) {
    if (k.regs.length === 1 && k.regs[0] === 'total') return { day: k.total, night: 0, ew: 0 };
    if (k.regs.length === 1 && k.regs[0] === 'night') return { day: 0, night: k.night || k.total, ew: 0 };
    return { day: k.day, night: k.night, ew: k.ew };
  }
  /**
   * The rates for the 3-rate sheet's Day, Night and Ev/Wkend columns, so that CES's row formula comes to exactly what
   * energyCost charged. Same branches, in the same order, as energyCost. A rate is shown for each register the meter
   * has; a price that is one rate for the whole meter shows it against every register with consumption (CES's own
   * sheet: Crown 21.831 in all three columns).
   */
  function sheetRates3(normRegs, rates, k, rs) {
    var x = normRegs(rates, rs), u = x.u, d = x.d, nt = x.nt, ew = x.ew;
    var multi = k.regs.length > 1, sk = sheetKwh3(k);
    var has = function (r) { return k.regs.indexOf(r) >= 0; };
    var whole = function (v) { return { day: sk.day ? v : null, night: sk.night ? v : null, ew: sk.ew ? v : null }; };
    if (u != null) return whole(u);
    if (d != null && nt != null) {
      if (!multi) return whole(d);
      // the evening/weekend kWh at the evening/weekend rate, or at the day rate when the price has none
      return { day: d, night: has('night') ? nt : null, ew: has('ew') ? (ew != null ? ew : d) : null };
    }
    if (d != null && ew != null && nt == null) {
      if (!multi) return whole(d);
      // no night register on this tariff: night kWh at the day rate
      return { day: d, night: has('night') ? d : null, ew: has('ew') ? ew : null };
    }
    var oneIsWhole = rs == null || rs === 'single' || rs === 'any';
    var single = d != null ? d : (nt != null ? nt : null);
    if (single != null && oneIsWhole) return whole(single);
    if (nt != null && d == null && k.regs.length === 1 && k.regs[0] === 'night') return { day: null, night: nt, ew: null };
    return null;
  }
  function sheetEnergy3(cols, k) {
    var sk = sheetKwh3(k);
    return ((cols.day || 0) * sk.day + (cols.night || 0) * sk.night + (cols.ew || 0) * sk.ew) / 100;
  }

  /**
   * One meter's answer from pricing_match_rates, as Price a meter reads it: the sale-type gate (the supplier the meter is
   * with at the start date quotes a renewal, everyone else an acquisition), the uplift on every register that exists
   * (none on a commission-ladder row, which already carries it), each register at its own rate, then the cheapest row
   * per supplier per term (per supplier's product where its products are separate offers: 'corona~Fixed|12').
   * Returns { best: { 'supplier|term': quote }, k }.
   */
  function priceEntry(e, raw, ctx) {
    var inc = ctx.supplierKeyOf(e.incumbent);
    var k = kwhOf(e), best = {}, misfit = 0;
    (raw || []).forEach(function (r) {
      if (!(r.sale_type === 'any' || r.sale_type === (r.supplier_key === inc ? 'renewal' : 'acquisition'))) return;
      var add = r.uplift_included ? 0 : ctx.uplift;
      var up = function (v) { return v == null ? null : Number(v) + add; };
      var rates = { u: up(r.unit_rate_p_kwh), d: up(r.day_rate_p_kwh), nt: up(r.night_rate_p_kwh), ew: up(r.eve_weekend_p_kwh) };
      var x = ctx.normRegs(rates, r.rate_structure);
      var en = ctx.energyCost(x, k, r.rate_structure);
      if (!en) return;
      var sc = Number(r.standing_charge_p_day) || 0;
      // The sheet must show what the desk charged: the rates for each sheet's columns, kept only when that sheet's
      // own formula adds up to the desk's figure (the NHH sheet has no Ev/Wkend column; the 3-rate sheet has).
      var cols = sheetRates(ctx.normRegs, x, k, r.rate_structure);
      if (cols && Math.abs(sheetEnergy(cols, k) - en.energy) > 0.005) cols = null;
      var cols3 = sheetRates3(ctx.normRegs, x, k, r.rate_structure);
      if (cols3 && Math.abs(sheetEnergy3(cols3, k) - en.energy) > 0.005) cols3 = null;
      if (!cols && !cols3) { misfit++; return; }
      var annual = en.energy + sc * 365 / 100;
      var line = lineKey(r), key = line + '|' + r.term_months;
      if (!best[key] || annual < best[key].annual) {
        best[key] = { supplier_key: r.supplier_key, line: line, term: Number(r.term_months), annual: annual, cols: cols, cols3: cols3, sc: sc,
                      product: r.product_display || r.product_name || '', stale: !!r.stale, basis: en.basis, sale: r.sale_type,
                      regs: { u: x.u, d: x.d, nt: x.nt, ew: x.ew } };
      }
    });
    return { best: best, k: k, misfit: misfit };
  }
  /** The current contract's sheet columns and annual cost, measured the desk's way (contractAnnual: energyCost, rs null). */
  function currentOf(e, ctx) { return contractOf(e, e.current || {}, ctx); }
  /**
   * Any contract's rates ({ u, d, nt, ew, sc }, as typed) on this meter: the current contract, and since 19 Dec 2026 the
   * renewal offer, which goes on the sheet the way the current contract does.
   */
  function contractOf(e, c, ctx) {
    c = c || {};
    var k = kwhOf(e);
    var n = function (v) { if (v == null || String(v).trim() === '') return null; var x = Number(String(v).replace(',', '.')); return isFinite(x) ? x : null; };
    var rates = { u: n(c.u), d: n(c.d), nt: n(c.nt), ew: n(c.ew) };
    var sc = n(c.sc);
    if (rates.u == null && rates.d == null && rates.nt == null && rates.ew == null && sc == null) return { cols: null, cols3: null, sc: null, annual: null, known: false };
    var en = ctx.energyCost(rates, k, null);
    var cols = en ? sheetRates(ctx.normRegs, rates, k, null) : null;
    if (cols && Math.abs(sheetEnergy(cols, k) - en.energy) > 0.005) cols = null;
    var cols3 = en ? sheetRates3(ctx.normRegs, rates, k, null) : null;
    if (cols3 && Math.abs(sheetEnergy3(cols3, k) - en.energy) > 0.005) cols3 = null;
    var annual = en ? en.energy + (sc || 0) * 365 / 100 : null;
    return { cols: cols, cols3: cols3, sc: sc, annual: isFinite(annual) ? annual : null, known: !!en };
  }

  /**
   * Put a fuel's priced meters together, term by term: every supplier the person left ticked, the meters each one
   * prices, and (CES, 15 Dec 2026) only the suppliers that price MORE than `threshold` per cent of the meters. A full
   * supplier sorts above a partial one; within each, cheapest first.
   */
  function assemble(entries, terms, opt) {
    var N = entries.length, out = [];
    terms.forEach(function (t) {
      var keys = {};
      entries.forEach(function (e) {
        Object.keys(e.result.best).forEach(function (bk) { var q = e.result.best[bk]; if (q.term === t) keys[q.line || q.supplier_key] = 1; });
      });
      var sups = Object.keys(keys).map(function (key) {
        var rows = entries.map(function (e) { return e.result.best[key + '|' + t] || null; });
        var covered = rows.filter(Boolean).length;
        var total = 0, curSame = 0, curKnown = true, products = {};
        rows.forEach(function (q, i) {
          if (!q) return;
          total += q.annual;
          products[q.product || '—'] = (products[q.product || '—'] || 0) + 1;
          var c = entries[i].cur;
          if (c && c.annual != null) curSame += c.annual; else curKnown = false;
        });
        var pct = N ? covered / N * 100 : 0;
        var state = opt.off && opt.off[supOf(key)] ? 'off' : (pct > opt.threshold ? 'in' : 'low');
        return { key: key, rows: rows, covered: covered, pct: pct, total: total, vsCurrent: curKnown ? total - curSame : null,
                 partial: covered < N, state: state, products: products,
                 stale: rows.some(function (q) { return q && q.stale; }),
                 missing: entries.filter(function (e, i) { return !rows[i]; }).map(function (e) { return e.mpan; }) };
      });
      var inc = sups.filter(function (s) { return s.state === 'in'; }).sort(function (a, b) {
        if (a.partial !== b.partial) return a.partial ? 1 : -1;
        if (a.partial && a.covered !== b.covered) return b.covered - a.covered;
        return a.total - b.total;
      });
      var left = sups.filter(function (s) { return s.state !== 'in'; }).sort(function (a, b) { return b.covered - a.covered || a.total - b.total; });
      out.push({ months: t, included: inc, left: left });
    });
    return out;
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════
  // The page
  // ═════════════════════════════════════════════════════════════════════════════════════════
  var CSS = [
    '.ms-root .ms-reset{float:right;margin:-3px 0 4px 12px}',
    '.ms-root .ms-h3{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--text-2);margin:0 0 10px}',
    '.ms-root .ms-bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap}',
    '.ms-root .ms-bar input[type=text],.ms-root .ms-bar input[type=search]{flex:1;min-width:240px}',
    '.ms-root .ms-bar .act{white-space:nowrap}',
    '.ms-root .ms-chk,.ms-root .ms-opt{display:inline-flex;align-items:center;gap:7px;text-transform:none;letter-spacing:0;',
    '  font-size:12.5px;font-weight:500;color:var(--text);margin:0;cursor:pointer}',
    '.ms-root input[type=checkbox]{width:16px;height:16px;flex:none;padding:0;margin:0;accent-color:var(--cyan);cursor:pointer}',
    '.ms-root td input:not([type=checkbox]),.ms-root td select{height:30px;padding:4px 7px;font-size:12.5px}',
    '.ms-root td input.ms-n{width:84px;text-align:right;font-family:"JetBrains Mono",monospace}',
    '.ms-root td input.ms-r{width:70px;text-align:right;font-family:"JetBrains Mono",monospace}',
    '.ms-root td input.ms-d{width:138px}',
    '.ms-root td input.ms-s{width:130px}',
    '.ms-root td select{width:196px}',
    '.ms-root .ms-stack{display:flex;flex-direction:column;gap:4px}',
    '.ms-root .ms-stack span{font-size:10.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.05em;width:58px;flex:none}',
    '.ms-root .ms-rates{display:grid;grid-template-columns:repeat(2,70px);gap:4px 5px}',
    '.ms-root .ms-rates div{display:flex;flex-direction:column;gap:1px}',
    '.ms-root .ms-rates span{font-size:9.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.05em;line-height:1.2}',
    '.ms-root .ms-inl{display:flex;gap:5px;align-items:center;flex-wrap:nowrap}',
    '.ms-root .ms-small{font-size:11.5px;color:var(--muted);line-height:1.45}',
    '.ms-root .ms-site{min-width:210px;max-width:300px;line-height:1.4}',
    '.ms-root .ms-site b{font-weight:600}',
    '.ms-root tr.ms-off td{opacity:.5}',
    '.ms-root tr.ms-blocked td{background:var(--fail-bg)}',
    '.ms-root .ms-flags{display:flex;flex-wrap:wrap;gap:4px;max-width:240px}',
    '.ms-root .ms-flags .pill{white-space:normal;text-align:left;line-height:1.35}',
    '.ms-root .ms-blocktext{color:var(--fail);font-size:12.5px;font-weight:600;line-height:1.45;padding-top:3px}',
    '.ms-root .ms-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:14px;margin-bottom:14px}',
    '.ms-root .ms-grid label{margin-bottom:6px}',
    '.ms-root .ms-terms{display:flex;flex-wrap:wrap;gap:6px}',
    '.ms-root .ms-terms .ms-chk{border:1px solid var(--line-2);border-radius:999px;padding:6px 11px;background:var(--panel-2)}',
    '.ms-root .ms-sups{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 4px}',
    '.ms-root .ms-sups .ms-chk{border:1px solid var(--line-2);border-radius:8px;padding:6px 10px;background:#fff}',
    '.ms-root .ms-sups img,.ms-root .ms-res img{height:16px;max-width:70px;object-fit:contain;vertical-align:middle}',
    '.ms-root .ms-fuel{margin-top:6px}',
    '.ms-root .ms-fuel + .ms-fuel{margin-top:22px;padding-top:16px;border-top:1px solid var(--line)}',
    '.ms-root .ms-res table{margin:6px 0 14px}',
    '.ms-root .ms-res td.ms-sup{white-space:nowrap}',
    '.ms-root .ms-res tr.ms-left td{color:var(--muted)}',
    '.ms-root .ms-cust-add{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 4px}',
    '.ms-root details summary{cursor:pointer;font-size:12.5px;color:var(--cyan);margin:10px 0 6px}',
    '.ms-root textarea{min-height:76px;font-family:"JetBrains Mono",monospace;font-size:12px}',
    '.ms-root .ms-sep{height:1px;background:var(--line);margin:14px 0}',
    '.ms-root .ms-dl{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:8px 0 12px}',
    // 19 Dec 2026: the NHH / Gas filter at the top, the dates on the found meters, the renewal offer grid
    '.ms-root .ms-seg{display:inline-flex;border:1px solid var(--line-2);border-radius:10px;overflow:hidden;margin:4px 0 10px;background:var(--panel-2)}',
    '.ms-root .ms-seg button{border:0;border-radius:0;background:transparent;color:var(--text);font-size:13px;font-weight:600;padding:8px 16px;cursor:pointer;margin:0;box-shadow:none}',
    '.ms-root .ms-seg button + button{border-left:1px solid var(--line-2)}',
    '.ms-root .ms-seg button.on{background:var(--cyan);color:#fff}',
    '.ms-root .ms-seg button:focus-visible{outline:2px solid var(--cyan);outline-offset:-3px}',
    '.ms-root .ms-seg .ms-fn{font-weight:500;opacity:.85;margin-left:4px}',
    '.ms-root th button.ms-sort{border:0;background:none;padding:0;margin:0;font:inherit;color:inherit;text-transform:inherit;letter-spacing:inherit;cursor:pointer;box-shadow:none}',
    '.ms-root .ms-date{white-space:nowrap}',
    '.ms-root .ms-ren{border:1px solid var(--cyan-dim);background:var(--cyan-glow);border-radius:10px;padding:12px 14px;margin-top:6px}',
    '.ms-root .ms-ren-head{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px}',
    '.ms-root .ms-ren-head b{font-size:13px}',
    '.ms-root .ms-ren table{margin:8px 0 6px}',
    '.ms-root .ms-ren th.ms-term{text-align:center;border-left:2px solid var(--line-2)}',
    '.ms-root .ms-ren td.ms-t0,.ms-root .ms-ren th.ms-t0{border-left:2px solid var(--line-2)}',
    '.ms-root .ms-ren td input.ms-r{width:66px}',
    '.ms-root .ms-ren td.ms-na{color:var(--muted);text-align:center}',
    '.ms-root .ms-ren input.ms-who{flex:0 0 240px;width:240px;min-width:0;height:32px;padding:5px 9px;font-size:13px}',
    '.ms-root .ms-ren td.ms-meter{white-space:nowrap}',
    '.ms-root .ms-ren td.ms-meter .ms-small{white-space:normal;max-width:230px}',
    '.ms-root .ms-ren .ms-ren-status{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}',
    '.ms-root .ms-ren:focus{outline:none}',
    '.ms-root .ms-ren td input.ms-r.ms-book{background:#e6edf9;border-color:var(--cyan-dim)}',
    '.ms-root .ms-ren .ms-how{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;margin:2px 0 6px}',
    '.ms-root .ms-linkbtn{background:none;border:0;padding:0;margin:0;font:inherit;font-size:12px;color:var(--cyan);text-decoration:underline;cursor:pointer}',
    '.ms-root .ms-linkbtn:hover{text-decoration:none}',
    '.ms-root .ms-linkbtn:focus-visible{outline:2px solid var(--cyan);outline-offset:2px;border-radius:2px}',
    '.ms-root .ms-ren .ms-why{margin-top:6px}',
    '.ms-root .ms-res tr.ms-renrow td{background:var(--cyan-glow)}',
    '.ms-root .ms-res tr.ms-mixrow td{background:var(--ok-bg)}',
    '.ms-root .pill.p-ren{background:var(--cyan);color:#fff}',
    '.ms-root .pill.p-mix{background:var(--ok);color:#fff}',
  ].join('\n');

  function mount(host, deps) {
    var D = deps, esc = D.esc;
    if (!document.getElementById('ms-style')) {
      var st = document.createElement('style'); st.id = 'ms-style'; st.textContent = CSS; document.head.appendChild(st);
    }
    // 17 Dec 2026: what one multisite holds, as the page opens; Reset puts S back to this (blank). live (which books
    // are live), seq, nid and gen run on across Resets: gen counts them, so an answer for the old list is dropped.
    // 19 Dec 2026: the page shows one fuel at a time (fuel, the filter at the top, kept across Resets); each fuel keeps
    // its own price run (runs) and its own renewal offer (rens: an electricity letter is not the gas one); S.run and
    // S.ren are the ones for the fuel on screen.
    var blank = function () {
      return { basket: [], found: [], foundCust: [], foundDates: {}, foundDatesBusy: false, foundSort: 1, searched: false,
               terms: [12, 24, 36], uplift: '0.00', threshold: 60, e7Day: 75,
               customer: '', customerAuto: true, off: {}, runs: { electricity: null, gas: null }, busy: false, rens: { electricity: null, gas: null } };
    };
    var S = Object.assign(blank(), { live: null, seq: 0, nid: 0, gen: 0, fuel: 'electricity' });
    Object.defineProperty(S, 'run', { enumerable: false, configurable: true,
      get: function () { return S.runs[S.fuel] || null; },
      set: function (v) { S.runs[S.fuel] = v; } });
    Object.defineProperty(S, 'ren', { enumerable: false, configurable: true,
      get: function () { return S.rens[S.fuel] || null; },
      set: function (v) { S.rens[S.fuel] = v; } });
    var $ = function (id) { return host.querySelector('#' + id); };
    var ALL_TERMS = [12, 18, 24, 30, 36, 48, 60];
    var londonToday = function () {
      try { return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' }); } catch (_) { return new Date().toISOString().slice(0, 10); }
    };
    var addDays = function (iso, n) { var d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    var money = function (v) { return v == null || !isFinite(v) ? '—' : '£' + Math.round(v).toLocaleString('en-GB'); };
    // the sign goes by the pounds shown: a difference of a fraction of a penny (an offer filled from a quote against that
    // quote) is £0, not +£0
    var signed = function (v) {
      if (v == null || !isFinite(v)) return '—';
      var r = Math.round(v);
      return (r > 0 ? '+' : r < 0 ? '−' : '') + '£' + Math.abs(r).toLocaleString('en-GB');
    };
    // a block's name: the supplier, and its product where it has more than one block ("Corona Energy (Standard)")
    var supName = function (k) { var l = lineOf(k); return D.supplierName(supOf(k)) + (l ? ' (' + l + ')' : ''); };
    var logoImg = function (k) { var f = D.logoFileFor(supOf(k)); return f ? '<img src="/supplier-logos/' + esc(f) + '" alt="" loading="lazy" onerror="this.remove()">' : ''; };
    // a supplier's quote for a meter and term: its only block, or the cheapest of its products' blocks
    var supplierBest = function (best, sup, t) {
      var hit = null;
      Object.keys(best || {}).forEach(function (bk) {
        var q = best[bk];
        if (q.supplier_key === sup && q.term === Number(t) && (!hit || q.annual < hit.annual)) hit = q;
      });
      return hit;
    };
    var canonSupplier = function (name) {
      var k = name ? D.supplierKeyOf(name) : null;
      return k ? supName(k) : String(name || '').trim();
    };
    var chunk = function (arr, n) { var o = []; for (var i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };
    var dmy = function (iso) { return iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : ''; };
    var FUEL_WORD = { electricity: 'NHH', gas: 'gas' }, FUEL_LABEL = { electricity: 'NHH electricity', gas: 'Gas' };
    var otherFuel = function (f) { return f === 'gas' ? 'electricity' : 'gas'; };
    /**
     * 19 Dec 2026 (Zak): "We also need the current contract end date shown (current CED) and the upcoming CSD". A meter's
     * dates, by defaultStartDate's rules (UtilityClick first, then the portfolio's contracts): the CED is the end of the
     * contract supplying it now; the upcoming CSD is the day after the last contract on record, a lined-up one
     * included, which is when the next contract to be quoted starts. start is the date it is priced from (the upcoming
     * CSD, or tomorrow when that has passed or nothing is on record), why says where that came from.
     */
    var meterDates = function (ucRows, contracts, today, ooc) {
      var tomorrow = addDays(today, 1);
      var d = { ced: null, cedSupplier: '', csd: null, lined: null, ended: null, start: tomorrow, why: '', guessed: false, src: null };
      var best = (ucRows || []).filter(function (r) { return r.supplied_until; })
        .sort(function (x, y) { return x.supplied_until < y.supplied_until ? 1 : -1; })[0];
      if (best) {
        var s0 = addDays(best.supplied_until, 1);
        d.src = 'uc';
        d.ced = best.cur_end || null; d.cedSupplier = best.cur_supplier || '';
        if (best.next_supplier && best.next_end === best.supplied_until) d.lined = { supplier: best.next_supplier, start: best.next_start || null };
        d.csd = s0;
        d.start = s0 > today ? s0 : tomorrow;
        d.why = ((d.lined && d.lined.supplier) || best.cur_supplier || 'Current supplier') + ' runs to ' + dmy(best.supplied_until)
          + (s0 <= today ? '; that has passed, so tomorrow' : '');
        return d;
      }
      // 22 Dec 2026 (Zak: out of contract is "priced from tomorrow"): the desk's record says so, so tomorrow is not a guess
      if (ooc && kEnd(ooc)) {
        d.src = 'ooc'; d.ooc = true; d.ended = kEnd(ooc); d.csd = tomorrow; d.start = tomorrow;
        d.why = 'Out of contract since ' + dmy(addDays(kEnd(ooc), 1)) + ' (' + (ooc.supplier || 'its supplier') + '), so from tomorrow';
        return d;
      }
      var ends = (contracts || []).filter(function (x) { return x.contract_end; })
        .sort(function (x, y) { return x.contract_end < y.contract_end ? 1 : -1; });
      if (ends.length) {
        var e0 = ends[0], s2 = addDays(e0.contract_end, 1);
        d.src = 'contracts';
        var running = ends.filter(function (x) { return (!x.contract_start || x.contract_start <= today) && x.contract_end >= today; })[0];
        if (running) { d.ced = running.contract_end; d.cedSupplier = running.supplier || ''; }
        if (e0.contract_end >= today) {
          d.csd = s2;
          if (e0 !== running && e0.contract_start && e0.contract_start > today) d.lined = { supplier: e0.supplier || '', start: e0.contract_start };
        } else d.ended = e0.contract_end;
        d.start = s2 > today ? s2 : tomorrow;
        d.why = (e0.supplier || 'Current supplier') + ' runs to ' + dmy(e0.contract_end) + (s2 <= today ? '; that has passed, so tomorrow' : '');
        return d;
      }
      d.ended = (ucRows || []).map(function (r) { return r.last_end || r.cur_end; }).filter(Boolean).sort().pop() || null;
      d.guessed = true;
      d.why = 'No contract end on record, so tomorrow. Set the real date.';
      return d;
    };
    // 22 Dec 2026: the desk's own contract records (crm_contracts: imported, or added by hand on a company page), for their
    // rates and for "out of contract". Supply contracts only (not MOP or DC / DA), and not removed.
    var CRMK_COLS = 'mpan,uc_customer_id,supplier,product,meter_start,meter_end,contract_start,contract_end,meter_deal_status,status_group,'
      + 'unit_rate_p_kwh,day_rate_p_kwh,night_rate_p_kwh,ew_rate_p_kwh,standing_charge_p_day,source';
    var crmContractRows = function (mpans) {
      var got = {};
      return Promise.all(chunk(mpans, 40).map(function (part) {
        return D.q(D.sb.from('crm_contracts').select(CRMK_COLS).in('mpan', part).is('uc_removed_at', null).in('status_group', ['supply', 'other_broker'])
              .eq('is_service', false).order('meter_end', { ascending: false, nullsFirst: false }).limit(1000), 'CRM contract rates')
          .then(function (rows) { (rows || []).forEach(function (x) { (got[x.mpan] = got[x.mpan] || []).push(x); }); })
          .catch(function () { /* a nicety: without them the meter is read as before */ });
      })).then(function () { return got; });
    };
    var kStart = function (x) { return x.meter_start || x.contract_start || null; };
    var kEnd = function (x) { return x.meter_end || x.contract_end || null; };
    var kRates = function (x) {
      return !!x && (x.unit_rate_p_kwh != null || x.day_rate_p_kwh != null || x.night_rate_p_kwh != null || x.ew_rate_p_kwh != null
                     || x.standing_charge_p_day != null);
    };
    // the rows of this entry's company when it is known and has any, else every row for the meter
    var kMine = function (rows, custId) {
      var mine = custId ? (rows || []).filter(function (x) { return x.uc_customer_id === custId; }) : [];
      return mine.length ? mine : (rows || []);
    };
    // the contract supplying it today with rates (the latest to start)
    var kLive = function (rows, today) {
      return (rows || []).filter(function (x) { var a = kStart(x), b = kEnd(x); return a && a <= today && b && b >= today && kRates(x); })
        .sort(function (x, y) { return kStart(x) < kStart(y) ? 1 : kStart(x) > kStart(y) ? -1 : 0; })[0] || null;
    };
    // out of contract: nothing running or lined up, and the last contract to end is marked Out of Contract
    var kOoc = function (rows, today) {
      rows = rows || [];
      if (rows.some(function (x) { var b = kEnd(x); return b && b >= today; })) return null;
      var last = rows.filter(function (x) { return kEnd(x); }).sort(function (x, y) { return kEnd(x) < kEnd(y) ? 1 : kEnd(x) > kEnd(y) ? -1 : 0; })[0];
      return last && /^out of contract$/i.test(String(last.meter_deal_status || '').trim()) ? last : null;
    };
    // the rows meterDates reads, for a batch of meters: { mpan: { uc: [...], mc: [...] } }
    var datesRows = function (mpans) {
      var got = {};
      mpans.forEach(function (m) { got[m] = { uc: [], mc: [], k: [] }; });
      var kRead = crmContractRows(mpans).then(function (k) { Object.keys(k).forEach(function (m) { if (got[m]) got[m].k = k[m]; }); });
      return Promise.all([kRead].concat(chunk(mpans, 40).map(function (part) {
        return Promise.all([
          D.q(D.sb.from('crm_meters_v').select('mpan,cur_supplier,cur_end,next_supplier,next_start,next_end,last_supplier,last_end,supplied_until,contract_state')
                .in('mpan', part).limit(1000), 'CRM contracts').catch(function () { return []; }),
          D.q(D.sb.from('meter_contracts').select('mpan,supplier,contract_start,contract_end')
                .in('mpan', part).order('contract_end', { ascending: false }).limit(1000), 'contracts').catch(function () { return []; }),
        ]).then(function (r) {
          (r[0] || []).forEach(function (x) { if (got[x.mpan]) got[x.mpan].uc.push(x); });
          (r[1] || []).forEach(function (x) { if (got[x.mpan]) got[x.mpan].mc.push(x); });
        });
      }))).then(function () { return got; });
    };

    host.classList.add('ms-root');
    host.innerHTML = ''
      // 17 Dec 2026 (Zak): Reset, to start the next multisite from a clean page (reset, below)
      + '<div class="card"><button type="button" id="msReset" class="act ghost sm ms-reset" title="Start again: clears the meters, '
      + 'the search, the customer name, the settings and the results, as when the page opens.">Reset</button>'
      + '<h2>NHH &amp; Gas Multisite generator</h2>'
      // 19 Dec 2026 (Zak): "lets add a filter at the top for NHH and for Gas"
      + '<div class="ms-seg" id="msFuel" role="group" aria-label="Which multisite">'
      + '<button type="button" data-fuel="electricity" aria-pressed="true" class="on">NHH electricity<span class="ms-fn" data-fn="electricity"></span></button>'
      + '<button type="button" data-fuel="gas" aria-pressed="false">Gas<span class="ms-fn" data-fn="gas"></span></button></div>'
      + '<div class="sub keep">Tick the meters, check each one\'s start date and consumption, then build CES\'s own multisite sheet '
      + '(HH Multi site v3 for NHH electricity; Elec Multisite 3 rates when any meter on the list is evening / weekend; '
      + 'Gas Multisite v3 for gas) from the live pricebooks, separated by supplier and term. '
      + 'Every meter is priced the way Price a meter prices it. One workbook per fuel. Only the logins switched on for it see this page.</div></div>'
      + '<div class="card"><div class="ms-h3">1. Find meters</div>'
      + '<div class="ms-bar"><input id="msQ" type="search" placeholder="MPAN / MPRN, customer, site or postcode" autocomplete="off">'
      + '<button id="msGo" class="act">Search</button></div>'
      + '<details id="msPasteWrap"><summary>Paste a list of MPANs / MPRNs</summary>'
      + '<textarea id="msPaste" placeholder="One per line, or separated by commas or spaces. A full 21-digit MPAN is read by its last 13 digits."></textarea>'
      + '<div class="ms-bar" style="margin-top:8px"><button id="msPasteGo" class="act ghost sm">Add these</button><span id="msPasteMsg" class="ms-small"></span></div></details>'
      + '<div id="msFound"></div></div>'
      + '<div class="card"><div class="ms-bar" style="justify-content:space-between;margin-bottom:10px">'
      + '<div class="ms-h3" style="margin:0">2. Meters in this multisite <span id="msCount"></span></div>'
      + '<div class="ms-bar"><span class="ms-small">Start date for every meter</span><input id="msAllStart" type="date" style="width:150px">'
      + '<button id="msAllStartGo" class="act ghost sm">Apply</button><button id="msClear" class="act ghost sm">Clear the list</button></div></div>'
      + '<div id="msBasket"></div></div>'
      + '<div class="card"><div class="ms-h3">3. Quote</div>'
      + '<div class="ms-grid">'
      + '<div><label for="msCust">Customer name (on the sheet)</label><input id="msCust" type="text"></div>'
      + '<div><label for="msUplift">Uplift (p/kWh)</label><input id="msUplift" type="text" class="mono" value="0.00"></div>'
      + '<div><label for="msThr">Keep a supplier pricing more than (%)</label><input id="msThr" type="text" class="mono" value="60"></div>'
      + '<div><label for="msE7">Economy 7 day share when none is held (%)</label><input id="msE7" type="text" class="mono" value="75"></div>'
      + '</div>'
      + '<label>Terms</label><div id="msTerms" class="ms-terms"></div>'
      + '<div class="ms-sep"></div><label>Suppliers to quote</label><div id="msSups" class="ms-small">Loading the live pricebooks…</div>'
      + '<div class="ms-sep"></div><div id="msRen"></div>'
      + '<div class="ms-sep"></div><div class="ms-bar"><button id="msPrice" class="act">Price the meters</button><span id="msProg" class="ms-small"></span></div></div>'
      + '<div class="card hide" id="msResCard"><div class="ms-h3">4. Results</div><div id="msResults" class="ms-res"></div></div>';

    // ── inputs that change what the server is asked ─────────────────────────────────────────
    // a change to a meter on screen makes the run for its fuel stale; a change to the terms or the uplift, both runs
    var markStale = function (which) {
      var hit = false;
      (which === true ? ['electricity', 'gas'] : [typeof which === 'string' ? which : S.fuel]).forEach(function (f) {
        var r = S.runs[f]; if (r && !r.stale) { r.stale = true; hit = true; }
      });
      if (hit) paintResults();
    };
    var paintTerms = function () {
      $('msTerms').innerHTML = ALL_TERMS.map(function (t) {
        return '<label class="ms-chk"><input type="checkbox" data-term="' + t + '"' + (S.terms.indexOf(t) >= 0 ? ' checked' : '') + '> ' + t + ' months</label>';
      }).join('');
    };
    paintTerms();
    $('msTerms').addEventListener('change', function (ev) {
      var t = Number(ev.target.dataset.term); if (!t) return;
      S.terms = ev.target.checked ? S.terms.concat([t]).filter(function (v, i, a) { return a.indexOf(v) === i; }).sort(function (a, b) { return a - b; })
                                  : S.terms.filter(function (v) { return v !== t; });
      markStale(true); paintRen();
    });
    $('msUplift').addEventListener('input', function () { S.uplift = this.value; markStale(true); });
    $('msThr').addEventListener('input', function () {
      var v = Number(String(this.value).replace(',', '.'));
      if (isFinite(v) && v >= 0 && v < 100) { S.threshold = v; this.classList.remove('bad-num'); paintResults(); } else this.classList.add('bad-num');
    });
    $('msE7').addEventListener('input', function () {
      var v = Number(String(this.value).replace(',', '.'));
      if (!(isFinite(v) && v > 0 && v < 100)) { this.classList.add('bad-num'); return; }
      S.e7Day = v; this.classList.remove('bad-num');
      // the meters split by the old share (not one held on the meter, not one typed in) take the new one
      var moved = S.basket.filter(function (e) { return e.ready && !e.blocked && e.rs === 'day_night' && /^assumed /.test(e.kwhNote || ''); });
      moved.forEach(function (e) { setKwh(e, kwhOf(e).total, null); });
      if (moved.length) { paintBasket(); markStale('electricity'); }
    });
    $('msCust').addEventListener('input', function () { S.customer = this.value; S.customerAuto = false; });

    // ── which suppliers have a live book, per fuel ──────────────────────────────────────────
    var loadLive = function () {
      return D.q(D.sb.from('pricebook_uploads').select('supplier_key,fuel').eq('status', 'live').is('paused_at', null).limit(1000), 'live pricebooks')
        .then(function (rows) {
          var live = { electricity: {}, gas: {} };
          // EDF's and E.ON Next's books are filed as fuel 'both' (one upload, both fuels).
          (rows || []).forEach(function (r) {
            (r.fuel === 'both' ? ['electricity', 'gas'] : [r.fuel]).forEach(function (f) { if (live[f]) live[f][r.supplier_key] = 1; });
          });
          S.live = { electricity: Object.keys(live.electricity), gas: Object.keys(live.gas) };
          paintSups();
        }).catch(function (e) { $('msSups').innerHTML = '<div class="note bad">' + esc(e.message) + '</div>'; });
    };
    // 19 Dec 2026 (Zak): "lets not have 2 sections for picking the suppliers between gas and electricity, lets just
    // have one". One list: the suppliers with a live book for the fuel on screen, one tick per supplier.
    var paintSups = function () {
      if (!S.live) return;
      var keys = (S.live[S.fuel] || []).slice().sort(function (a, b) { return supName(a).localeCompare(supName(b)); });
      if (!keys.length) { $('msSups').innerHTML = '<div class="ms-small">No supplier has a live ' + (S.fuel === 'gas' ? 'gas' : 'electricity') + ' book.</div>'; return; }
      $('msSups').innerHTML = '<div class="ms-small" style="margin-top:2px"><a href="#" data-all="1">all</a> &middot; <a href="#" data-none="1">none</a></div>'
        + '<div class="ms-sups">' + keys.map(function (k) {
            return '<label class="ms-chk"><input type="checkbox" data-sup="' + esc(k) + '"' + (S.off[k] ? '' : ' checked') + '> '
              + logoImg(k) + ' ' + esc(supName(k)) + '</label>';
          }).join('') + '</div>';
    };
    $('msSups').addEventListener('change', function (ev) {
      var k = ev.target.dataset.sup; if (!k) return;
      if (ev.target.checked) delete S.off[k]; else S.off[k] = 1;
      paintResults();
    });
    $('msSups').addEventListener('click', function (ev) {
      var a = ev.target.closest('a[data-all],a[data-none]'); if (!a) return;
      ev.preventDefault();
      var on = !!a.dataset.all;
      (S.live[S.fuel] || []).forEach(function (k) { if (on) delete S.off[k]; else S.off[k] = 1; });
      paintSups(); paintResults();
    });

    // ── finding meters ─────────────────────────────────────────────────────────────────────
    var inBasket = function (fuel, mpan) { return S.basket.some(function (e) { return e.fuel === fuel && e.mpan === mpan; }); };
    var search = function () {
      var term = ($('msQ').value || '').trim();
      var out = $('msFound');
      if (term.length < 3) { out.innerHTML = '<div class="note warn" style="margin-top:10px">Three characters or more.</div>'; return; }
      out.innerHTML = '<div class="ms-small" style="margin-top:10px">Searching…</div>';
      var mine = ++S.seq;
      D.meterSearchRows(term).then(function (res) {
        var port = (res.rows || []).filter(function (m) { return m.utility === 'electricity' || m.utility === 'gas'; });
        return D.crmSearchRows(res.like).catch(function () { return []; }).then(function (uc) {
          if (mine !== S.seq) return;
          var have = {};
          port.forEach(function (m) { have[m.utility + '|' + m.mpan] = 1; });
          var ucOnly = (uc || []).filter(function (u) { return (u.fuel === 'electricity' || u.fuel === 'gas') && u.mpan && !have[u.fuel + '|' + u.mpan]; });
          S.found = port.map(function (m) { return { src: 'portfolio', row: m }; })
            .concat(ucOnly.map(function (u) { return { src: 'uc', row: u }; }));
          var custs = {};
          port.forEach(function (m) { if (m.customer_id) custs[m.customer_id] = 1; });
          S.foundCust = Object.keys(custs).slice(0, 6);
          // 22 Dec 2026: and a company only the CRM data holds (one added on the desk, a lead), by its own id
          var ccust = {};
          ucOnly.forEach(function (u) { if (u.uc_customer_id && !(u.uc_customer_id in ccust)) ccust[u.uc_customer_id] = u.customer_name || ''; });
          S.foundCrmCust = Object.keys(ccust).slice(0, 6).map(function (id) { return { id: id, name: ccust[id] }; });
          // the dates come after the list: it shows at once, the dates fill in
          S.foundDates = {}; S.foundDatesBusy = true; S.searched = true;
          paintFound();
          var mpans = S.found.map(function (f) { return String(foundFacts(f).mpan); }).filter(function (v, i, a) { return v && a.indexOf(v) === i; });
          return datesRows(mpans).then(function (got) {
            if (mine !== S.seq) return;
            var today = londonToday(), map = {};
            Object.keys(got).forEach(function (mp) { map[mp] = meterDates(got[mp].uc, got[mp].mc, today, kOoc(got[mp].k, today)); });
            S.foundDates = map; S.foundDatesBusy = false;
            paintFound();
          });
        });
      }).catch(function (e) { if (mine === S.seq) out.innerHTML = '<div class="note bad" style="margin-top:10px">' + esc(e.message) + '</div>'; });
    };
    var foundFacts = function (f) {
      var m = f.row;
      if (f.src === 'portfolio') return { fuel: m.utility, mpan: m.mpan, cust: D.custName(m), site: m.site_name || m.site_address || '',
                                          aq: m.est_annual_consumption, supplier: m.supplier, type: m.supply_type };
      return { fuel: m.fuel, mpan: m.mpan, cust: m.customer_name || '', site: [m.site_name, m.address_1, m.postcode].filter(Boolean).join(', '),
               aq: m.aq, supplier: m.cur_supplier || m.next_supplier || m.last_supplier, type: m.supply_type };
    };
    /**
     * The meters found, for the fuel on screen, with their current CED and upcoming CSD, soonest upcoming CSD first
     * (19 Dec 2026, Zak: "sort from nearest upcoming CSD to last upcoming CSD"); the heading turns it round. A meter
     * with no contract on record goes last either way.
     */
    var paintFound = function () {
      var out = $('msFound');
      if (!S.found.length) { out.innerHTML = '<div class="note" style="margin-top:10px">Nothing in a broker portfolio or the CRM data matched.</div>'; return; }
      var rows = S.found.map(function (f, i) { return { f: f, i: i, x: foundFacts(f) }; });
      var shown = rows.filter(function (o) { return o.x.fuel === S.fuel; }), other = rows.length - shown.length, of = otherFuel(S.fuel);
      var otherNote = other ? '<div class="ms-small" style="margin-top:8px">' + other + ' ' + FUEL_WORD[of] + ' meter' + (other === 1 ? '' : 's')
        + ' matched too: choose ' + FUEL_LABEL[of] + ' at the top to see ' + (other === 1 ? 'it' : 'them') + '.</div>' : '';
      if (!shown.length) {
        out.innerHTML = '<div class="note" style="margin-top:10px">No ' + FUEL_WORD[S.fuel] + ' meters matched.</div>' + otherNote;
        return;
      }
      var dates = S.foundDates || {}, dir = S.foundSort === -1 ? -1 : 1, busy = !!S.foundDatesBusy;
      var csdOf = function (o) { var d = dates[o.x.mpan]; return d && d.csd ? d.csd : null; };
      shown.sort(function (a, b) {
        var da = csdOf(a), db = csdOf(b);
        if (da && db && da !== db) return da < db ? -dir : dir;
        if (!da !== !db) return da ? -1 : 1;
        return a.i - b.i;
      });
      var today = londonToday();
      var cedCell = function (d) {
        if (!d) return busy ? '<span class="ms-small">…</span>' : '—';
        if (d.ced) return '<span class="ms-date">' + dmy(d.ced) + '</span>' + (d.cedSupplier ? '<div class="ms-small">' + esc(canonSupplier(d.cedSupplier)) + '</div>' : '');
        if (d.ended) return '<span class="ms-small">ended ' + dmy(d.ended) + '</span>';
        return '—';
      };
      var csdCell = function (d) {
        if (!d) return busy ? '<span class="ms-small">…</span>' : '—';
        if (!d.csd) return '—';
        return '<span class="ms-date">' + dmy(d.csd) + '</span>' + (d.csd <= today ? ' <span class="ms-small">(passed)</span>' : '')
          + (d.lined ? '<div class="ms-small">' + esc(canonSupplier(d.lined.supplier)) + ' lined up' + (d.lined.start ? ' from ' + dmy(d.lined.start) : '') + '</div>' : '');
      };
      var crmCusts = (S.foundCrmCust || []).filter(function (x) { return D.crmCustomerRows; });
      var custBtns = S.foundCust.length || crmCusts.length ? '<div class="ms-cust-add">' + S.foundCust.map(function (id) {
        return '<button class="act ghost sm" data-cust="' + esc(id) + '">Add every ' + FUEL_WORD[S.fuel] + ' meter of ' + esc(D.custName({ customer_id: id })) + '</button>';
      }).join('') + crmCusts.map(function (x) {
        return '<button class="act ghost sm" data-crmcust="' + esc(x.id) + '" data-name="' + esc(x.name) + '">Add every ' + FUEL_WORD[S.fuel] + ' meter of '
          + esc(D.tradingName(x.name) || x.name) + '</button>';
      }).join('') + '</div>' : '';
      out.innerHTML = custBtns + '<div class="scroll" style="margin-top:8px"><table><thead><tr>'
        + '<th><input type="checkbox" id="msFoundAll" aria-label="Tick every meter found"></th><th>MPAN / MPRN</th><th>Fuel</th><th>Customer</th><th>Site</th>'
        + '<th class="num">EAC / AQ</th><th>Supplier</th><th>Current CED</th>'
        + '<th aria-sort="' + (dir === 1 ? 'ascending' : 'descending') + '"><button type="button" class="ms-sort" id="msSortCsd" title="Sort the other way">Upcoming CSD '
        + (dir === 1 ? '&#9650;' : '&#9660;') + '</button></th><th></th></tr></thead><tbody>'
        + shown.map(function (o) {
            var f = o.f, x = o.x, have = inBasket(x.fuel, x.mpan), d = dates[x.mpan];
            return '<tr><td><input type="checkbox" data-found="' + o.i + '"' + (have ? ' disabled checked' : '') + ' aria-label="Tick ' + esc(x.mpan) + '"></td>'
              + '<td class="mono">' + esc(x.mpan) + '</td><td>' + (x.fuel === 'gas' ? 'Gas' : 'Electricity') + (x.type ? ' <span class="ms-small">' + esc(x.type) + '</span>' : '') + '</td>'
              + '<td>' + esc(x.cust) + '</td><td class="ms-site">' + esc(x.site) + '</td>'
              + '<td class="num">' + (Number(x.aq) > 0 ? Math.round(Number(x.aq)).toLocaleString('en-GB') : '—') + '</td>'
              + '<td>' + esc(x.supplier || '—') + '</td>'
              + '<td>' + cedCell(d) + '</td><td>' + csdCell(d) + '</td>'
              + '<td>' + (f.src === 'uc' ? '<span class="pill p-mute" title="In the CRM data, not in a broker portfolio">CRM only</span>' : '')
              + (have ? ' <span class="pill p-ok">added</span>' : '') + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        + '<div class="ms-bar" style="margin-top:10px"><button id="msAddTicked" class="act sm">Add the ticked meters</button><span id="msAddMsg" class="ms-small"></span></div>'
        + otherNote;
    };
    $('msGo').addEventListener('click', search);
    $('msQ').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); search(); } });
    $('msFound').addEventListener('change', function (ev) {
      if (ev.target.id !== 'msFoundAll') return;
      host.querySelectorAll('#msFound input[data-found]:not(:disabled)').forEach(function (c) { c.checked = ev.target.checked; });
    });
    $('msFound').addEventListener('click', function (ev) {
      var b = ev.target.closest('button'); if (!b) return;
      if (b.id === 'msSortCsd') { S.foundSort = S.foundSort === -1 ? 1 : -1; paintFound(); var sb = $('msSortCsd'); if (sb) sb.focus(); return; }
      if (b.id === 'msAddTicked') {
        var picks = [].slice.call(host.querySelectorAll('#msFound input[data-found]:checked:not(:disabled)')).map(function (c) { return S.found[Number(c.dataset.found)]; });
        if (!picks.length) { $('msAddMsg').textContent = 'Tick at least one meter.'; return; }
        addMeters(picks);
      }
      if (b.dataset.crmcust) {
        b.disabled = true;
        addCrmCustomer(b.dataset.crmcust, b.dataset.name || '', { fuelOnly: true }).then(function () { b.disabled = false; }, function () { b.disabled = false; });
        return;
      }
      if (b.dataset.cust) {
        var gen = S.gen;       // 17 Dec 2026: a Reset before the answer adds nothing
        b.disabled = true;
        var fuel = S.fuel;      // 19 Dec 2026: the fuel on screen only
        D.presetMeterRows({ customer_id: b.dataset.cust }).then(function (rows) {
          if (gen !== S.gen) return;
          var mine = (rows || []).filter(function (m) { return m.utility === fuel; });
          if (!mine.length) {
            $('msFound').insertAdjacentHTML('afterbegin', '<div class="note warn">' + esc(D.custName({ customer_id: b.dataset.cust })) + ' has no '
              + FUEL_WORD[fuel] + ' meters in the portfolio.</div>');
            return;
          }
          addMeters(mine.map(function (m) { return { src: 'portfolio', row: m }; }));
        }).catch(function (e) { if (gen === S.gen) $('msFound').insertAdjacentHTML('afterbegin', '<div class="note bad">' + esc(e.message) + '</div>'); })
          .then(function () { b.disabled = false; });
      }
    });
    $('msPasteGo').addEventListener('click', function () {
      var gen = S.gen;       // 17 Dec 2026: a Reset before the lookup answers adds nothing
      var ids = [];
      String($('msPaste').value || '').split(/[^0-9]+/).forEach(function (t) {
        if (t.length === 21) t = t.slice(-13);
        if (t.length >= 6 && t.length <= 13 && ids.indexOf(t) < 0) ids.push(t);
      });
      var msg = $('msPasteMsg');
      if (!ids.length) { msg.textContent = 'No MPANs or MPRNs in that.'; return; }
      msg.textContent = 'Looking up ' + ids.length + '…';
      var port = [], uc = [];
      var reads = chunk(ids, 60).map(function (part) {
        return Promise.all([
          D.q(D.sb.from('meters').select(D.meterCols).in('mpan', part).in('utility', ['electricity', 'gas']).limit(500), 'meters'),
          D.crmSearchByMpans(part).catch(function () { return []; }),
        ]).then(function (r) { port = port.concat(r[0] || []); uc = uc.concat(r[1] || []); });
      });
      Promise.all(reads).then(function () {
        return D.loadCustNames(port.map(function (m) { return m.customer_id; }));
      }).then(function () {
        if (gen !== S.gen) return;
        var have = {}, picks = [];
        port.forEach(function (m) { have[m.mpan] = 1; picks.push({ src: 'portfolio', row: m }); });
        var ucSeen = {};
        uc.forEach(function (u) { if (!have[u.mpan] && !ucSeen[u.mpan] && (u.fuel === 'electricity' || u.fuel === 'gas')) { ucSeen[u.mpan] = 1; picks.push({ src: 'uc', row: u }); } });
        var missing = ids.filter(function (id) { return !have[id] && !ucSeen[id]; });
        // 19 Dec 2026: only the fuel on screen goes on the list; the others are named
        var fuel = S.fuel, of = otherFuel(fuel);
        var mine = picks.filter(function (f) { return foundFacts(f).fuel === fuel; });
        var others = picks.filter(function (f) { return foundFacts(f).fuel !== fuel; }).map(function (f) { return foundFacts(f).mpan; });
        msg.textContent = (mine.length ? mine.length + ' found.' : '')
          + (others.length ? ' Not added, ' + FUEL_WORD[of] + ': ' + others.join(', ') + ' (choose ' + FUEL_LABEL[of] + ' at the top for ' + (others.length === 1 ? 'it' : 'them') + ').' : '')
          + (missing.length ? ' Not found anywhere: ' + missing.join(', ') + '.' : '');
        if (mine.length) addMeters(mine);
      }).catch(function (e) { if (gen === S.gen) msg.textContent = e.message; });
    });

    // ── the basket: one row per meter, its facts read once and editable ──────────────────────
    var addMeters = function (picks) {
      var gen = S.gen, fresh = [];
      picks.forEach(function (f) {
        var x = foundFacts(f);
        if (inBasket(x.fuel, x.mpan) || fresh.some(function (e) { return e.fuel === x.fuel && e.mpan === x.mpan; })) return;
        fresh.push(newEntry(f));
      });
      if (!fresh.length) { paintBasket(); return; }
      S.basket = S.basket.concat(fresh);
      paintBasket();
      paintFound();
      enrich(fresh).then(function () {
        if (gen !== S.gen) return;       // 17 Dec 2026: Reset while these were being read: they are not on the list
        sortBasket();
        if (S.customerAuto) {
          var first = S.basket.filter(function (e) { return e.fuel === S.fuel; })[0] || S.basket[0];
          S.customer = first ? first.customerName : '';
          $('msCust').value = S.customer;
        }
        paintBasket(); paintRen();
      });
      markStale();
    };
    /**
     * 22 Dec 2026: every NHH electricity and gas meter of a company the desk holds (by its CRM id): the company page's
     * "Price these on the multisite generator" (opt.fresh: on a clean page, its name on the sheet) and "Add every ... meter
     * of" for a company found in the CRM data (opt.fuelOnly: the fuel on screen). A meter the import brought that a broker
     * portfolio also holds is taken from the portfolio, as the search does (it carries more); one added on the desk is
     * taken as the desk has it.
     */
    var addCrmCustomer = function (id, name, opt) {
      opt = opt || {};
      if (!D.crmCustomerRows || !id) return Promise.resolve();
      if (opt.fresh && (S.basket.length || S.searched)) reset();
      var gen = S.gen, nm = D.tradingName(name || '') || name || '';
      var say = function (cls, html) { $('msFound').innerHTML = '<div class="note ' + cls + '" style="margin-top:10px">' + html + '</div>'; };
      if (opt.fresh) { say('', 'Reading the meters of ' + esc(nm || 'the company') + '&hellip;'); S.customer = nm; S.customerAuto = !nm; $('msCust').value = nm; }
      return D.crmCustomerRows(id).then(function (rows) {
        if (gen !== S.gen) return;
        rows = (rows || []).filter(function (m) { return (m.fuel === 'electricity' || m.fuel === 'gas') && m.mpan && m.mpan_valid !== false; });
        var hh = rows.filter(function (m) { return m.fuel === 'electricity' && String(m.supply_type || '').toUpperCase() === 'HH'; }).length;
        rows = rows.filter(function (m) { return !(m.fuel === 'electricity' && String(m.supply_type || '').toUpperCase() === 'HH'); });
        if (opt.fuelOnly) rows = rows.filter(function (m) { return m.fuel === S.fuel; });
        if (!rows.length) {
          say('warn', esc(nm || 'That company') + ' has no ' + (opt.fuelOnly ? FUEL_LABEL[S.fuel] : 'NHH electricity or gas') + ' meters on the desk'
            + (hh ? ' (' + hh + ' half-hourly: those go on the HH price sheet)' : '') + '.');
          return;
        }
        var ucIds = rows.filter(function (m) { return m.source !== 'desk'; }).map(function (m) { return m.mpan; });
        return Promise.all(chunk(ucIds, 60).map(function (part) {
          return D.q(D.sb.from('meters').select(D.meterCols).in('mpan', part).in('utility', ['electricity', 'gas']).limit(500), 'meters')
            .catch(function () { return []; });
        })).then(function (parts) {
          var port = [].concat.apply([], parts);
          return D.loadCustNames(port.map(function (m) { return m.customer_id; })).then(function () { return port; });
        }).then(function (port) {
          if (gen !== S.gen) return;
          var have = {};
          port.forEach(function (m) { if (!have[m.mpan]) have[m.mpan] = m; });
          var picks = rows.map(function (m) { return m.source !== 'desk' && have[m.mpan] ? { src: 'portfolio', row: have[m.mpan] } : { src: 'uc', row: m }; });
          if (opt.fresh && !rows.some(function (m) { return m.fuel === S.fuel; })) setFuel(otherFuel(S.fuel));
          addMeters(picks);
          if (opt.fresh) {
            S.customer = nm; S.customerAuto = !nm; $('msCust').value = nm;
            var nE = rows.filter(function (m) { return m.fuel === 'electricity'; }).length, nG = rows.length - nE;
            say('good', 'Added ' + esc(nm || 'the company') + '&rsquo;s meters: ' + [nE ? nE + ' NHH electricity' : '', nG ? nG + ' gas' : ''].filter(Boolean).join(' and ')
              + (hh ? ' (' + hh + ' half-hourly left out: those go on the HH price sheet)' : '')
              + '. Check each start date and consumption below, then price them.' + (nE && nG ? ' Each fuel is its own sheet: switch with the buttons at the top.' : ''));
          }
        });
      }).catch(function (e) { if (gen === S.gen) say('bad', esc(e && e.message ? e.message : String(e))); });
    };
    // 19 Dec 2026: the list (and so the sheet) in upcoming CSD order, soonest first; a meter still being read goes last
    var sortBasket = function () {
      var key = function (e) { return e.ready && e.start ? e.start : '9999-12-31'; };
      S.basket.sort(function (a, b) {
        var ka = key(a), kb = key(b);
        return ka < kb ? -1 : ka > kb ? 1 : Number(String(a.id).slice(1)) - Number(String(b.id).slice(1));
      });
    };
    /**
     * The site as CES write it on a multisite ("Example House, 2 Church Lane, Exampletown, Kent, EX1 1AA"): the
     * building from the site name ("Example House - 2 Church Lane"), then the address. A site name that is only the
     * customer's own name ("Example Ltd - 72 High Road") adds nothing and is left off.
     */
    var siteText = function (name, address, postcode, customer) {
      var addr = String(address || '').trim(), nm = String(name || '').trim(), parts = [];
      var dash = nm.split(/\s+-\s+/);
      if (dash.length > 1 && addr) {
        var b = dash[0].trim(), bl = b.toLowerCase(), c = String(customer || '').trim().toLowerCase();
        var same = c && (c === bl || c.indexOf(bl) === 0 || bl.indexOf(c) === 0);
        if (b && !same && addr.toLowerCase().indexOf(bl) < 0) parts.push(b);
      }
      parts.push(addr || nm);
      var pc = String(postcode || '').replace(/\s/g, '').toUpperCase();
      if (pc && parts.join(' ').replace(/\s/g, '').toUpperCase().indexOf(pc) < 0) parts.push(String(postcode).trim());
      return parts.filter(Boolean).join(', ');
    };
    var newEntry = function (f) {
      var m = f.row, port = f.src === 'portfolio';
      var cust = port ? (D.tradingName(D.custName(m)) || '') : D.tradingName(m.customer_name || '');
      return { id: 'm' + (++S.nid), src: f.src, include: true, fuel: port ? m.utility : m.fuel, mpan: String(m.mpan),
               meter: port ? m : null, crm: port ? null : m, ready: false, flags: [], blocked: null, customerName: cust,
               site: port ? siteText(m.site_name, m.site_address, m.postcode, cust) : siteText(m.site_name, m.address_1, m.postcode, cust),
               postcode: m.postcode, rs: null, kwh: {}, start: '', startWhy: '', incumbent: '', current: {}, top: '' };
    };
    /** Everything the desk reads for a meter before pricing it, for a batch of meters at once. */
    var enrich = function (entries) {
      var mpans = entries.map(function (e) { return e.mpan; });
      var uc = {}, mc = {}, bands = {}, kc = {};
      var kRead = crmContractRows(mpans).then(function (k) { kc = k; });
      var reads = chunk(mpans, 40).map(function (part) {
        return Promise.all([
          D.q(D.sb.from('crm_meters_v').select('mpan,registers,profile_class,pc_source,supplied_until,cur_supplier,cur_end,next_supplier,next_start,next_end,last_supplier,last_end,contract_state')
                .in('mpan', part).limit(1000), 'CRM contracts').catch(function () { return []; }),
          D.q(D.sb.from('meter_contracts').select('mpan,supplier,product,contract_start,contract_end,uc_deal_status,unit_rate,day_rate,night_rate,eveweekend_rate,standing_charge')
                .in('mpan', part).order('contract_end', { ascending: false }).limit(1000), 'contracts').catch(function () { return []; }),
        ]).then(function (r) {
          (r[0] || []).forEach(function (x) { (uc[x.mpan] = uc[x.mpan] || []).push(x); });
          (r[1] || []).forEach(function (x) { (mc[x.mpan] = mc[x.mpan] || []).push(x); });
        });
      });
      // A UtilityClick-only electricity meter's TCR band from its LLFC, as Price a meter does (ref_llfc_band).
      var bandReads = entries.filter(function (e) { return e.crm && e.fuel === 'electricity' && e.crm.llfc; }).map(function (e) {
        var dno = String(e.mpan).slice(0, 2), ll = String(e.crm.llfc).trim().toUpperCase();
        ll = /^\d{1,3}$/.test(ll) ? ll.padStart(3, '0') : ll;
        return D.q(D.sb.from('ref_llfc_band').select('band').eq('dno_id', dno).eq('llfc', ll).limit(1), 'TCR band')
          .then(function (b) { if (b && b.length && /^band_\d$/.test(b[0].band)) bands[e.mpan] = b[0].band; }).catch(function () {});
      });
      return Promise.all(reads.concat(bandReads, [kRead])).then(function () {
        entries.forEach(function (e) {
          // one meter that cannot be read must not leave the rest saying "Reading this meter…" for ever
          try { settle(e, uc[e.mpan] || [], mc[e.mpan] || [], bands[e.mpan] || null, kc[e.mpan] || []); }
          catch (err) { e.blocked = 'Could not read this meter: ' + (err && err.message || err); e.ready = true; e.flags = []; }
        });
      });
    };
    /** The desk's rules for one meter: its type, region, start date, incumbent, current contract and consumption. */
    var settle = function (e, ucRows, contracts, band, kRows) {
      var today = londonToday(), tomorrow = addDays(today, 1);
      var m = e.meter, c = e.crm, flags = [];
      var a = {};
      if (m) {
        a = { profile_class: m.profile_class, rate_structure: m.rate_structure, rate_structure_src: m.rate_structure_src, tcr_band: m.tcr_band,
              ssc: m.ssc, dno_id: m.dno_id, ldz: m.ldz, exit_zone: m.exit_zone, est: m.est_annual_consumption, supplier: m.supplier,
              supply_type: m.supply_type, usage_split: m.usage_split };
        // UtilityClick's meter type, as fillMeterGaps / applyUcRegisters do for a portfolio meter.
        if (e.fuel === 'electricity' && a.rate_structure_src !== 'pricing_desk' && ucRows.length
            && ucRows.every(function (r) { return r.registers === ucRows[0].registers && r.pc_source === ucRows[0].pc_source; })) {
          var u0 = ucRows[0], ucType = D.ucRegisters[u0.registers];
          if (u0.pc_source === 'desk') { if (u0.profile_class != null) a.profile_class = u0.profile_class; if (ucType) a.rate_structure = ucType; }
          else if (ucType && a.rate_structure !== ucType && (!a.rate_structure || a.rate_structure_src === 'inferred_from_rates')) a.rate_structure = ucType;
        }
      } else {
        a = { profile_class: c.profile_class, rate_structure: D.ucRegisters[c.registers] || (e.fuel === 'electricity' ? 'single' : null),
              tcr_band: band, ssc: c.ssc, dno_id: null, ldz: null, exit_zone: null, est: c.aq,
              supplier: c.cur_supplier || c.next_supplier || c.last_supplier || '', supply_type: c.supply_type, usage_split: null };
      }
      var digits = String(e.mpan).replace(/\D/g, '');
      if (e.fuel === 'electricity' && !a.dno_id && digits.length >= 2 && Number(digits.slice(0, 2)) >= 10 && Number(digits.slice(0, 2)) <= 28) a.dno_id = digits.slice(0, 2);
      e.attrs = a;
      e.rs = e.fuel === 'electricity' ? (a.rate_structure || null) : null;

      // blocked: what no multisite sheet can carry, said before anything is priced
      var pc = String(a.profile_class == null ? '' : a.profile_class);
      if (e.fuel === 'electricity') {
        if (/^hh$/i.test(String(a.supply_type || '')) || pc === '0' || pc === '00') e.blocked = 'Half-hourly meter: it goes on the HH price sheet, not this one.';
        else if (a.dno_id && (Number(a.dno_id) < 10 || Number(a.dno_id) > 23)) e.blocked = 'Distributor ' + a.dno_id + ' is an independent network and is not in any pricebook.';
        if (!a.tcr_band) flags.push(['warn', 'No TCR band: the books priced by band are not asked']);
        if (!a.ssc) flags.push(['mute', 'No SSC']);
        if (!pc) flags.push(['warn', 'No profile class']);
        if (!e.rs) flags.push(['warn', 'No meter type: priced as standard']);
      } else {
        if (!a.ldz && !e.postcode) flags.push(['warn', 'No gas zone or postcode: only the books priced by region are asked']);
      }

      // start date and who holds the supply then (defaultStartDate's rules: UC first, then the portfolio's contracts);
      // 19 Dec 2026: the same reading gives the current CED shown with it (meterDates)
      // 22 Dec 2026: the desk's contract records of this meter's company (its rates; out of contract)
      var kmine = kMine(kRows, c ? c.uc_customer_id : null), ooc = kOoc(kmine, today);
      var dt = meterDates(ucRows, contracts, today, ooc);
      if (dt.guessed) flags.push(['warn', 'Start date guessed']);
      e.start = dt.start; e.startWhy = dt.why; e.ced = dt.ced; e.cedSupplier = dt.cedSupplier;
      var lined = dt.lined && dt.src === 'uc' ? dt.lined.supplier : null;
      var lineUp = !!lined && String(lined).trim().toLowerCase() !== String(a.supplier || '').trim().toLowerCase();
      e.incumbent = lineUp ? lined : (a.supplier || '');

      // what they pay today (loadCurrentContract): the contract running now, else the latest
      var running = contracts.find(function (x) { return (!x.contract_start || x.contract_start <= today) && (!x.contract_end || x.contract_end >= today); });
      var live = running || contracts[0];
      var cur = { supplier: canonSupplier((live && live.supplier) || a.supplier || ''), u: '', d: '', nt: '', ew: '', sc: '' };
      var f3 = function (v) { return v == null ? '' : String(Number(Number(v).toFixed(4))); };
      var mcRates = !!live && (live.unit_rate != null || live.day_rate != null || live.eveweekend_rate != null || live.standing_charge != null);
      // 22 Dec 2026: in order, the broker-portfolio contract running today (as before); the desk's contract running today; the
      // portfolio's latest (as before); the desk's out-of-contract record (what they pay now). Nothing on the desk: as before.
      var kNow = mcRates && running ? null : kLive(kmine, today), kFrom = kNow || (!mcRates && ooc && kRates(ooc) ? ooc : null);
      if (kFrom) {
        cur.supplier = canonSupplier(kFrom.supplier || a.supplier || '');
        cur.u = f3(kFrom.unit_rate_p_kwh); cur.d = f3(kFrom.day_rate_p_kwh); cur.nt = f3(kFrom.night_rate_p_kwh); cur.ew = f3(kFrom.ew_rate_p_kwh);
        cur.sc = f3(kFrom.standing_charge_p_day);
        if (kFrom === ooc) flags.push(['mute', 'Current: out-of-contract rates']);
      } else if (mcRates) {
        cur.u = f3(live.unit_rate); cur.d = f3(live.day_rate); cur.nt = f3(live.night_rate); cur.ew = f3(live.eveweekend_rate); cur.sc = f3(live.standing_charge);
      } else flags.push(['mute', 'No current rates on record']);
      e.current = cur;

      // consumption: the meter's own split when one is held (TotalEnergies' or saved), else the stated day share
      var est = Number(a.est) > 0 ? Math.round(Number(a.est)) : 0;
      if (!est) flags.push(['fail', 'No consumption on record: type it in']);
      setKwh(e, est, a.usage_split);
      e.top = '';
      if (e.fuel === 'electricity') {
        var tl = D.meterTopLine({ utility: 'electricity', mpan: e.mpan, top_line: m ? m.top_line : null, profile_class: a.profile_class, ssc: a.ssc,
                                  llfc: m ? m.llfc : (c && c.llfc) });
        if (tl && tl.complete) e.top = tl.pc + tl.ssc + tl.llfc; else flags.push(['mute', 'Top line incomplete']);
      }
      e.flags = flags;
      e.ready = true;
    };
    var setKwh = function (e, est, split) {
      var regs = e.fuel === 'gas' ? ['total'] : (REGS[e.rs] || ['total']);
      e.kwhNote = '';
      if (regs.length === 1 && regs[0] === 'total') { e.kwh = { total: est || '' }; return; }
      if (regs.length === 1 && regs[0] === 'night') { e.kwh = { night: est || '' }; return; }
      // The split held on the meter, when it has a share for every register of this type. An Economy 7 split on a
      // meter changed here to evening / weekend would put nothing on the evening / weekend register.
      var held = split && typeof split === 'object' && regs.every(function (r) { return Number(split[r]) >= 0 && split[r] !== '' && split[r] != null; });
      var boxes = held && D.splitToBoxes ? D.splitToBoxes(split, regs, est) : null;
      if (boxes && boxes.day != null) {
        e.kwh = {};
        regs.forEach(function (r) { e.kwh[r] = boxes[r] || 0; });
        e.kwhNote = 'split as held on the meter';
        return;
      }
      // none held: Economy 7 by the day share above; evening / weekend by the split such meters hold
      var share = e.rs === 'day_night' ? { day: S.e7Day, night: 100 - S.e7Day } : (DEFAULT_SPLIT[e.rs] || null);
      if (!share) { share = {}; regs.forEach(function (r, i) { share[r] = i === 0 ? 100 : 0; }); }
      e.kwh = {};
      var used = 0;
      regs.forEach(function (r, i) {
        if (!est) { e.kwh[r] = ''; return; }
        var v = i === regs.length - 1 ? est - used : Math.round(est * (share[r] || 0) / 100);
        e.kwh[r] = v; used += v;
      });
      e.kwhNote = !est ? '' : (e.rs === 'day_night' ? 'assumed ' + S.e7Day + '% day'
        : 'assumed ' + regs.map(function (r) { return (share[r] || 0) + '% ' + REG_WORDS[r]; }).join(' / '));
    };

    var shownBasket = function () { return S.basket.filter(function (e) { return e.fuel === S.fuel; }); };
    var paintFuel = function () {
      host.querySelectorAll('#msFuel button[data-fuel]').forEach(function (b) {
        var on = b.dataset.fuel === S.fuel;
        b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
        var n = S.basket.filter(function (e) { return e.fuel === b.dataset.fuel; }).length;
        var sp = b.querySelector('.ms-fn'); if (sp) sp.textContent = n ? ' (' + n + ')' : '';
      });
    };
    var paintBasket = function () {
      paintFuel();
      var list = shownBasket(), n = list.length;
      $('msCount').textContent = n ? '(' + n + ')' : '';
      var host2 = $('msBasket');
      if (!n) { host2.innerHTML = '<div class="ms-small">Nothing yet. Search above and tick the ' + FUEL_WORD[S.fuel] + ' meters to quote.</div>'; paintPriceBtn(); return; }
      host2.innerHTML = '<div class="scroll"><table><thead><tr><th></th><th>MPAN / MPRN</th><th>Customer &amp; site</th><th>Meter type</th><th>Start (upcoming CSD)</th>'
        + '<th>Consumption (kWh)</th><th>Current contract <span style="text-transform:none;letter-spacing:0;font-weight:500">(p/kWh, SC p/day)</span></th><th>Checks</th><th></th></tr></thead><tbody>'
        + list.map(function (e) {
            if (!e.ready) return '<tr><td></td><td class="mono">' + esc(e.mpan) + '</td><td colspan="7" class="ms-small">Reading this meter…</td></tr>';
            // A meter the sheet cannot carry: why, and nothing to fill in.
            if (e.blocked) return '<tr class="ms-blocked"><td><input type="checkbox" data-inc="' + e.id + '" disabled aria-label="' + esc(e.mpan) + ' cannot be quoted here"></td>'
              + '<td class="mono">' + esc(e.mpan) + '<div class="ms-small">' + (e.fuel === 'gas' ? 'Gas' : 'Electricity') + '</div></td>'
              + '<td class="ms-site"><b>' + esc(e.customerName) + '</b><div class="ms-small">' + esc(e.site) + '</div></td>'
              + '<td colspan="5"><div class="ms-blocktext">' + esc(e.blocked) + '</div></td>'
              + '<td><button class="act ghost sm" data-del="' + e.id + '" aria-label="Take ' + esc(e.mpan) + ' off the list">&times;</button></td></tr>';
            var elec = e.fuel === 'electricity';
            var regs = elec ? (REGS[e.rs] || ['total']) : ['total'];
            var KWH_WORDS = { day: 'Day', night: 'Night', ew: 'Ev/Wkend' };
            var kwhCell;
            if (regs.length >= 2) kwhCell = '<div class="ms-stack">' + regs.map(function (r) {
                return '<div class="ms-inl"><span>' + KWH_WORDS[r] + '</span><input class="ms-n" data-k="' + r + '" data-id="' + e.id + '" value="' + esc(e.kwh[r]) + '" aria-label="' + KWH_WORDS[r] + ' kWh"></div>';
              }).join('') + (e.kwhNote ? '<div class="ms-small">' + esc(e.kwhNote) + '</div>' : '') + '</div>';
            else if (regs[0] === 'night') kwhCell = '<div class="ms-inl"><span class="ms-small">Night</span><input class="ms-n" data-k="night" data-id="' + e.id + '" value="' + esc(e.kwh.night) + '"></div>';
            else kwhCell = '<input class="ms-n" data-k="total" data-id="' + e.id + '" value="' + esc(e.kwh.total) + '" aria-label="' + (elec ? 'EAC' : 'AQ') + '">';
            var typeCell = elec
              ? '<select data-type="' + e.id + '" aria-label="Meter type">' + Object.keys(TYPE_WORDS).map(function (t) {
                  return '<option value="' + t + '"' + (e.rs === t ? ' selected' : '') + '>' + TYPE_WORDS[t] + '</option>';
                }).join('') + (!TYPE_WORDS[e.rs] ? '<option value="" selected>Not known</option>' : '') + '</select>'
                + (EW_TYPES[e.rs] ? '<div class="ms-small" style="max-width:130px">On the 3-rate sheet</div>' : '')
              : '<span class="ms-small">Gas</span>';
            var cur = e.current || {};
            // a box per register the meter has; a one-register meter has a unit rate
            // An empty Night or Ev/Wkend box is charged at the day rate (energyCost), and that is what the sheet shows.
            var box = function (c, label, title, v) {
              var ph = c === 'nt' || c === 'ew' ? ' placeholder="= day"' : '';
              return '<div><span>' + label + '</span><input class="ms-r" data-c="' + c + '" data-id="' + e.id + '" value="' + esc(v) + '"' + ph + ' title="' + title + '" aria-label="Current ' + title + '"></div>';
            };
            var rateBoxes = regs.length >= 2
              ? regs.map(function (r) {
                  if (r === 'day') return box('d', 'Day', 'day rate (p/kWh)', cur.d !== '' ? cur.d : cur.u);
                  if (r === 'night') return box('nt', 'Night', 'night rate (p/kWh)', cur.nt);
                  return box('ew', 'Ev/Wkend', 'evening / weekend rate (p/kWh)', cur.ew);
                }).join('')
              : box('u', 'Unit', 'unit rate (p/kWh)', cur.u !== '' ? cur.u : cur.d);
            var curCell = '<div class="ms-stack"><input class="ms-s" data-c="supplier" data-id="' + e.id + '" value="' + esc(cur.supplier) + '" aria-label="Current supplier" placeholder="Supplier">'
              + '<div class="ms-rates">' + rateBoxes + box('sc', 'SC', 'standing charge (p/day)', cur.sc) + '</div></div>';
            var flagList = e.flags.slice();
            // a current contract with an evening / weekend rate on a meter typed without that register
            if (elec && cur.ew !== '' && cur.ew != null && regs.indexOf('ew') < 0) flagList.push(['warn', 'The current contract has an evening / weekend rate: check the meter type']);
            var flags = flagList.map(function (f) { return '<span class="pill p-' + f[0] + '">' + esc(f[1]) + '</span>'; }).join('');
            return '<tr class="' + (e.include ? '' : 'ms-off') + '">'
              + '<td><input type="checkbox" data-inc="' + e.id + '"' + (e.include ? ' checked' : '') + ' aria-label="Quote ' + esc(e.mpan) + '"></td>'
              + '<td class="mono">' + esc(e.mpan) + '<div class="ms-small">' + (elec ? 'Electricity' : 'Gas') + (e.src === 'uc' ? ' &middot; CRM only' : '') + (e.top ? ' &middot; ' + esc(e.top) : '') + '</div></td>'
              + '<td class="ms-site"><b>' + esc(e.customerName) + '</b><div class="ms-small">' + esc(e.site) + '</div></td>'
              + '<td>' + typeCell + '</td>'
              + '<td><input type="date" class="ms-d" data-start="' + e.id + '" value="' + esc(e.start) + '" aria-label="Start date of ' + esc(e.mpan) + '">'
              + (e.ced ? '<div class="ms-small" style="max-width:150px"><b>Current CED ' + dmy(e.ced) + '</b>' + (e.cedSupplier ? ' (' + esc(canonSupplier(e.cedSupplier)) + ')' : '') + '</div>' : '')
              // where the start date came from, unless that is only the current contract's end said again
              + (e.startWhy && !(e.ced && e.startWhy === e.cedSupplier + ' runs to ' + dmy(e.ced)) ? '<div class="ms-small" style="max-width:150px">' + esc(e.startWhy) + '</div>' : '')
              + '</td>'
              + '<td>' + kwhCell + '</td><td>' + curCell + '</td><td><div class="ms-flags">' + flags + '</div></td>'
              + '<td><button class="act ghost sm" data-del="' + e.id + '" aria-label="Take ' + esc(e.mpan) + ' off the list">&times;</button></td></tr>';
          }).join('') + '</tbody></table></div>';
      paintPriceBtn();
    };
    var byId = function (id) { return S.basket.find(function (e) { return e.id === id; }); };
    $('msBasket').addEventListener('input', function (ev) {
      var t = ev.target, e;
      if ((e = byId(t.dataset.id)) && t.dataset.k) { e.kwh[t.dataset.k] = t.value; e.kwhNote = ''; markStale(); return; }
      if ((e = byId(t.dataset.id)) && t.dataset.c) { e.current[t.dataset.c] = t.value; if (t.dataset.c === 'u') e.current.d = ''; if (t.dataset.c === 'd') e.current.u = ''; paintResults(); return; }
    });
    $('msBasket').addEventListener('change', function (ev) {
      var t = ev.target, e;
      if ((e = byId(t.dataset.start))) { e.start = t.value; e.startWhy = ''; markStale(); return; }
      if ((e = byId(t.dataset.inc))) { e.include = t.checked; t.closest('tr').classList.toggle('ms-off', !t.checked); markStale(); paintPriceBtn(); paintRen(); return; }
      if ((e = byId(t.dataset.type))) {
        var total = kwhOf(e).total;
        e.rs = t.value || null;
        setKwh(e, total, e.attrs && e.attrs.usage_split);
        paintBasket(); markStale(); paintRen();
      }
    });
    $('msBasket').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-del]'); if (!b) return;
      S.basket = S.basket.filter(function (e) { return e.id !== b.dataset.del; });
      paintBasket(); paintFound(); markStale(); paintRen();
    });
    // the date and Clear act on the list on screen (19 Dec 2026: one fuel at a time)
    $('msAllStartGo').addEventListener('click', function () {
      var v = $('msAllStart').value; if (!v) return;
      shownBasket().forEach(function (e) { e.start = v; e.startWhy = 'set for every meter'; });
      paintBasket(); markStale();
    });
    $('msClear').addEventListener('click', function () {
      S.basket = S.basket.filter(function (e) { return e.fuel !== S.fuel; }); S.run = null;
      paintBasket(); paintFound(); paintResults(); paintRen();
    });

    var quotable = function () { return S.basket.filter(function (e) { return e.fuel === S.fuel && e.ready && e.include && !e.blocked; }); };

    // ── 19 Dec 2026 (CES): "We also need the compare to renewal option" ─────────────────────────────────────────────
    // As on Price a meter: one click picks the supplier the meters are with and opens boxes for the offer's rates, here
    // one row per meter and a group of boxes per term (the incumbent's letter has a price per site and term). A term
    // goes on the sheet as "<Supplier> (Renewal)" right after the mix, with Vs Current under it, once every meter has
    // its rates for that term; every supplier and the mix then get a Vs Renewal row. Typed rates are taken as they are
    // on the letter: no uplift is added. Pasting a block copied from Excel fills the boxes across and down.
    //
    // 19 Dec 2026, later (Zak: "Id like it to automatically select the renewal rates and fill it out automatically to
    // the 1/2/3 year rates from the NHH multisite, but also have the small option to fill out [by hand]"): the boxes
    // fill themselves from the price run. The desk prices the supplier a meter is with at its start date from that
    // supplier's RENEWAL book (the sale-type gate in priceEntry), so its quote in the run IS its renewal price: the
    // "Eon Next (Renewal)" figures on CES's hand-made Insight sheet are exactly the generator's E.ON Next figures, on
    // every meter and term. Only a renewal is filled (a meter with someone else has no renewal from this supplier). A
    // filled box is tinted; one typed or pasted over holds the letter's figure, and a later run never overwrites it.
    // "Type them in instead" empties the filled boxes; "Fill in the X renewal prices" brings them back.
    var REN_LABEL = { u: 'Unit', d: 'Day', nt: 'Night', ew: 'Ev/Wkend', sc: 'SC' };
    var REN_TITLE = { u: 'unit rate (p/kWh)', d: 'day rate (p/kWh)', nt: 'night rate (p/kWh)', ew: 'evening / weekend rate (p/kWh)', sc: 'standing charge (p/day)' };
    /** The boxes a meter's offer needs: one per register ('u' for a one-rate meter or gas), then the standing charge. */
    var renFields = function (e) {
      if (e.fuel === 'gas') return ['u', 'sc'];
      var map = { total: 'u', day: 'd', night: 'nt', ew: 'ew' };
      return (REGS[e.rs] || ['total']).map(function (r) { return map[r]; }).concat(['sc']);
    };
    /** A rate as people type it ("26,8", "26.8p", " 26.8 "): a number, null when empty, undefined when not a figure. */
    var parseRate = function (v) {
      var t = String(v == null ? '' : v).replace(/\s+/g, '').replace(/p$/i, '').replace(',', '.');
      if (t === '') return null;
      if (!/^\d*\.?\d+$/.test(t)) return undefined;
      var n = Number(t);
      return isFinite(n) ? n : undefined;
    };
    /** One meter's offer at one term: { u | d, nt, ew, sc } as numbers, or null while a box it needs is empty or wrong. */
    var renOffer = function (e, months, ren) {
      ren = ren || S.ren;
      var R = ren && ren.rows[e.id] && ren.rows[e.id][months];
      if (!R) return null;
      var need = renFields(e), out = {};
      for (var i = 0; i < need.length; i++) {
        var v = parseRate(R[need[i]]);
        if (v == null) return null;
        out[need[i]] = v;
      }
      return out;
    };
    var renTitle = function (ren) {
      ren = ren || S.ren;
      var who = canonSupplier(ren && ren.supplier) || 'Current supplier';
      return who + ' (Renewal)';
    };
    var renKeyOf = function (ren) { var nm = ren && String(ren.supplier || '').trim(); return nm ? D.supplierKeyOf(nm) || null : null; };
    var renBoxKey = function (id, t, f) { return id + '|' + t + '|' + f; };
    var fmtRate = function (v) { return String(Number(Number(v).toFixed(6))); };
    /**
     * What a meter's renewal boxes show for one quote: the rates the sheet prints in its columns, so the offer adds up
     * to exactly the quote; a register the columns leave blank (no consumption on it) takes the quote's own rate.
     */
    var fieldsFromQuote = function (e, q, layout) {
      var c = (layout === 'three' ? q.cols3 : q.cols) || q.cols || q.cols3 || {}, g = q.regs || {};
      var pick = function () {
        for (var i = 0; i < arguments.length; i++) { var v = arguments[i]; if (v != null && isFinite(v)) return Number(v); }
        return null;
      };
      var out = {};
      renFields(e).forEach(function (f) {
        out[f] = f === 'sc' ? pick(q.sc)
               : f === 'u' ? pick(c.day, c.night, c.ew, g.u, g.d)
               : f === 'd' ? pick(c.day, g.d, g.u)
               : f === 'nt' ? pick(c.night, g.nt, g.u, c.day)
               : pick(c.ew, g.ew, g.d, g.u, c.day);
      });
      return out;
    };
    /**
     * Fill a fuel's offer from its run: every box not typed into takes the offer supplier's quote for that meter and
     * term, when that supplier is who the meter is with at its start date (the desk asked its renewal book for it).
     * What cannot be filled is noted per meter for the line under the grid: 'not' (with someone else), or the terms
     * the supplier has no renewal price for.
     */
    var fillFromBook = function (fuel) {
      var R = S.rens[fuel];
      if (!R || !R.auto) return;
      var run = S.runs[fuel], key = renKeyOf(R), layout = run ? layoutFor(fuel) : (fuel === 'gas' ? 'gas' : 'electricity'), why = {};
      S.basket.forEach(function (e) {
        if (e.fuel !== fuel || !e.ready) return;
        var res = run && run.results[e.id], priced = !!(res && !res.err);
        var mine = !!key && D.supplierKeyOf(e.incumbent || '') === key;
        var row = (R.rows[e.id] = R.rows[e.id] || {});
        S.terms.forEach(function (t) {
          var V = (row[t] = row[t] || {});
          var q = mine && priced ? supplierBest(res.best, key, t) : null;
          var vals = q ? fieldsFromQuote(e, q, layout) : null;
          if (key && priced && !q) {
            var w = (why[e.id] = why[e.id] || []);
            if (!mine) { if (w.indexOf('not') < 0) w.push('not'); } else w.push(t);
          }
          renFields(e).forEach(function (f) {
            if (R.typed[renBoxKey(e.id, t, f)]) return;
            V[f] = vals && vals[f] != null ? fmtRate(vals[f]) : '';
          });
        });
      });
      R.why = why;
    };
    // the supplier most of the meters on screen are with: whose renewal letter it usually is
    var incumbentOfList = function () {
      var n = {}, best = '', top = 0;
      quotable().forEach(function (e) {
        var k = canonSupplier((e.current && e.current.supplier) || e.incumbent || '');
        if (!k) return;
        n[k] = (n[k] || 0) + 1;
        if (n[k] > top) { top = n[k]; best = k; }
      });
      return best;
    };
    // the grid's columns: one group per term, each the boxes any meter on the list needs, in this order
    var renSlots = function (list) {
      if (S.fuel === 'gas') return ['u', 'sc'];
      var want = { d: 0, nt: 0, ew: 0 };
      list.forEach(function (e) { renFields(e).forEach(function (f) { if (f === 'u' || f === 'd') want.d = 1; else if (f !== 'sc') want[f] = 1; }); });
      return ['d', 'nt', 'ew'].filter(function (f) { return want[f]; }).concat(['sc']);
    };
    // the box a meter fills in a slot: a one-rate meter's rate sits in the first column
    var renFieldAt = function (e, slot) {
      var f = renFields(e);
      if (slot === 'd') return f.indexOf('d') >= 0 ? 'd' : (f.indexOf('u') >= 0 ? 'u' : null);
      return f.indexOf(slot) >= 0 ? slot : null;
    };
    var renStatus = function () {
      var p = S.run && !S.run.stale ? plan(S.fuel) : null;
      return S.terms.map(function (t) {
        var list = quotable(), have = list.filter(function (e) { return renOffer(e, t); }).length;
        var rt = p && p.ren && p.ren.terms[t];
        if (list.length && have === list.length) {
          return '<span class="pill p-ok">' + t + ' months: every meter' + (rt && rt.total != null ? ', ' + money(rt.total) + ' a year' : '') + '</span>';
        }
        return '<span class="pill ' + (have ? 'p-warn' : 'p-mute') + '">' + t + ' months: ' + have + ' of ' + list.length + ' meters'
          + (have ? ' (the rest show No price)' : '') + '</span>';
      }).join('');
    };
    var paintRenStatus = function () { var el = $('msRenStatus'); if (el) el.innerHTML = renStatus(); };
    var bookTitle = function () { return 'From the ' + (canonSupplier(S.ren && S.ren.supplier) || 'supplier\'s') + ' renewal price in the price run'; };
    // the line under the supplier box: where the figures come from, and the small switch between filled and typed
    var renHowHtml = function () {
      var R = S.ren; if (!R) return '';
      var who = canonSupplier(R.supplier) || '', name = String(R.supplier || '').trim(), key = renKeyOf(R);
      if (!R.auto) {
        return '<span class="ms-small">Type the letter\'s rates in, or paste them from Excel. No uplift is added.</span>'
          + (key ? '<button type="button" class="ms-linkbtn" id="msRenAuto">Fill in the ' + esc(who) + ' renewal prices</button>' : '');
      }
      var filled = 0;
      quotable().forEach(function (e) {
        var row = R.rows[e.id] || {};
        S.terms.forEach(function (t) { var V = row[t] || {}; renFields(e).forEach(function (f) { if (!R.typed[renBoxKey(e.id, t, f)] && V[f] != null && String(V[f]) !== '') filled++; }); });
      });
      var txt = !name ? 'Put in who sent the renewal and their renewal prices fill in from the price run, or type the rates in.'
              : !key ? 'No supplier the desk prices is called "' + esc(name) + '", so nothing can fill in: type the rates in.'
              : !S.run ? 'Price the meters and the ' + esc(who) + ' renewal prices fill in here.'
              : !filled ? 'No ' + esc(who) + ' renewal prices to fill in (the note under the boxes says why): type the letter\'s rates in.'
              : 'Filled in with the ' + esc(who) + ' renewal prices from the price run (the tinted boxes). Type or paste over any box to use the letter\'s figure.';
      return '<span class="ms-small">' + txt + '</span><button type="button" class="ms-linkbtn" id="msRenManual">Type them in instead</button>';
    };
    // under the grid: the meters the run could not fill, and why
    var renWhyHtml = function () {
      var R = S.ren; if (!R || !R.auto || !R.why) return '';
      var who = esc(canonSupplier(R.supplier) || 'The supplier'), notWith = [], noPrice = [];
      quotable().forEach(function (e) {
        var w = R.why[e.id]; if (!w || !w.length) return;
        if (w.indexOf('not') >= 0) notWith.push('<span class="mono">' + esc(e.mpan) + '</span> (' + esc(canonSupplier(e.incumbent) || 'no supplier on record') + ')');
        else noPrice.push('<span class="mono">' + esc(e.mpan) + '</span> (' + w.join(', ') + ' months)');
      });
      var out = [];
      if (notWith.length) out.push('Not with ' + who + ' at the start date, so there is no renewal from them to fill in: ' + notWith.join(', ') + '.');
      if (noPrice.length) out.push(who + ' has no renewal price in the books for ' + noPrice.join(', ') + '. Type the letter\'s rates in for those.');
      return out.length ? '<div class="note warn ms-why">' + out.join('<br>') + '</div>' : '';
    };
    var paintRen = function () {
      var box = $('msRen'); if (!box) return;
      if (!S.ren) {
        box.innerHTML = '<div class="ms-bar"><button type="button" class="act ghost sm" id="msRenStart">Compare to renewal offer</button>'
          + '<span class="ms-small">For a renewal letter: the offer goes on the sheet next to the mix, and every supplier is measured against it (Vs Renewal).</span></div>';
        return;
      }
      fillFromBook(S.fuel);                // fills only while the offer is in its filled-in mode
      // the cursor stays where it was when the panel is drawn again (a run coming back, a meter added)
      var act = document.activeElement, foc = null;
      if (act && box.contains(act)) foc = act.dataset && act.dataset.ren ? '#msRen input[data-ren="' + act.dataset.ren + '"]'
                                          : act.id ? '#' + act.id : act.classList.contains('ms-ren') ? '#msRen .ms-ren' : null;
      var list = quotable(), slots = renSlots(list), terms = S.terms.slice();
      var head = '<div class="ms-ren-head"><div><b>Renewal offer</b></div>'
        + '<button type="button" class="act ghost sm" id="msRenStop">Stop comparing</button></div>'
        + '<div class="ms-bar"><label for="msRenWho" style="margin:0">Renewal offer from</label>'
        + '<input id="msRenWho" class="ms-who" type="text" autocomplete="off" value="' + esc(S.ren.supplier || '') + '" placeholder="who sent the renewal">'
        + '<span class="ms-small">On the sheet as <b id="msRenName">' + esc(renTitle()) + '</b></span></div>'
        + '<div class="ms-how" id="msRenHow">' + renHowHtml() + '</div>';
      var done = function (inner) {
        box.innerHTML = '<div class="ms-ren" tabindex="-1">' + head + inner + '</div>';
        if (foc) { var el = host.querySelector(foc); if (el) el.focus(); }
      };
      if (!list.length) return done('<div class="ms-small" style="margin-top:8px">Add the meters first: a row per meter appears here.</div>');
      if (!terms.length) return done('<div class="ms-small" style="margin-top:8px">Tick a term above.</div>');
      var th1 = '<th rowspan="2">Meter</th>' + terms.map(function (t) {
        return '<th class="ms-term" colspan="' + slots.length + '">' + t + ' months</th>';
      }).join('');
      var th2 = terms.map(function () {
        return slots.map(function (f, i) { return '<th class="' + (i === 0 ? 'ms-t0' : '') + '">' + REN_LABEL[f] + '</th>'; }).join('');
      }).join('');
      var tip = esc(bookTitle());
      var body = list.map(function (e, r) {
        var R = (S.ren.rows[e.id] = S.ren.rows[e.id] || {});
        var cells = [];
        terms.forEach(function (t, ti) {
          var V = R[t] || {};
          slots.forEach(function (slot, si) {
            var f = renFieldAt(e, slot), c = ti * slots.length + si, cls = si === 0 ? ' class="ms-t0"' : '';
            if (!f) { cells.push('<td' + (si === 0 ? ' class="ms-t0 ms-na"' : ' class="ms-na"') + '>—</td>'); return; }
            var bad = parseRate(V[f]) === undefined, key = renBoxKey(e.id, t, f);
            var book = !S.ren.typed[key] && V[f] != null && String(V[f]) !== '';
            cells.push('<td' + cls + '><input class="ms-r' + (bad ? ' bad-num' : '') + (book ? ' ms-book' : '') + '" inputmode="decimal" autocomplete="off" data-ren="' + key + '"'
              + ' data-r="' + r + '" data-c="' + c + '" value="' + esc(V[f] == null ? '' : V[f]) + '" placeholder="—"' + (book ? ' title="' + tip + '"' : '')
              + ' aria-label="Renewal ' + REN_TITLE[f] + ', ' + t + ' months, ' + esc(e.mpan) + '"></td>');
          });
        });
        return '<tr><td class="ms-meter"><span class="mono">' + esc(e.mpan) + '</span><div class="ms-small">'
          + esc(e.site) + '</div></td>' + cells.join('') + '</tr>';
      }).join('');
      done('<div class="scroll"><table><thead><tr>' + th1 + '</tr><tr>' + th2 + '</tr></thead><tbody>' + body + '</tbody></table></div>'
        + '<div class="ms-ren-status" id="msRenStatus">' + renStatus() + '</div><div id="msRenWhy">' + renWhyHtml() + '</div>');
    };
    // the boxes, the line under the supplier box and the note brought up to date where they are, without drawing the
    // panel again (the supplier box is being typed in)
    var refreshRenBoxes = function () {
      if (!S.ren) return;
      fillFromBook(S.fuel);                // fills only while the offer is in its filled-in mode
      var tip = bookTitle();
      host.querySelectorAll('#msRen input[data-ren]').forEach(function (el) {
        var k = el.dataset.ren.split('|'), V = (S.ren.rows[k[0]] || {})[k[1]] || {}, v = V[k[2]] == null ? '' : String(V[k[2]]);
        var book = !S.ren.typed[el.dataset.ren] && v !== '';
        if (el.value !== v) el.value = v;
        el.classList.toggle('ms-book', book);
        el.classList.toggle('bad-num', parseRate(v) === undefined);
        if (book) el.title = tip; else el.removeAttribute('title');
      });
      var how = $('msRenHow'); if (how) how.innerHTML = renHowHtml();
      var why = $('msRenWhy'); if (why) why.innerHTML = renWhyHtml();
      paintRenStatus();
    };
    // one box typed into: kept as typed (a figure that is not one is shown red and left out)
    var setRen = function (el) {
      var k = String(el.dataset.ren || '').split('|');
      if (k.length !== 3 || !S.ren) return;
      var row = (S.ren.rows[k[0]] = S.ren.rows[k[0]] || {}), t = (row[k[1]] = row[k[1]] || {});
      t[k[2]] = el.value;
      // typed (or pasted) over: the letter's figure from now on, never filled over by a later run
      S.ren.typed[el.dataset.ren] = true;
      el.classList.remove('ms-book'); el.removeAttribute('title');
      el.classList.toggle('bad-num', parseRate(el.value) === undefined);
    };
    $('msRen').addEventListener('click', function (ev) {
      var b = ev.target.closest('button'); if (!b) return;
      if (b.id === 'msRenStart') {
        S.ren = { supplier: incumbentOfList(), rows: {}, typed: {}, auto: true, why: null };
        paintRen(); paintResults();
        // the cursor to the first box when it is empty (to type the letter in); when it is filled, to the panel, so a
        // stray key press cannot change a figure
        var first = host.querySelector('#msRen input[data-ren]'), pnl = host.querySelector('#msRen .ms-ren');
        if (first && first.value === '') first.focus(); else if (pnl) pnl.focus();
      }
      if (b.id === 'msRenManual' && S.ren) {
        // "the small option to fill out" by hand: the filled boxes empty, the typed ones stay
        S.ren.auto = false; S.ren.why = null;
        Object.keys(S.ren.rows).forEach(function (id) {
          Object.keys(S.ren.rows[id]).forEach(function (t) {
            var V = S.ren.rows[id][t];
            Object.keys(V).forEach(function (f) { if (!S.ren.typed[renBoxKey(id, t, f)]) V[f] = ''; });
          });
        });
        paintRen(); paintResults();
        var f1 = host.querySelector('#msRen input[data-ren]'); if (f1) f1.focus();
      }
      if (b.id === 'msRenAuto' && S.ren) {
        S.ren.auto = true;
        paintRen(); paintResults();
        var mb = $('msRenManual'); if (mb) mb.focus();
      }
      if (b.id === 'msRenStop') {
        S.ren = null;
        paintRen(); paintResults();
        var st = $('msRenStart'); if (st) st.focus();
      }
    });
    $('msRen').addEventListener('input', function (ev) {
      var el = ev.target;
      if (el.id === 'msRenWho' && S.ren) {
        S.ren.supplier = el.value;
        var nm = $('msRenName'); if (nm) nm.textContent = renTitle();
        refreshRenBoxes(); paintResults();
        return;
      }
      if (el.dataset.ren) { setRen(el); paintRenStatus(); paintResults(); }
    });
    // A block pasted from Excel (tabs between cells, a line per row) fills the boxes from the one pasted into, across
    // the grid's columns and down its rows, the way Excel would; a column a meter has no box for is skipped.
    $('msRen').addEventListener('paste', function (ev) {
      var el = ev.target;
      if (!el || !el.dataset || !el.dataset.ren) return;
      var text = (ev.clipboardData || window.clipboardData).getData('text') || '';
      if (!/[\t\n]/.test(text.replace(/\r?\n$/, ''))) return;            // one value: the box takes it as typed
      ev.preventDefault();
      var lines = text.replace(/\r/g, '').split('\n');
      if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
      var r0 = Number(el.dataset.r), c0 = Number(el.dataset.c), filled = 0;
      lines.forEach(function (line, dr) {
        line.split('\t').forEach(function (v, dc) {
          var box = host.querySelector('#msRen input[data-r="' + (r0 + dr) + '"][data-c="' + (c0 + dc) + '"]');
          if (!box) return;
          box.value = String(v).trim();
          setRen(box); filled++;
        });
      });
      paintRenStatus(); paintResults();
    });
    var paintPriceBtn = function () {
      var n = quotable().length;
      $('msPrice').textContent = n ? 'Price ' + n + ' meter' + (n === 1 ? '' : 's') : 'Price the meters';
      $('msPrice').disabled = !n || S.busy;
    };

    // ── pricing ─────────────────────────────────────────────────────────────────────────────
    $('msPrice').addEventListener('click', function () {
      var list = quotable(), prog = $('msProg'), gen = S.gen, fuel = S.fuel;
      var uplift = Number(String(S.uplift || 0).trim().replace(',', '.'));
      if (!isFinite(uplift) || uplift < 0 || uplift > 10) { prog.textContent = 'The uplift is in pence per kWh, between 0 and 10.'; return; }
      if (!S.terms.length) { prog.textContent = 'Tick at least one term.'; return; }
      var today = londonToday();
      var bad = list.filter(function (e) { return !e.start || e.start < today; });
      if (bad.length) { prog.textContent = 'A start date is missing or in the past on ' + bad.map(function (e) { return e.mpan; }).join(', ') + '.'; return; }
      var noKwh = list.filter(function (e) { return !(kwhOf(e).total > 0); });
      if (noKwh.length) { prog.textContent = 'No consumption on ' + noKwh.map(function (e) { return e.mpan; }).join(', ') + '.'; return; }
      S.busy = true; paintPriceBtn();
      var terms = S.terms.slice(), done = 0, ctx = { uplift: uplift, supplierKeyOf: D.supplierKeyOf, normRegs: D.normRegs, energyCost: D.energyCost };
      var results = {};
      prog.textContent = 'Priced 0 of ' + list.length + '…';
      var queue = list.slice();
      var worker = function () {
        if (gen !== S.gen) return Promise.resolve();      // 17 Dec 2026: Reset: the rest is not asked, nothing is drawn
        var e = queue.shift();
        if (!e) return Promise.resolve();
        var a = e.attrs || {}, k = kwhOf(e);
        var P = { fuel: e.fuel, terms: terms, aq: k.total, start: e.start, uplift: uplift, mpan: e.mpan || null, postcode: e.postcode || null };
        if (e.fuel === 'electricity') Object.assign(P, { dno: a.dno_id || String(e.mpan).slice(0, 2) || null,
          profile_class: a.profile_class == null ? null : String(a.profile_class), rate_structure: e.rs || null,
          tcr_band: a.tcr_band || null, ssc: a.ssc || null });
        else Object.assign(P, { ldz: a.ldz || null, exit_zone: a.exit_zone || null, dno: a.dno_id || null });
        return D.q(D.sb.rpc('pricing_match_rates', { p: P }), 'match rates').then(function (MATCH) {
          var r = priceEntry(e, (MATCH && MATCH.rows) || [], ctx);
          results[e.id] = { best: r.best, k: r.k, misfit: r.misfit, missing: (MATCH && MATCH.missing) || [], zone: (MATCH && MATCH.zone) || {},
                            dropped: (MATCH && MATCH.dropped) || [], err: null };
        }).catch(function (err) {
          results[e.id] = { best: {}, k: kwhOf(e), err: err.message || String(err), missing: [], dropped: [] };
        }).then(function () {
          if (gen !== S.gen) return;
          done += 1; prog.textContent = 'Priced ' + done + ' of ' + list.length + '…';
          return worker();
        });
      };
      Promise.all([worker(), worker(), worker(), worker()]).then(function () {
        if (gen !== S.gen) return;
        // the run is kept for the fuel that was priced, whichever is on screen when it comes back
        S.runs[fuel] = { at: new Date(), results: results, ids: list.map(function (e) { return e.id; }), terms: terms, uplift: uplift, stale: false };
        S.busy = false; paintPriceBtn();
        var errs = list.filter(function (e) { return results[e.id].err; }).length;
        prog.textContent = 'Priced ' + (list.length - errs) + ' of ' + list.length + (errs ? ' (' + errs + ' failed: see the results)' : '') + '.';
        // 19 Dec 2026: an open renewal offer in its filled-in mode fills (or refreshes) its boxes from this run
        fillFromBook(fuel);
        paintResults();
        if (fuel === S.fuel) paintRen();
      });
    });

    // ── results: what each fuel's sheet will hold ──────────────────────────────────────────────
    var fuelEntries = function (fuel) {
      var run = S.runs[fuel];
      if (!run) return [];
      var ctx = { normRegs: D.normRegs, energyCost: D.energyCost };
      return run.ids.map(byId).filter(function (e) { return e && e.fuel === fuel && e.include && !e.blocked && run.results[e.id] && !run.results[e.id].err; })
        .map(function (e) { return { e: e, mpan: e.mpan, result: run.results[e.id], cur: currentOf(e, ctx) }; });
    };
    // which sheet a fuel's run goes on (also what the renewal boxes are filled from): see plan()
    var layoutFor = function (fuel, list) {
      if (fuel === 'gas') return 'gas';
      list = list || fuelEntries(fuel);
      var ew = list.some(function (x) { return EW_TYPES[x.e.rs]; });
      var needs3 = list.some(function (x) { return Object.keys(x.result.best).some(function (b) { return !x.result.best[b].cols; }); });
      return ew || needs3 ? 'three' : 'electricity';
    };
    /**
     * What a fuel's workbook will hold. Electricity goes on CES's 3-rate sheet when any meter on it is evening /
     * weekend (CES, 15 Dec 2026), otherwise on the NHH sheet; a price is on the sheet only when that sheet's columns
     * add up to what the desk charged.
     */
    var plan = function (fuel) {
      var list = fuelEntries(fuel);
      if (!list.length) return null;
      var ewMeters = fuel === 'gas' ? [] : list.filter(function (x) { return EW_TYPES[x.e.rs]; });
      var layout = layoutFor(fuel, list);
      var colKey = layout === 'three' ? 'cols3' : 'cols';
      var shown = list.map(function (x) {
        var best = {};
        Object.keys(x.result.best).forEach(function (b) { if (x.result.best[b][colKey]) best[b] = x.result.best[b]; });
        return { e: x.e, mpan: x.mpan, cur: x.cur, result: Object.assign({}, x.result, { best: best }) };
      });
      var run = S.runs[fuel];
      var terms = assemble(shown, run.terms, { threshold: S.threshold, off: S.off });
      // 19 Dec 2026: the renewal offer, term by term. 16:33 (Zak: "ensure we can generate the (vs renewal) pricesheet,
      // even without filling out every small renewal quote"): on the sheet with whatever is filled in, as the engine
      // draws it (a meter without the offer's rates is "No price", every comparison with it like for like)
      var ren = null, R0 = S.rens[fuel];
      if (R0) {
        var ctx2 = { normRegs: D.normRegs, energyCost: D.energyCost };
        ren = { name: renTitle(R0), who: canonSupplier(R0.supplier) || 'the supplier', terms: {}, auto: !!R0.auto };
        run.terms.forEach(function (t) {
          var rows = shown.map(function (x) {
            var rates = renOffer(x.e, t, R0);
            if (!rates) return null;
            var c = contractOf(x.e, rates, ctx2);
            return c.annual != null && c[colKey] ? c : null;
          });
          var have = rows.filter(Boolean).length, complete = have === shown.length, typed = 0, boxes = 0;
          shown.forEach(function (x) {
            renFields(x.e).forEach(function (f) { boxes++; if (R0.typed && R0.typed[renBoxKey(x.e.id, t, f)]) typed++; });
          });
          ren.terms[t] = { rows: rows, have: have, complete: complete, typed: typed, boxes: boxes,
                           total: have ? rows.reduce(function (a, c) { return c ? a + c.annual : a; }, 0) : null };
        });
        // the block is on every term of the sheet once the offer has a price at any of them (fillMultisite's own rule;
        // the sheet's terms are the ones a supplier is on)
        ren.onSheet = terms.some(function (t) { var r = ren.terms[t.months]; return t.included.length && r && r.have > 0; });
      }
      var curTotal = shown.reduce(function (a, x) { return x.cur.annual == null ? a : a + x.cur.annual; }, 0);
      // the cheapest supplier mix, as the sheet has it: per meter the cheapest supplier on that term's sheet
      terms.forEach(function (t) {
        var picks = shown.map(function (x, i) {
          var best = null;
          t.included.forEach(function (s) { var q = s.rows[i]; if (q && (!best || q.annual < best.annual - 1e-9)) best = { key: s.key, annual: q.annual }; });
          return best;
        });
        var got = picks.filter(Boolean), keys = [];
        got.forEach(function (pk) { if (keys.indexOf(pk.key) < 0) keys.push(pk.key); });
        var curSame = 0, curKnown = true;
        picks.forEach(function (pk, i) { if (!pk) return; var c = shown[i].cur; if (c && c.annual != null) curSame += c.annual; else curKnown = false; });
        var total = got.reduce(function (a, pk) { return a + pk.annual; }, 0);
        t.mix = got.length && LAYOUTS[layout].mix ? { picks: picks, keys: keys, covered: got.length, total: total, vsCurrent: curKnown ? total - curSame : null } : null;
        var rt = ren && ren.onSheet ? ren.terms[t.months] : null;
        t.ren = rt || null;
        if (t.ren && t.ren.have) {
          // compared like for like, as on the sheet: on the meters both priced (each line against the offer where it
          // has a price, the offer against what they pay now where it has one)
          var vsRen = function (rows) {
            var a = 0, b = 0, n = 0;
            rows.forEach(function (q, i) { var r = t.ren.rows[i]; if (q && r) { a += q.annual; b += r.annual; n++; } });
            return n ? a - b : null;                  // no meter both priced: nothing to compare (the sheet says No price)
          };
          t.included.concat(t.left).forEach(function (s) { s.vsRenewal = vsRen(s.rows); });
          if (t.mix) t.mix.vsRenewal = vsRen(t.mix.picks);
          var curRen = 0, curRenKnown = true;
          t.ren.rows.forEach(function (r, i) { if (!r) return; var c = shown[i].cur; if (c && c.annual != null) curRen += c.annual; else curRenKnown = false; });
          t.ren.vsCurrent = curRenKnown ? t.ren.total - curRen : null;
          // 19 Dec 2026: an offer that is its supplier's own quote (the boxes filled from the run) is that supplier's
          // block already: it goes on the sheet once, as the renewal, as on CES's hand-made Insight sheet. Since 16:33
          // that holds for an offer on some of the meters too, when the supplier priced the same meters at the same
          // prices. The mix was picked above with that supplier in, so the mix does not change.
          var rk = renKeyOf(R0);
          t.included.concat(t.left).forEach(function (s) {
            if (!rk || supOf(s.key) !== rk) return;
            if (s.rows.every(function (q, i) { var r = t.ren.rows[i]; return q && r ? Math.abs(q.annual - r.annual) < 0.005 : !q && !r; })) s.isRenewal = true;
          });
        } else if (t.ren) t.ren.vsCurrent = null;
      });
      return { fuel: fuel, layout: layout, ewMeters: ewMeters, list: shown, terms: terms, ren: ren };
    };
    /**
     * 20 Dec 2026 (Zak: generate TotalEnergies' and UGP's matrix contracts): a supplier whose contract form takes several
     * sites (TotalEnergies 10, UGP 16) gets a Contract button on its row, for the meters it priced at that term. Refused,
     * with the reason on the page, when its form cannot hold that many sites or the prices are out of date.
     */
    var contractBtn = function (fuel, months, s) {
      var f = D.contractFormFor ? D.contractFormFor(supOf(s.key), fuel) : null;
      // only the forms made for several sites (TotalEnergies, UGP); a one-meter form (British Gas, EDF) is filled from
      // Price a meter, where the meter's top line comes in its parts
      if (!f || !f.maxSites || !s.covered || !D.openContract) return '';
      var max = f.maxSites, over = s.covered > max, stale = !!(S.run && S.run.stale);
      return ' <button type="button" class="act ghost sm" data-contract="' + esc(fuel + '|' + months + '|' + s.key) + '"' + (over || stale ? ' disabled' : '')
        + ' aria-label="Fill ' + esc(supName(s.key)) + '\'s contract for the ' + s.covered + ' meter' + (s.covered === 1 ? '' : 's') + ' it priced at ' + months + ' months">Contract</button>'
        + (over ? '<div class="ms-small" style="color:var(--fail)">The ' + esc(D.supplierName(supOf(s.key))) + ' form holds ' + max + ' sites; this has '
                  + s.covered + '. Untick meters to make two contracts.</div>' : '');
    };
    /** The meters a supplier priced at a term, as Contract forms wants them (see buildMultiContractData). */
    var openContractFor = function (spec) {
      var parts = String(spec).split('|'), fuel = parts[0], months = Number(parts[1]), key = parts.slice(2).join('|');
      var p = plan(fuel), run = S.runs[fuel];
      if (!p || !run) return;
      var t = p.terms.filter(function (x) { return x.months === months; })[0];
      var s = t && t.included.concat(t.left).filter(function (x) { return x.key === key; })[0];
      if (!s) return;
      var sites = [];
      p.list.forEach(function (x, i) {
        var q = s.rows[i];
        if (!q) return;
        var e = x.e, m = e.meter || e.crm || {}, a = e.attrs || {};
        sites.push({ mpan: e.mpan, site: e.site, address: m.site_address || m.address_1 || '', site_name: m.site_name || '', postcode: e.postcode || '',
                     top: e.top || '', profile_class: a.profile_class, ssc: a.ssc, llfc: m.llfc || a.llfc,
                     start: e.start, kwh: x.result.k, regs: q.regs, sc: q.sc, product: q.product });
      });
      D.openContract({ fuel: fuel, supplier_key: supOf(key), line: lineOf(key), term_months: months, uplift: run.uplift,
                       customer: ($('msCust').value || '').trim() || (p.list[0] && p.list[0].e.customerName) || '',
                       sites: sites, missing: s.missing.slice() });
    };
    var paintResults = function () {
      var card = $('msResCard'), out = $('msResults');
      if (!S.run) { card.classList.add('hide'); return; }
      card.classList.remove('hide');
      var parts = [];
      if (S.run.stale) parts.push('<div class="note warn">Something that changes the prices (a start date, a consumption, a meter type, the terms or the uplift) '
        + 'has changed since these were priced. Price the meters again before downloading.</div>');
      var failed = S.run.ids.map(byId).filter(function (e) { return e && S.run.results[e.id] && S.run.results[e.id].err; });
      if (failed.length) parts.push('<div class="note bad">Not priced: ' + failed.map(function (e) { return esc(e.mpan) + ' (' + esc(S.run.results[e.id].err) + ')'; }).join('; ') + '</div>');
      [S.fuel].forEach(function (fuel) {
        var p = plan(fuel);
        if (!p) return;
        var kwh = p.list.reduce(function (a, x) { return a + x.result.k.total; }, 0);
        var L = LAYOUTS[p.layout];
        var html = '<div class="ms-fuel"><div class="ms-bar" style="justify-content:space-between"><div><b>' + (fuel === 'gas' ? 'Gas' : 'NHH electricity') + '</b> '
          + '<span class="ms-small">' + p.list.length + ' meter' + (p.list.length === 1 ? '' : 's') + ', ' + Math.round(kwh).toLocaleString('en-GB') + ' kWh a year. '
          + 'Sheet: ' + esc(L.title) + (p.layout === 'three' && p.ewMeters.length ? ' (evening / weekend: ' + p.ewMeters.map(function (x) { return esc(x.mpan); }).join(', ') + ')' : '') + '</span></div>'
          + '<div class="ms-dl"><button class="act" data-dl="' + fuel + '"' + (S.run.stale ? ' disabled' : '') + '>Download the ' + (fuel === 'gas' ? 'gas' : p.layout === 'three' ? '3-rate' : 'NHH') + ' multisite (.xlsx)</button>'
          + '<span class="ms-small" data-dlmsg="' + fuel + '"></span></div></div>';
        var curTotal = p.list.reduce(function (a, x) { return x.cur.annual == null ? a : a + x.cur.annual; }, 0);
        var curMissing = p.list.filter(function (x) { return x.cur.annual == null; }).length;
        html += '<div class="ms-small">Current contracts cost ' + money(curTotal) + ' a year on this consumption'
          + (curMissing ? ', with ' + curMissing + ' meter' + (curMissing === 1 ? '' : 's') + ' missing their current rates (Vs Current is short by those)' : '') + '.</div>';
        p.terms.forEach(function (t) {
          // 19 Dec 2026: the renewal offer and the mix as the sheet has them (the offer first), and Vs renewal when the
          // offer has a price at this term
          var vr = !!(t.ren && t.ren.have), cols = vr ? 7 : 6;
          html += '<table><thead><tr><th>' + t.months + ' months</th><th class="num">Meters priced</th><th class="num">Total a year</th><th class="num">Vs current</th>'
            + (vr ? '<th class="num">Vs renewal</th>' : '') + '<th>Product</th><th></th></tr></thead><tbody>';
          if (t.ren) {
            var rMiss = p.list.length - t.ren.have;
            html += '<tr class="ms-renrow"><td class="ms-sup"><b>' + esc(p.ren.name) + '</b></td><td class="num">' + t.ren.have + ' / ' + p.list.length + '</td>'
              + '<td class="num"><b>' + (t.ren.have ? money(t.ren.total) : 'No price') + '</b></td><td class="num">' + signed(t.ren.vsCurrent) + '</td>'
              + (vr ? '<td class="num ms-small">the offer</td>' : '')
              + '<td class="ms-small">' + (!t.ren.have ? 'No renewal rates at ' + t.months + ' months'
                : !p.ren.auto || t.ren.typed >= t.ren.boxes ? 'Renewal offer, as typed'
                : t.ren.typed === 0 ? 'Filled in with the ' + esc(p.ren.who) + ' renewal prices'
                : 'Filled in, ' + t.ren.typed + ' figure' + (t.ren.typed === 1 ? '' : 's') + ' typed') + '</td>'
              + '<td><span class="pill p-ren">RENEWAL OFFER</span>'
              + (rMiss && t.ren.have ? ' <span class="pill p-warn" title="These show No price in its block, and it is compared on the other meters only">'
                + rMiss + ' without its rates</span>' : '') + '</td></tr>';
          }
          if (t.mix) {
            html += '<tr class="ms-mixrow"><td class="ms-sup"><b>Cheapest Supplier Mix</b></td><td class="num">' + t.mix.covered + ' / ' + p.list.length + '</td>'
              + '<td class="num"><b>' + money(t.mix.total) + '</b></td><td class="num">' + signed(t.mix.vsCurrent) + '</td>'
              + (vr ? '<td class="num">' + signed(t.mix.vsRenewal) + '</td>' : '')
              + '<td class="ms-small">' + esc(t.mix.keys.map(supName).join(', ')) + '</td><td><span class="pill p-mix">on the sheet</span></td></tr>';
          }
          if (!t.included.length) html += '<tr><td colspan="' + cols + '" class="ms-small">No supplier prices more than ' + S.threshold + '% of these meters at ' + t.months + ' months.</td></tr>';
          t.included.concat(t.left).forEach(function (s) {
            var prods = Object.keys(s.products);
            var status = s.isRenewal ? '<span class="pill p-ren" title="Its own prices are the renewal offer: one block on the sheet, and the mix can still pick it">on the sheet as the renewal offer</span>'
              : s.state === 'in' ? (s.partial ? '<span class="pill p-warn" title="Not priced: ' + esc(s.missing.join(', ')) + '">on the sheet, ' + (p.list.length - s.covered) + ' without a price</span>' : '<span class="pill p-ok">on the sheet</span>')
              : s.state === 'off' ? '<span class="pill p-mute">not ticked</span>'
              : '<span class="pill p-mute">left out: ' + Math.round(s.pct) + '%, not above ' + S.threshold + '%</span>';
            html += '<tr class="' + (s.state === 'in' ? '' : 'ms-left') + '"><td class="ms-sup">' + logoImg(s.key) + ' ' + esc(supName(s.key)) + (s.stale ? ' <span class="pill p-warn" title="From the last working day\'s book: they reprice daily, so check their portal before contracting">yesterday\'s book</span>' : '') + '</td>'
              + '<td class="num">' + s.covered + ' / ' + p.list.length + '</td><td class="num">' + money(s.total) + '</td>'
              + '<td class="num">' + signed(s.vsCurrent) + '</td>' + (vr ? '<td class="num">' + signed(s.vsRenewal) + '</td>' : '')
              + '<td class="ms-small">' + esc(prods.length > 1 ? prods.map(function (x) { return x + ' (' + s.products[x] + ')'; }).join(', ') : prods[0] || '') + '</td><td>' + status + contractBtn(fuel, t.months, s) + '</td></tr>';
          });
          html += '</tbody></table>';
        });
        if (p.ren && p.ren.onSheet) {
          var short = p.terms.filter(function (t) { return t.included.length && t.ren && !t.ren.complete; });
          if (short.length) html += '<div class="note" style="margin-top:4px">The renewal offer is on the sheet with the rates filled in. '
            + short.map(function (t) { return t.ren.have ? t.months + ' months: ' + (p.list.length - t.ren.have) + (p.list.length - t.ren.have === 1 ? ' meter shows' : ' meters show') + ' No price'
                                                         : t.months + ' months: No price (no rates at that term)'; }).join('; ')
            + '. Vs Renewal is worked out on the meters both have a price for.</div>';
        }
        var notes = [];
        p.list.forEach(function (x) {
          var r = x.result, words = [];
          if (r.missing && r.missing.length) words.push('not held: ' + r.missing.join(', ').replace(/_/g, ' '));
          if (r.misfit) words.push(r.misfit + ' price' + (r.misfit === 1 ? '' : 's') + ' left out because no sheet\'s columns can show them');
          if (!Object.keys(r.best).length) words.push('no supplier priced it');
          if (words.length) notes.push('<b class="mono">' + esc(x.mpan) + '</b>: ' + esc(words.join('; ')));
        });
        if (notes.length) html += '<div class="note" style="margin-top:4px">' + notes.join('<br>') + '</div>';
        parts.push(html + '</div>');
      });
      if (!parts.length) parts.push('<div class="note">Nothing priced yet.</div>');
      out.innerHTML = parts.join('');
      paintRenStatus();
    };
    $('msResults').addEventListener('click', function (ev) {
      var cb = ev.target.closest('button[data-contract]');
      if (cb) { if (!cb.disabled) openContractFor(cb.dataset.contract); return; }
      var b = ev.target.closest('button[data-dl]'); if (!b) return;
      var fuel = b.dataset.dl, msg = host.querySelector('[data-dlmsg="' + fuel + '"]');
      b.disabled = true; msg.textContent = 'Building…';
      download(fuel).then(function (res) {
        msg.textContent = 'Downloaded ' + res.name + '.' + (res.notes.length ? ' ' + res.notes.join(' ') : '');
      }).catch(function (e) { msg.textContent = e.message; })
        .then(function () { b.disabled = !!(S.run && S.run.stale); });
    });

    // ── the workbook ───────────────────────────────────────────────────────────────────────────
    var tplCache = {};
    var getBytes = function (url) {
      return fetch(url, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(url + ': HTTP ' + r.status); return r.arrayBuffer(); })
        .then(function (b) { return new Uint8Array(b); });
    };
    // (19 Dec 2026: the sheet no longer carries supplier logos, so none are fetched; fillMultisite still draws one for
    // a supplier given a logo, should CES want them back.)
    var buildSpec = function (fuel) {
      // 17 Dec 2026: the run and the name read now, so a Reset while the template loads cannot empty the sheet
      var p = plan(fuel), run = S.runs[fuel], customer = ($('msCust').value || '').trim();
      if (!p) return Promise.reject(new Error('Nothing priced for this fuel.'));
      var L = LAYOUTS[p.layout];
      var meters = p.list.map(function (x) {
        var e = x.e, c = x.cur;
        // What they pay now goes on the sheet whole or not at all: a standing charge with no rates beside it made a
        // current "Total Cost" of the standing charge alone, which read as a real (and cheap) figure.
        var costed = c.annual != null;
        if (fuel === 'gas') return { site: e.site, mpan: e.mpan, aq: x.result.k.total, start: e.start,
                                     current: { supplier: e.current.supplier, known: costed, unit: costed && c.cols ? c.cols.day : null, sc: costed ? c.sc : null } };
        if (p.layout === 'three') {
          var k3 = sheetKwh3(x.result.k), c3 = costed ? c.cols3 : null;
          return { site: e.site, start: e.start, mpan: e.mpan, day: k3.day, night: k3.night, ew: k3.ew,
                   current: { supplier: e.current.supplier, known: costed, day: c3 ? c3.day : null, night: c3 ? c3.night : null, ew: c3 ? c3.ew : null, sc: costed ? c.sc : null } };
        }
        var sk = sheetKwh(x.result.k), c2 = costed ? c.cols : null;
        return { mpan: e.mpan, top: e.top, start: e.start, site: e.site, day: sk.day, night: sk.night,
                 current: { supplier: e.current.supplier, known: costed, day: c2 ? c2.day : null, night: c2 ? c2.night : null, sc: costed ? c.sc : null } };
      });
      // 19 Dec 2026 (Zak): "we have to pick a logo or name (has to be size 18 font)": the name, so no logos
      return Promise.resolve().then(function () {
        var terms = p.terms.filter(function (t) { return t.included.length; }).map(function (t) {
          return { months: t.months, suppliers: t.included.map(function (s) {
            return { name: supName(s.key) + (s.partial ? ' (' + s.covered + '/' + p.list.length + ' sites)' : ''), partial: s.partial, logo: null, hidden: !!s.isRenewal,
                     rows: s.rows.map(function (q) {
                       if (!q) return null;
                       if (fuel === 'gas') return { unit: q.cols.day, sc: q.sc };
                       if (p.layout === 'three') return { day: q.cols3.day, night: q.cols3.night, ew: q.cols3.ew, sc: q.sc };
                       return { day: q.cols.day, night: q.cols.night, sc: q.sc };
                     }) };
          }) };
        });
        if (!terms.length) throw new Error('No supplier prices more than ' + S.threshold + '% of the ' + (fuel === 'gas' ? 'gas' : 'NHH') + ' meters at any term.');
        var totalKwh = p.list.reduce(function (a, x) { return a + x.result.k.total; }, 0);
        // the renewal offer, in the sheet's own columns, on every term it has a price at; null for a meter without its
        // rates (the sheet shows No price there; 19 Dec 2026, 16:33)
        var renewal = null;
        if (p.ren) {
          var rt = {};
          terms.forEach(function (t) {
            var r = p.ren.terms[t.months];
            if (!r || !r.have) return;
            rt[t.months] = r.rows.map(function (c) {
              if (!c) return null;
              if (fuel === 'gas') return { unit: c.cols.day, sc: c.sc };
              if (p.layout === 'three') return { day: c.cols3.day, night: c.cols3.night, ew: c.cols3.ew, sc: c.sc };
              return { day: c.cols.day, night: c.cols.night, sc: c.sc };
            });
          });
          if (Object.keys(rt).length) renewal = { name: p.ren.name, terms: rt };
        }
        return { spec: { fuel: fuel, layout: p.layout, customer: customer, uplift: run.uplift, totalKwh: totalKwh, meters: meters, terms: terms, renewal: renewal }, L: L };
      });
    };
    var download = function (fuel) {
      var run = S.runs[fuel];
      if (!run || run.stale) return Promise.reject(new Error('Price the meters again first.'));
      if (!($('msCust').value || '').trim()) return Promise.reject(new Error('Put the customer\'s name in first. It goes on the sheet.'));
      return buildSpec(fuel).then(function (b) {
        // 19 Dec 2026: fetched with the module's version, so a template changed in a release (the 3-rate restyle) is
        // never an older copy from Cloudflare's cache (xlsx and png are cached there; png for 30 days)
        if (!tplCache[b.L.file]) tplCache[b.L.file] = getBytes('/quote-templates/' + b.L.file + '?v=' + VERSION);
        // 19 Dec 2026: the CES banner from the HH price sheet across the top (a sheet is still made without it)
        if (!tplCache.banner) tplCache.banner = getBytes('/quote-templates/ces-banner.png?v=' + VERSION).then(function (by) {
          var sz = pngSize(by);
          return sz && sz.w > 0 && sz.h > 0 ? { bytes: by, w: sz.w, h: sz.h } : null;
        }, function () { tplCache.banner = null; return null; });
        return Promise.all([tplCache[b.L.file], tplCache.banner]).then(function (v) {
          return fillMultisite(v[0], v[1] ? Object.assign({}, b.spec, { banner: v[1] }) : b.spec);
        }).then(function (res) {
          var d = londonToday().split('-').reverse().join('-');
          var name = (b.spec.customer.replace(/[^A-Za-z0-9 ._-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Customer') + ' ' + b.L.label + ' Multisite ' + d + '.xlsx';
          var blob = new Blob([res.bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
          var a = document.createElement('a');
          a.href = URL.createObjectURL(blob); a.download = name;
          document.body.appendChild(a); a.click();
          setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
          return { name: name, notes: res.notes, spec: b.spec };
        });
      });
    };

    // ── Reset (17 Dec 2026, Zak: "so we can just reset at the top if we want to price something else") ──────────
    // Back to how the page opens: no meters, no search, no customer name; the terms, uplift, threshold, Economy 7
    // share and supplier ticks at their defaults; no results. Whatever is still on its way for the old list (a
    // search, a pasted list, a customer's meters, meters being read, a price run) is dropped when it answers.
    var reset = function () {
      S.gen += 1; S.seq += 1;
      Object.assign(S, blank());           // (S.fuel stays: Reset starts the next multisite of the same fuel)
      ['msQ', 'msPaste', 'msAllStart', 'msCust', 'msUplift', 'msThr', 'msE7'].forEach(function (id) {
        var el = $(id);
        if (!el) return;
        el.value = el.defaultValue;
        el.classList.remove('bad-num');
      });
      $('msPasteWrap').open = false;
      $('msPasteMsg').textContent = '';
      $('msFound').innerHTML = '';
      $('msProg').textContent = '';
      paintTerms(); paintSups(); paintBasket(); paintResults(); paintRen();
      loadLive();
      $('msQ').focus();
    };
    $('msReset').addEventListener('click', reset);

    // ── 19 Dec 2026 (Zak): "lets add a filter at the top for NHH and for Gas" ──────────────────────────────────────
    // The page shows one fuel: its found meters, its list, its suppliers, its renewal offer and its results. The other
    // fuel's list and run are kept, and come back when it is chosen again.
    var setFuel = function (f) {
      if (f !== 'electricity' && f !== 'gas') return;
      if (f === S.fuel) return;
      S.fuel = f;
      if (S.searched) paintFound();
      paintBasket(); paintSups(); paintRen(); paintResults(); paintPriceBtn();
      $('msProg').textContent = '';
    };
    $('msFuel').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-fuel]'); if (!b) return;
      setFuel(b.dataset.fuel);
    });

    paintBasket();
    paintRen();
    loadLive();
    return { state: S, addMeters: addMeters, search: search, buildSpec: buildSpec, download: download, plan: plan, reset: reset, setFuel: setFuel,
             addCrmCustomer: function (id, name) { return addCrmCustomer(id, name, { fresh: true }); },
             repaint: function () { paintBasket(); paintResults(); paintRen(); } };
  }

  root.Multisite = {
    VERSION: VERSION, LAYOUTS: LAYOUTS, NO_PRICE: NO_PRICE, isOwner: isOwner,
    fillMultisite: fillMultisite, pngSize: pngSize, mount: mount,
    _test: { unzip: unzip, readPart: readPart, readRows: readRows, colName: colName, colNum: colNum, serial: serial,
             fillCommission: fillCommission, num: num, kwhOf: kwhOf, sheetKwh: sheetKwh, sheetRates: sheetRates,
             sheetEnergy: sheetEnergy, sheetKwh3: sheetKwh3, sheetRates3: sheetRates3, sheetEnergy3: sheetEnergy3,
             priceEntry: priceEntry, currentOf: currentOf, assemble: assemble },
  };
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).Multisite;
}
