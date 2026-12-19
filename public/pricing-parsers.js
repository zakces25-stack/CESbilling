/* ═══════════════════════════════════════════════════════════════════════════════════════
   CES pricing engine — supplier pricebook parsers, browser side.
   ═══════════════════════════════════════════════════════════════════════════════════════

   A port of pricing-engine/parsers.py, which has parsed every one of these files for real.
   Keep the two in step: the Python harness is where a new supplier gets proven, this is
   where the desk actually uses it.

   WHY THIS RUNS IN THE BROWSER, not in an edge function.

   The file is already here. SheetJS is already loaded to read the header. A BG Lite
   electricity book is 162,433 rows and took about 100 seconds of pure parsing in Python;
   an edge function's wall clock would not survive it, and streaming a 10MB xlsx out of
   storage and back only to hand the rows straight back to the same browser is work for its
   own sake. So: parse here, insert the canonical rows in batches, promote in one RPC.

   TWO RULES, both from measured failures.

   UNITS ARE FIXED. standing charge p/day, unit rates p/kWh, capacity p/kVA/month.
   SmartestEnergy publishes in POUNDS — 0.2995 means 29.95 p/kWh — and the database CHECK
   constraints are shaped to catch exactly that: a rate may be null or an explicit 0, but a
   unit rate strictly between 0 and 1 is pounds nobody converted.

   REFUSE, NEVER GUESS. Every normaliser throws on a value it does not recognise, and the
   row is recorded with its reason. None of them fall through to a default, because a wrong
   default here is a wrong price on a three-year contract.
   ═══════════════════════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  const P_KVA_DAY_TO_MONTH = 365 / 12;      // 30.4166..., the house conversion

  const CANON_FIELDS = [
    'supplier_key', 'fuel', 'sale_type', 'term_months', 'product_name', 'product_code',
    'dno_id', 'gsp_group', 'ldz', 'exit_zone', 'profile_class', 'rate_structure',
    'tcr_band', 'ssc', 'voltage_level', 'aq_min', 'aq_max',
    'start_date_min', 'start_date_max', 'sell_days_min', 'sell_days_max',
    'quote_valid_from', 'quote_valid_to',
    'payment_method', 'green', 'amr', 'sc_type',
    'standing_charge_p_day', 'unit_rate_p_kwh', 'day_rate_p_kwh', 'night_rate_p_kwh',
    'eve_weekend_p_kwh', 'offpeak_p_kwh', 'capacity_p_kva_month', 'set_uplift_p_kwh',
  ];

  /** A row-level refusal. Never thrown past the row it belongs to. */
  class Refuse extends Error {}

  // ── Normalisers ──────────────────────────────────────────────────────────────────────

  const key = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, '');

  function normHeader(cols) {
    const parts = cols.map((c) => String(c == null ? '' : c).trim().toLowerCase().replace(/\s+/g, ' '));
    while (parts.length && parts[parts.length - 1] === '') parts.pop();
    return parts.join(' | ');
  }

  /**
   * CSV text -> array of arrays of strings. One pass, no per-cell objects.
   *
   * A CSV never goes through SheetJS. Handed the TotalEnergies renewal power file (88 MB,
   * about 800,000 rows, 20 columns) SheetJS builds a worksheet with one property per CELL —
   * sixteen million of them — and V8 refuses with "Too many properties to enumerate" before
   * sheet_to_json can read it back. On a server it did not finish in three minutes; this does
   * the same file in under three seconds and keeps the rows as plain arrays.
   *
   * RFC 4180: quoted fields, doubled quotes inside them, commas and newlines inside quotes,
   * \r\n and \n line ends, a UTF-8 BOM. Values stay as strings, which is what SheetJS with
   * raw:true gave the parsers before, so nothing downstream changes. Blank lines are dropped,
   * matching sheet_to_json's blankrows:false. Every supplier CSV CES receives is
   * comma-separated (EDF, E.ON Next, TotalEnergies), so no delimiter sniffing.
   */
  function csvRows(text) {
    const rows = [];
    let row = [], field = '', i = 0, q = false;
    const n = text.length;
    if (text.charCodeAt(0) === 0xFEFF) i = 1;
    let start = i;
    const push = () => { row.push(field); field = ''; };
    const endRow = () => { if (row.length > 1 || row[0] !== '') rows.push(row); row = []; };
    while (i < n) {
      const c = text.charCodeAt(i);
      if (q) {
        if (c === 34) {                                            // closing or doubled quote
          if (text.charCodeAt(i + 1) === 34) { field += text.slice(start, i + 1); i += 2; start = i; continue; }
          field += text.slice(start, i); q = false; i++; start = i; continue;
        }
        i++; continue;
      }
      if (c === 34) { q = true; i++; start = i; continue; }
      if (c === 44) { field += text.slice(start, i); push(); i++; start = i; continue; }
      if (c === 10 || c === 13) {
        field += text.slice(start, i); push(); endRow();
        if (c === 13 && text.charCodeAt(i + 1) === 10) i++;
        i++; start = i; continue;
      }
      i++;
    }
    field += text.slice(start, i);
    if (field !== '' || row.length) { push(); endRow(); }
    return rows;
  }

  const SALE = {
    acquisition: 'acquisition', acq: 'acquisition', new: 'acquisition',
    'new business': 'acquisition', '1': 'acquisition',
    renewal: 'renewal', ren: 'renewal', retention: 'renewal',
    '': 'any', none: 'any', any: 'any', both: 'any',
    // BG Lite puts the GRID NAME in the Sales Type column. VB carries real Acquisition /
    // Renewal values; BrUPG and BrDUPG are upgrade grids with a broker uplift already baked
    // in (EA1 G1 12m gas is 12.33 p/kWh against about 7 on VB). CES does not upgrade with
    // BG Lite, so those files are not loaded — and if one ever is, 'upgrade' is a sale type
    // the matcher never asks for, so it cannot reach a normal quote.
    vb: 'any', brupg: 'upgrade', brdupg: 'upgrade',
  };
  function saleType(v) {
    const k = String(v == null ? '' : v).trim().toLowerCase();
    if (k in SALE) return SALE[k];
    throw new Refuse(`unmapped sale type "${v}"`);
  }

  const STRUCT = {
    standard: 'single', 'single rate': 'single', single: 'single',
    unrestricted: 'single', day: 'single', all: 'single',
    economy7: 'day_night', 'economy 7': 'day_night', e7: 'day_night',
    daynight: 'day_night', 'day/night': 'day_night', 'day night': 'day_night',
    eveningandweekend: 'eve_weekend', 'evening & weekend': 'eve_weekend',
    eveningweekend: 'eve_weekend', 'eve/weekend': 'eve_weekend',
    offpeak: 'off_peak', 'off peak': 'off_peak', off_peak: 'off_peak',
    // Three registers: day + night + evening/weekend. One product, three supplier names.
    'eve/weekend & night': 'day_night_ew',
    eveningweekendandnight: 'day_night_ew',
    'evening weekend and night': 'day_night_ew',
    three_rate: 'day_night_ew', 'three rate': 'day_night_ew',
    nhh_ewn_wd: 'eve_weekend', 'nhh off-peak': 'off_peak',
  };
  function rateStructure(v, allowBlank) {
    let k = String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' ');
    if ((k === '' || k === 'none') && allowBlank) return null;
    k = k.replace(/\s*band\s*\d\s*$/, '');           // Yu writes "DayNight Band 1"
    if (k in STRUCT) return STRUCT[k];
    throw new Refuse(`unmapped rate structure "${v}"`);
  }

  const BAND = {
    'band 1': 'band_1', band1: 'band_1', '1': 'band_1', nhhband1: 'band_1',
    'band 2': 'band_2', band2: 'band_2', '2': 'band_2', nhhband2: 'band_2',
    'band 3': 'band_3', band3: 'band_3', '3': 'band_3', nhhband3: 'band_3',
    'band 4': 'band_4', band4: 'band_4', '4': 'band_4', nhhband4: 'band_4',
    'domestic aggregated': 'domestic', domestic: 'domestic', d: 'domestic',
    'no residual': 'no_residual', no_residual: 'no_residual',
  };
  function tcrBand(v) {
    const k = String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' ');
    if (k === '' || k === 'none') return null;
    if (k in BAND) return BAND[k];
    const m = k.match(/(\d)\s*$/);                   // "LV No MIC 2", "Whole Current Band 1"
    if (m && '1234'.includes(m[1])) return 'band_' + m[1];
    throw new Refuse(`unmapped TCR band "${v}"`);
  }

  function toNum(v) {
    if (v == null) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    const s = String(v).trim().replace(/,/g, '').replace(/£/g, '');
    if (s === '' || s === '-' || /^n\/a$/i.test(s) || s === 'None') return null;
    const n = Number(s);
    return isFinite(n) ? n : null;
  }

  /**
   * Dates.
   *
   * SheetJS hands back a Date when cellDates is on, and British Gas writes its window dates
   * as dd/mm/yyyy STRINGS in the same file, so both have to work. dd/mm before mm/dd
   * deliberately: these are UK supplier files, and 07/03/2027 is 7 March.
   */
  function toDate(v) {
    if (v == null || String(v).trim() === '') return null;
    if (v instanceof Date && !isNaN(v)) {
      // LOCAL getters, not UTC. SheetJS builds the Date in local time, so a cell meaning
      // 1 Sep 2026 arrives as 2026-08-31T23:00:00Z under BST and getUTCDate() returns 31.
      // That is a supply-start window boundary a day early, on every date in every file.
      // Same family of bug as the ExcelJS local-date trap that shifted a flex template a
      // month early. Verified: getUTCDate()=31, getDate()=1 for that cell.
      return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
    }
    const s = String(v).trim().slice(0, 19);
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
    if (m) return `${m[3]}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
    return null;
  }

  /**
   * Standing charge type. THREE values, not two.
   *
   * E.ON Next ships SC and LSC, and LSC is a LOW standing charge, not none — those rows
   * carry 30p and 48p a day. Folding it into 'no_sc' put a real standing charge on screen
   * labelled "no SC". Yu writes NSC, BG Lite writes 0SC, Scottish Power writes "With S/C".
   */
  function scType(v) {
    const k = String(v == null ? '' : v).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (k === '') return null;
    if (k === 'lsc' || k.includes('lowsc')) return 'low_sc';
    if (k === 'nsc' || k === '0sc' || k === 'zerosc' || k.startsWith('nosc')) return 'no_sc';
    if (k === 'sc' || k.startsWith('withsc')) return 'with_sc';
    return null;      // unknown is unknown; do not guess which way it goes
  }

  function toBool(v) {
    const s = String(v == null ? '' : v).trim().toLowerCase();
    if (['y', 'yes', 'true', '1'].includes(s)) return true;
    if (['n', 'no', 'false', '0'].includes(s)) return false;
    return null;
  }

  /** Distributor id as two characters. Ids outside 10-23 are independent networks. */
  function dnoId(v) {
    const s = String(v == null ? '' : v).trim();
    if (s === '' || s === 'None') return null;
    const m = s.match(/^(\d{1,2})/);
    return m ? m[1].padStart(2, '0') : null;
  }

  /**
   * Unit guard. 0 and null pass — SSE uses 0 as a not-applicable sentinel — but a value
   * strictly inside (0, lo) is refused, because that is pounds nobody converted.
   */
  function bounded(v, lo, hi, what) {
    if (v == null || v === 0) return v;
    if (v >= lo && v <= hi) return v;
    throw new Refuse(`${what} out of range: ${v} (expected ${lo}..${hi}, or 0/blank)`);
  }

  /**
   * A per-kWh rate of exactly zero is an EMPTY REGISTER, not free energy, so it is stored
   * as null.
   *
   * This is not a nicety. EDF's rate card puts a single rate in DayRate and writes
   * `UnitRate,0.0` and `NightRate,0` beside it. Stored as 0 those columns look like real
   * prices: all 8,916 live EDF rows had unit_rate_p_kwh = 0, and the quote maths then read
   * day 24.6 against night 0 as a two-rate tariff, blended them, and made EDF the cheapest
   * supplier on every meter by a mile. Nobody sells electricity at nothing.
   *
   * A standing charge of zero is the opposite: BG Lite's VB grid and EDF's Zero Standing
   * Charge products really do charge 0 p/day, so sc() keeps it. Same for capacity.
   */
  const rate = (v) => { const n = bounded(toNum(v), 1, 200, 'unit rate p/kWh'); return n === 0 ? null : n; };
  const sc   = (v) => bounded(toNum(v), 1, 5000, 'standing charge p/day');

  /** Capacity arrives p/kVA/day and is stored p/kVA/month. Never stored or shown per day. */
  function capFromDay(v) {
    const n = toNum(v);
    if (n == null || n === 0) return n;
    return bounded(Math.round(n * P_KVA_DAY_TO_MONTH * 1e6) / 1e6, 1, 20000, 'capacity p/kVA/month');
  }

  function blankRow(supplierKey, fuel) {
    const r = {};
    for (const k of CANON_FIELDS) r[k] = null;
    r.supplier_key = supplierKey;
    r.fuel = fuel;
    return r;
  }

  /** Column accessor built once per file, matched on a squashed header name. */
  function accessor(header) {
    const ix = {};
    header.forEach((h, i) => { const k = key(h); if (!(k in ix)) ix[k] = i; });
    const get = (row, ...names) => {
      for (const n of names) { const i = ix[n]; if (i !== undefined && i < row.length) return row[i]; }
      return null;
    };
    return { ix, get, has: (n) => n in ix };
  }

  // ── Adapter 1: BKF / "UD Partner" ────────────────────────────────────────────────────
  //
  // One ~33-column schema shared by EDF (csv), E.ON Next (csv), Yu Energy (sheet
  // "UD Partner", lowercase headers) and Scottish Power (sheet "BKF", extra Key column).
  // Four suppliers, one parser. Columns are matched on a squashed name so Yu's lowercasing
  // and SP's extra column are not layout changes.


  // ═══════════════════════════════════════════════════════════════════════════════════════
  // Legacy ZipCrypto, so the E.ON Next archive opens in the browser
  // ═══════════════════════════════════════════════════════════════════════════════════════
  //
  // E.ON Next ship their SME pricebook as a password-protected zip. JSZip has no decryption
  // at all, so until now the answer was "unzip it yourself". Measured on their 8 Sep file:
  // every member is general-purpose bit 0 set, NO 0x9901 extra field, method 8. That is the
  // old PKWARE stream cipher, not WinZip AES — which is forty lines of arithmetic rather
  // than a crypto dependency.
  //
  // Bit 3 is also set, so the sizes live in a data descriptor and the encryption header's
  // check byte is the high byte of the DOS time, not of the CRC. Getting that wrong rejects
  // a correct password.

  const CRC_T = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();
  const crc1 = (crc, b) => (CRC_T[(crc ^ b) & 0xff] ^ (crc >>> 8)) >>> 0;

  function zipCryptoKeys(password) {
    let k0 = 0x12345678, k1 = 0x23456789, k2 = 0x34567890;
    const upd = (b) => {
      k0 = crc1(k0, b);
      k1 = (k1 + (k0 & 0xff)) >>> 0;
      k1 = (Math.imul(k1, 134775813) + 1) >>> 0;
      k2 = crc1(k2, (k1 >>> 24) & 0xff);
    };
    for (let i = 0; i < password.length; i++) upd(password.charCodeAt(i) & 0xff);
    return { upd, stream: () => { const t = (k2 | 2) & 0xffff;
                                  return (Math.imul(t, t ^ 1) >>> 8) & 0xff; } };
  }

  /** Decrypt one member and strip the 12-byte header. Throws on a wrong password. */
  function zipCryptoDecrypt(bytes, password, checkByte) {
    const k = zipCryptoKeys(password);
    const out = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
      const p = (bytes[i] ^ k.stream()) & 0xff;
      k.upd(p);
      out[i] = p;
    }
    if (checkByte != null && out[11] !== checkByte) {
      throw new Error('that password did not open the archive');
    }
    return out.subarray(12);
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('this browser cannot inflate the archive; extract it and drop the files in');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  // ── WinZip AES (method 99) ───────────────────────────────────────────────────────────
  // E.ON Next changed their daily pricebook on 2 Nov 2026 "for added security": their own
  // instructions say Windows cannot open it and 7-Zip must, with the same password. That is
  // the signature of a WinZip AES zip (compression method 99, extra field 0x9901), which the
  // ZipCrypto path below cannot read. The key comes from PBKDF2-HMAC-SHA1 (1000 rounds), the
  // data is AES in CTR mode with a LITTLE-endian counter starting at 1 (so WebCrypto's
  // big-endian AES-CTR cannot do it), and a 10-byte HMAC-SHA1 tag proves the password and
  // the bytes before anything is inflated. AES itself is the small table version below,
  // checked against Node's own AES in tests/aes_zip_test.js.
  const AES = (() => {
    const gmul = (a, b) => { let p = 0; for (let i = 0; i < 8; i++) { if (b & 1) p ^= a; const hi = a & 0x80; a = (a << 1) & 0xff; if (hi) a ^= 0x1b; b >>= 1; } return p; };
    const inv = new Uint8Array(256);
    for (let x = 1; x < 256; x++) for (let y = 1; y < 256; y++) if (gmul(x, y) === 1) { inv[x] = y; break; }
    const rotl = (b, n) => ((b << n) | (b >>> (8 - n))) & 0xff;
    const S = new Uint8Array(256);
    for (let x = 0; x < 256; x++) { const b = inv[x]; S[x] = b ^ rotl(b, 1) ^ rotl(b, 2) ^ rotl(b, 3) ^ rotl(b, 4) ^ 0x63; }
    const T0 = new Uint32Array(256), T1 = new Uint32Array(256), T2 = new Uint32Array(256), T3 = new Uint32Array(256);
    for (let x = 0; x < 256; x++) {
      const s = S[x], s2 = gmul(s, 2), s3 = gmul(s, 3);
      const w = ((s2 << 24) | (s << 16) | (s << 8) | s3) >>> 0;
      T0[x] = w; T1[x] = ((w >>> 8) | (w << 24)) >>> 0; T2[x] = ((w >>> 16) | (w << 16)) >>> 0; T3[x] = ((w >>> 24) | (w << 8)) >>> 0;
    }
    function expand(key) {
      const nk = key.length >>> 2, nr = nk + 6, W = new Uint32Array(4 * (nr + 1));
      for (let i = 0; i < nk; i++) W[i] = ((key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3]) >>> 0;
      let rcon = 1;
      for (let i = nk; i < W.length; i++) {
        let t = W[i - 1];
        if (i % nk === 0) {
          t = ((t << 8) | (t >>> 24)) >>> 0;
          t = ((S[t >>> 24] << 24) | (S[(t >>> 16) & 255] << 16) | (S[(t >>> 8) & 255] << 8) | S[t & 255]) >>> 0;
          t = (t ^ (rcon << 24)) >>> 0;
          rcon = gmul(rcon, 2);
        } else if (nk > 6 && i % nk === 4) {
          t = ((S[t >>> 24] << 24) | (S[(t >>> 16) & 255] << 16) | (S[(t >>> 8) & 255] << 8) | S[t & 255]) >>> 0;
        }
        W[i] = (W[i - nk] ^ t) >>> 0;
      }
      return { W, nr };
    }
    /** Encrypt one 16-byte block of `inp` at `io` into `out` at `oo`. */
    function encrypt(ks, inp, io, out, oo) {
      const W = ks.W, nr = ks.nr;
      let s0 = (((inp[io] << 24) | (inp[io + 1] << 16) | (inp[io + 2] << 8) | inp[io + 3]) ^ W[0]) >>> 0;
      let s1 = (((inp[io + 4] << 24) | (inp[io + 5] << 16) | (inp[io + 6] << 8) | inp[io + 7]) ^ W[1]) >>> 0;
      let s2 = (((inp[io + 8] << 24) | (inp[io + 9] << 16) | (inp[io + 10] << 8) | inp[io + 11]) ^ W[2]) >>> 0;
      let s3 = (((inp[io + 12] << 24) | (inp[io + 13] << 16) | (inp[io + 14] << 8) | inp[io + 15]) ^ W[3]) >>> 0;
      let k = 4;
      for (let r = 1; r < nr; r++) {
        const t0 = T0[s0 >>> 24] ^ T1[(s1 >>> 16) & 255] ^ T2[(s2 >>> 8) & 255] ^ T3[s3 & 255] ^ W[k];
        const t1 = T0[s1 >>> 24] ^ T1[(s2 >>> 16) & 255] ^ T2[(s3 >>> 8) & 255] ^ T3[s0 & 255] ^ W[k + 1];
        const t2 = T0[s2 >>> 24] ^ T1[(s3 >>> 16) & 255] ^ T2[(s0 >>> 8) & 255] ^ T3[s1 & 255] ^ W[k + 2];
        const t3 = T0[s3 >>> 24] ^ T1[(s0 >>> 16) & 255] ^ T2[(s1 >>> 8) & 255] ^ T3[s2 & 255] ^ W[k + 3];
        s0 = t0 >>> 0; s1 = t1 >>> 0; s2 = t2 >>> 0; s3 = t3 >>> 0; k += 4;
      }
      const f = (a, b, c, d, w) => ((((S[a >>> 24] << 24) | (S[(b >>> 16) & 255] << 16) | (S[(c >>> 8) & 255] << 8) | S[d & 255]) ^ w) >>> 0);
      const o0 = f(s0, s1, s2, s3, W[k]), o1 = f(s1, s2, s3, s0, W[k + 1]), o2 = f(s2, s3, s0, s1, W[k + 2]), o3 = f(s3, s0, s1, s2, W[k + 3]);
      const put = (v, at) => { out[at] = v >>> 24; out[at + 1] = (v >>> 16) & 255; out[at + 2] = (v >>> 8) & 255; out[at + 3] = v & 255; };
      put(o0, oo); put(o1, oo + 4); put(o2, oo + 8); put(o3, oo + 12);
    }
    return { expand, encrypt, S };
  })();

  function subtleCrypto() {
    const c = (typeof crypto !== 'undefined' && crypto) || (typeof globalThis !== 'undefined' && globalThis.crypto);
    if (!c || !c.subtle) throw new Error('this browser has no WebCrypto, so it cannot open an encrypted zip');
    return c.subtle;
  }

  /** Decrypt one WinZip AES member. Returns the still-compressed payload. */
  async function winzipAesDecrypt(body, password, strength) {
    const keyLen = { 1: 16, 2: 24, 3: 32 }[strength];
    if (!keyLen) throw new Error(`unknown AES strength ${strength} in this zip`);
    const saltLen = keyLen / 2;
    if (body.length < saltLen + 2 + 10) throw new Error('an encrypted member is too short to be real');
    const salt = body.subarray(0, saltLen), pwv = body.subarray(saltLen, saltLen + 2);
    const data = body.subarray(saltLen + 2, body.length - 10), tag = body.subarray(body.length - 10);
    const subtle = subtleCrypto();
    const pw = new TextEncoder().encode(password);
    const base = await subtle.importKey('raw', pw, 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: 1000, hash: 'SHA-1' }, base, (2 * keyLen + 2) * 8));
    if (bits[2 * keyLen] !== pwv[0] || bits[2 * keyLen + 1] !== pwv[1]) {
      throw new Error('that password did not open the archive');
    }
    const hk = await subtle.importKey('raw', bits.slice(keyLen, 2 * keyLen), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const mac = new Uint8Array(await subtle.sign('HMAC', hk, data));
    for (let i = 0; i < 10; i++) {
      if (mac[i] !== tag[i]) throw new Error('the archive is damaged: its authentication code does not match');
    }
    const ks = AES.expand(bits.slice(0, keyLen));
    const out = new Uint8Array(data.length), ctr = new Uint8Array(16), pad = new Uint8Array(16);
    for (let off = 0, n = 1; off < data.length; off += 16, n++) {
      // Little-endian block counter, starting at 1.
      let v = n;
      for (let i = 0; i < 8; i++) { ctr[i] = v & 255; v = Math.floor(v / 256); }
      AES.encrypt(ks, ctr, 0, pad, 0);
      const end = Math.min(16, data.length - off);
      for (let i = 0; i < end; i++) out[off + i] = data[off + i] ^ pad[i];
    }
    return out;
  }

  const crc32 = (u8) => { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = crc1(c, u8[i]); return (c ^ 0xffffffff) >>> 0; };

  /** The entries of a zip, from its central directory (sizes are right there even when the
   *  local headers defer them to a data descriptor), or from the local headers if a zip has
   *  no readable central directory. */
  function zipEntries(u8, d) {
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (d.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    const out = [];
    if (eocd >= 0) {
      const count = d.getUint16(eocd + 10, true);
      let p = d.getUint32(eocd + 16, true);
      for (let k = 0; k < count; k++) {
        if (p + 46 > u8.length || d.getUint32(p, true) !== 0x02014b50) throw new Error('the zip directory is damaged');
        const nl = d.getUint16(p + 28, true), el = d.getUint16(p + 30, true), cl = d.getUint16(p + 32, true);
        const lho = d.getUint32(p + 42, true);
        if (lho + 30 > u8.length || d.getUint32(lho, true) !== 0x04034b50) throw new Error('the zip directory points at nothing');
        out.push({
          flag: d.getUint16(p + 8, true), method: d.getUint16(p + 10, true), mtime: d.getUint16(p + 12, true),
          crc: d.getUint32(p + 16, true), csz: d.getUint32(p + 20, true),
          name: new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl)),
          extra: u8.subarray(p + 46 + nl, p + 46 + nl + el),
          start: lho + 30 + d.getUint16(lho + 26, true) + d.getUint16(lho + 28, true),
        });
        p += 46 + nl + el + cl;
      }
      return out;
    }
    let off = 0;
    while (off + 30 <= u8.length && d.getUint32(off, true) === 0x04034b50) {
      const nl = d.getUint16(off + 26, true), el = d.getUint16(off + 28, true);
      const e = {
        flag: d.getUint16(off + 6, true), method: d.getUint16(off + 8, true), mtime: d.getUint16(off + 10, true),
        crc: d.getUint32(off + 14, true), csz: d.getUint32(off + 18, true),
        name: new TextDecoder().decode(u8.subarray(off + 30, off + 30 + nl)),
        extra: u8.subarray(off + 30 + nl, off + 30 + nl + el), start: off + 30 + nl + el,
      };
      if (!e.csz) throw new Error(`cannot read "${e.name}" from this zip: its size is not in the header`);
      out.push(e);
      off = e.start + e.csz;
    }
    return out;
  }

  /** The WinZip AES extra field (0x9901): strength and the real compression method. */
  function aesExtra(extra) {
    const dv = new DataView(extra.buffer, extra.byteOffset, extra.byteLength);
    for (let p = 0; p + 4 <= extra.length;) {
      const id = dv.getUint16(p, true), len = dv.getUint16(p + 2, true);
      if (id === 0x9901 && len >= 7) return { version: dv.getUint16(p + 4, true), strength: extra[p + 8], method: dv.getUint16(p + 9, true) };
      p += 4 + len;
    }
    return null;
  }

  /**
   * Read a zip, decrypting where necessary (legacy ZipCrypto or WinZip AES).
   *
   * Returns [{ name, bytes }]. `skip` is asked about every member BEFORE it is decrypted or
   * inflated, so the E.ON new-connection files cost nothing at all: three of their nine
   * members are NC, about 3 MB of CSV CES never quotes, against a 500 MB storage plan.
   * Every member with a CRC in the directory is checked against it after inflating.
   */
  async function readZip(buffer, { password = null, skip = null } = {}) {
    const d = new DataView(buffer);
    const u8 = new Uint8Array(buffer);
    const out = [];
    const skipped = [];
    for (const e of zipEntries(u8, d)) {
      const name = e.name;
      if (name.endsWith('/')) continue;
      if (/(^|\/)(__MACOSX\/|\._)/.test(name)) continue;
      if (skip && skip(name)) { skipped.push(name); continue; }
      const encrypted = !!(e.flag & 1);
      if (encrypted && !password) throw new Error('this zip needs a password');
      if (e.flag & 0x40) throw new Error('this zip uses strong encryption, which cannot be opened here');

      let body = u8.subarray(e.start, e.start + e.csz);
      let method = e.method, checkCrc = true;
      if (method === 99) {
        const ax = aesExtra(e.extra);
        if (!ax) throw new Error(`"${name}" says it is AES encrypted but carries no AES details`);
        body = await winzipAesDecrypt(body, password, ax.strength);
        method = ax.method;
        checkCrc = ax.version === 1;          // AE-2 deliberately stores no CRC
      } else if (encrypted) {
        // Bit 3 set => sizes are in a data descriptor and the check byte is the DOS time's
        // high byte. Using the CRC's there rejects the right password.
        const check = (e.flag & 8) ? ((e.mtime >>> 8) & 0xff) : ((e.crc >>> 24) & 0xff);
        body = zipCryptoDecrypt(body, password, check);
      }
      if (method === 8) body = await inflateRaw(body);
      else if (method !== 0) throw new Error(`"${name}" uses compression method ${method}, which is not supported`);
      if (checkCrc && e.crc && crc32(body) !== e.crc) {
        throw new Error(`"${name}" came out of the zip damaged (its checksum does not match)`);
      }
      out.push({ name, bytes: body });
    }
    if (!out.length && !skipped.length) throw new Error('nothing readable in that zip');
    return { files: out, skipped };
  }


  /**
   * Turn an E.ON Next tariff code into the product name a broker would recognise.
   *
   *   E-2R-NEXT_1YR_FIXED_BUSINESS_RENEWABLE_LSC_TPI_v1
   *     -> "Fixed Business 1 Year Renewable, Low Standing Charge"
   *
   * The register prefix (E-1R / E-2R / E-3R / G-1R) is the rate shape, which is already in
   * RateStructure, and the term is already in ContractDuration, so neither goes in the name.
   * What is NOT anywhere else is whether the row is the renewable grid and whether it is the
   * low standing charge grid — and those are two genuinely different products.
   */
  function eonProductName(code) {
    if (!code || !/NEXT_\d?YR|FIXED_BUSINESS/i.test(code)) return null;
    const m = code.match(/(\d)YR/i);
    const years = m ? Number(m[1]) : null;
    const green = /RENEWABLE/i.test(code);
    const lsc = /_LSC(_|$)/i.test(code);
    const nc = /_NC(_|$)/i.test(code);
    const bits = ['Fixed Business'];
    if (years) bits.push(`${years} Year`);
    if (green) bits.push('Renewable');
    let name = bits.join(' ');
    if (lsc) name += ', Low Standing Charge';
    if (nc) name += ' (new connection)';
    return name;
  }

  const BKF_REQUIRED = ['utility', 'saletype', 'contractduration',
    'minimumannualconsumption', 'maximumannualconsumption', 'standingcharge'];

  function parseBkf(rows, supplierKey, onRow, onRefuse) {
    const header = rows[0];
    const A = accessor(header);
    const missing = BKF_REQUIRED.filter((k) => !A.has(k));
    if (missing.length) throw new Error(`not a BKF layout, missing ${missing.join(', ')}`);

    for (let n = 1; n < rows.length; n++) {
      const row = rows[n];
      if (!row || !row.some((c) => c !== null && c !== undefined && c !== '')) continue;
      const g = (...names) => A.get(row, ...names);
      try {
        const fuelTxt = String(g('utility') || '').trim().toLowerCase();
        const fuel = fuelTxt.startsWith('elec') ? 'electricity'
                   : fuelTxt.startsWith('gas') ? 'gas' : null;
        if (!fuel) throw new Refuse(`unknown utility "${fuelTxt}"`);

        const r = blankRow(supplierKey, fuel);
        r.sale_type = saleType(g('saletype'));
        const term = toNum(g('contractduration'));
        if (term == null) throw new Refuse('no contract duration');
        r.term_months = Math.round(term);
        // The real product name is in TariffInformation2. EDF's ProductName column only ever
        // says "Online Only" (and once, bafflingly, "Online Only|[12Month]"), while
        // TariffInformation2 carries "Fixed Online 3 Year" and
        // "Fixed Online 3 Year Zero Standing Charge" — twelve genuine products. E.ON puts
        // the rate structure there instead, so fall back when it is not a product name.
        const ti2 = String(g('tariffinformation2') || '').trim();
        const pn  = String(g('productname') || '').trim();
        // FLAT_ prefixes any of them (FLAT_ECONOMY7, FLAT_THREE_RATE), so match the prefix
        // rather than listing every combination and missing one.
        const ti2IsStructure = /^(flat_)?(standard|economy7|three_rate|off_peak|nhh_|eveningandweekend|eveningweekendandnight)/i.test(ti2);
        r.product_code = String(g('tariffinformation1') || '').trim() || null;
        r.product_name = (ti2 && !ti2IsStructure ? ti2 : pn) || null;
        // E.ON Next leave ProductName blank (or say "SingleRate", which is a rate shape and
        // not a product) and put the real identity in the tariff code. Four electricity
        // products and one gas product hide in there, and without this every row would come
        // through nameless and fold into one.
        if (!r.product_name || /^singlerate$/i.test(r.product_name)) {
          const fromCode = eonProductName(r.product_code);
          if (fromCode) r.product_name = fromCode;
        }
        r.dno_id = dnoId(g('dnoid'));
        r.gsp_group = String(g('region') || '').trim() || null;
        r.ldz = String(g('ldz') || '').trim().toUpperCase() || null;
        r.exit_zone = String(g('exitzone') || '').trim().toUpperCase() || null;
        const pc = toNum(g('profileclass'));
        r.profile_class = pc == null ? null : Math.round(pc);
        r.rate_structure = rateStructure(g('ratestructure'), true);
        // Yu carries the band inside ratestructure ("DayNight Band 1"); nobody else does.
        const rsRaw = String(g('ratestructure') || '');
        const mb = rsRaw.match(/band\s*(\d)/i);
        r.tcr_band = mb ? 'band_' + mb[1] : null;
        r.aq_min = toNum(g('minimumannualconsumption'));
        r.aq_max = toNum(g('maximumannualconsumption'));
        r.start_date_min = toDate(g('minimumcontractstartdate'));
        r.start_date_max = toDate(g('maximumcontractstartdate'));
        r.quote_valid_from = toDate(g('minimumvalidquotedate'));
        r.quote_valid_to = toDate(g('maximumvalidquotedate'));
        r.payment_method = String(g('paymentmethod', 'paymentmethod2') || '').trim() || null;
        r.green = toBool(g('greenenergy'));
        r.amr = toBool(g('amr'));
        r.sc_type = scType(g('standingchargetype'));
        r.standing_charge_p_day = sc(g('standingcharge'));
        r.unit_rate_p_kwh = rate(g('unitrate'));
        r.day_rate_p_kwh = rate(g('dayrate'));
        r.night_rate_p_kwh = rate(g('nightrate'));
        r.eve_weekend_p_kwh = rate(g('eveningweekendrate'));
        r.set_uplift_p_kwh = toNum(g('setuplift'));

        // ── EDF price by HOW FAR AHEAD THE SUPPLY STARTS, in days, not dates. ──────────
        // Their rate card leaves MinimumContractStartDate, MaximumContractStartDate and
        // both valid-quote-date columns BLANK on all 7,488 electricity rows, and puts the
        // window in "Min Selling Days" / "Max Selling Days" instead: 1-185 or 186-365.
        //
        // 1,440 of 6,048 EDF keys carry both bands and the 186-365 one is always cheaper,
        // being further out on the forward curve. Ignored, both rows matched, the results
        // ranked cheapest first, and the far-forward row won every time — 25.0 p/kWh shown
        // where 26.7 was the only rate EDF would honour for a start 82 days out. GBP 869 a
        // year understated on one 55,008 kWh meter.
        //
        // Stored as a DAY RANGE, not converted to dates here. Selling days are counted
        // from the day the quote is issued, so anchoring them to the book's issue date
        // drifts as the book ages — and it drifts precisely at the 185/186 boundary, which
        // is the only place the wrong row can be picked. The comparison belongs at quote
        // time, against (start date - today).
        const sdMin = toNum(g('minsellingdays'));
        const sdMax = toNum(g('maxsellingdays'));
        r.sell_days_min = sdMin == null ? null : Math.round(sdMin);
        r.sell_days_max = sdMax == null ? null : Math.round(sdMax);
        if (r.sell_days_min != null && r.sell_days_max != null
            && r.sell_days_max < r.sell_days_min) {
          throw new Refuse(`selling days run backwards: ${r.sell_days_min} to ${r.sell_days_max}`);
        }
        // Gas puts the price in dayrate on some suppliers and unitrate on others, so check
        // every column before deciding the row prices nothing.
        if (['unit_rate_p_kwh', 'day_rate_p_kwh', 'night_rate_p_kwh', 'eve_weekend_p_kwh']
              .every((k) => r[k] == null || r[k] === 0)) {
          throw new Refuse('no unit rate on the row');
        }
        onRow(r);
      } catch (e) {
        if (e instanceof Refuse) onRefuse(n + 1, e.message); else throw e;
      }
    }
  }

  // ── Adapter 2: British Gas / BG Lite long format ─────────────────────────────────────
  //
  // One row PER CHARGE COMPONENT, so the file has to be pivoted back into rate rows. Four
  // traps, all confirmed against the real files:
  //
  //   * The column named "Standing Charge" is a PRODUCT FLAG ('SC'), not a value. The
  //     actual standing charge is the row whose Price Line Description says so.
  //   * "Consumption Range" is an UPPER bound only. The lower bound is the previous band's
  //     upper plus one, within the same key group.
  //   * "Window Open" / "Window Close" is the SUPPLY START window, not quote validity, and
  //     it is the discriminator that makes the file parseable at all. Every BG and BGL file
  //     ships exactly two windows with different prices: Eastern PC1 Day&Night 12m 0-3499 is
  //     32.03 / 24.25 p/kWh starting on or before 06/03/2027 and 29.68 / 21.90 after. Leave
  //     it out of the key and half the rows collide; average them and every British Gas
  //     price is wrong for half the year, plausibly.
  //   * "Dummy MPAN Description" is a pipe-joined composite, not a description. Ignored.

  const BG_METER_TYPE = {
    'single rate': 'single',
    'day & night': 'day_night',
    'eve/weekend': 'eve_weekend',
    'eve/weekend & night': 'day_night_ew',
    'off peak': 'off_peak',
    // 4/5/6 Rate STOD need winter and summer peak registers the canonical row does not
    // carry, and nothing in the portfolio is on one. Refused loudly, not flattened wrongly.
  };

  const BG_LINE = {
    'standing charge': 'standing_charge_p_day',
    'unit charge': 'unit_rate_p_kwh',
    'gas unit charge': 'unit_rate_p_kwh',
    'day unit charge': 'day_rate_p_kwh',
    'weekday day unit charge': 'day_rate_p_kwh',
    'night unit charge': 'night_rate_p_kwh',
    'evening & weekend unit charge': 'eve_weekend_p_kwh',
    'off peak unit charge': 'offpeak_p_kwh',
    // British Gas V313 (Nov 2026): "Availability Charge", p/kVa/Day. Stored per kVA per MONTH.
    'availability charge': 'capacity_p_kva_month',
  };

  /**
   * The connection the DUoS band names. British Gas V313 prices whole-current, LV network and
   * LV substation connections separately, each in TCR bands 1 to 4. Recorded on the row, in the
   * same words the Corona parser uses; the matcher does not filter on it.
   */
  function bgVoltage(t) {
    const s = String(t || '').trim().toLowerCase();
    if (!s) return null;
    if (/whole\s*current/.test(s)) return 'LV_noMIC';
    if (/substation/.test(s)) return 'LV-SUB';
    if (/high\s*voltage|^hv\b/.test(s)) return 'HV';
    if (/low\s*voltage|^lv\b/.test(s)) return 'LV';
    return null;
  }

  function parseBgLong(rows, supplierKey, fuel, onRow, onRefuse, meta) {
    const header = rows[0];
    const A = accessor(header);
    if (!A.has('pricelinedescription') || !A.has('unitcharge')) {
      throw new Error('not a British Gas long-format layout');
    }
    const groups = new Map();

    for (let n = 1; n < rows.length; n++) {
      const row = rows[n];
      if (!row || !row.some((c) => c !== null && c !== undefined && c !== '')) continue;
      const g = (...names) => A.get(row, ...names);
      try {
        if (!meta.version) meta.version = String(g('pricebookversion') || '').trim() || null;
        const pc = toNum(g('profileclass'));
        // British Gas V313 (2 Nov 2026) moved to BG Lite's layout and put HALF-HOURLY prices in
        // the same book: profile class 0, priced per connection (whole current, LV network, LV
        // substation) with an availability charge per kVA on the CT ones. The desk has no
        // connection type to match a meter on, so the three would sit on one match key and the
        // whole-current row, with no availability charge, would win every half-hourly quote:
        // 32,256 such collisions in V313. BG's half-hourly books were never priced here (their
        // own files route to a product marked not quotable), so these stay out, by name.
        if (fuel === 'electricity' && pc === 0) {
          throw new Refuse('profile class 0 (half-hourly): not priced on the desk');
        }
        const st = saleType(g('salestype'));
        const term = toNum(g('contractduration'));
        if (term == null) throw new Refuse('no contract duration');
        const bandTop = toNum(g('consumptionrange'));
        if (bandTop == null) throw new Refuse('no consumption range');
        let struct;
        if (fuel === 'electricity') {
          const mt = String(g('metertype') || '').trim().toLowerCase();
          if (!(mt in BG_METER_TYPE)) throw new Refuse(`unsupported meter type "${mt}"`);
          struct = BG_METER_TYPE[mt];
        } else {
          struct = 'single';
        }
        const winFrom = toDate(g('windowopen'));
        const winTo = toDate(g('windowclose'));
        if (winFrom && (!meta.window_open || winFrom < meta.window_open)) meta.window_open = winFrom;
        if (winTo && (!meta.window_close || winTo > meta.window_close)) meta.window_close = winTo;

        const gk = JSON.stringify([
          st, Math.round(term), bandTop, struct,
          fuel === 'electricity' ? dnoId(g('regionpes')) : null,
          pc == null ? null : Math.round(pc),
          String(g('exitzone') || '').trim().toUpperCase() || null,
          String(g('ldzpesregion') || '').trim().toUpperCase() || null,
          String(g('paymentmethod') || '').trim() || null,
          String(g('standingcharge') || '').trim().toUpperCase(),   // the SC/0SC product flag
          String(g('duosband') || '').trim() || null,
          winFrom, winTo,
        ]);

        const line = String(g('pricelinedescription') || '').trim().toLowerCase().replace(/\s+/g, ' ');
        if (!(line in BG_LINE)) throw new Refuse(`unmapped price line "${line}"`);
        const col = BG_LINE[line];
        const unit = String(g('unittype') || '').trim().toLowerCase();
        let val = toNum(g('unitcharge'));
        // Trust the stated unit; never infer it from the column name.
        if (col === 'standing_charge_p_day') {
          if (unit !== 'p/day') throw new Refuse(`standing charge in unexpected unit "${unit}"`);
          val = sc(val);
        } else if (col === 'capacity_p_kva_month') {
          // Never kept per day: 6.28 p/kVA/day is 191.02 p/kVA/month.
          if (unit === 'p/kva/day') val = capFromDay(val);
          else if (unit === 'p/kva/month') val = bounded(toNum(val), 1, 20000, 'capacity p/kVA/month');
          else throw new Refuse(`availability charge in unexpected unit "${unit}"`);
        } else {
          if (unit !== 'p/kwh') throw new Refuse(`unit charge in unexpected unit "${unit}"`);
          val = rate(val);
        }

        let r = groups.get(gk);
        if (!r) {
          const k = JSON.parse(gk);
          r = blankRow(supplierKey, fuel);
          r.sale_type = k[0]; r.term_months = k[1];
          r.rate_structure = struct;
          r.dno_id = k[4]; r.profile_class = k[5];
          r.exit_zone = k[6]; r.ldz = k[7];
          r.payment_method = k[8];
          r.sc_type = scType(k[9]);
          r.tcr_band = k[10] ? tcrBand(k[10]) : null;
          r.voltage_level = bgVoltage(k[10]);
          r.start_date_min = k[11]; r.start_date_max = k[12];
          r.aq_max = bandTop;
          // Pricebook Version carries the grid ("Standard V305 EA", "V206VB 0SC"), which is
          // how the BG Lite VB / BrUPG / BrDUPG grids stay distinguishable.
          r.product_name = String(g('pricebookversion') || '').trim() || null;
          r.__ladder = JSON.parse(gk).filter((_, i) => i !== 2).join('');
          groups.set(gk, r);
        }
        if (r[col] != null && r[col] !== val) {
          throw new Refuse(`conflicting ${col}: ${r[col]} then ${val}`);
        }
        r[col] = val;
      } catch (e) {
        if (e instanceof Refuse) onRefuse(n + 1, e.message); else throw e;
      }
    }

    // Derive each band's lower bound from the band below it: "Consumption Range" is an
    // upper bound only. The ladder is every other key field held constant.
    const ladders = new Map();
    for (const r of groups.values()) {
      if (!ladders.has(r.__ladder)) ladders.set(r.__ladder, []);
      ladders.get(r.__ladder).push(r.aq_max);
    }
    for (const [k, v] of ladders) ladders.set(k, [...new Set(v)].sort((a, b) => a - b));

    for (const r of groups.values()) {
      const ladder = ladders.get(r.__ladder);
      const i = ladder.indexOf(r.aq_max);
      r.aq_min = i === 0 ? 0 : ladder[i - 1] + 1;
      delete r.__ladder;
      // A group with a standing charge and no unit rate at all is half a product.
      if (['unit_rate_p_kwh', 'day_rate_p_kwh', 'night_rate_p_kwh', 'eve_weekend_p_kwh', 'offpeak_p_kwh']
            .every((k) => r[k] == null || r[k] === 0)) {
        onRefuse(null, 'group has a standing charge but no unit rate');
      } else {
        onRow(r);
      }
    }
  }

  // ── Adapter 3: UGP "Spark Output" ────────────────────────────────────────────────────
  //
  // The visible "UGP Matrix Pricing" sheet is a formula front end; the rates are in
  // Spark Output Elec / Spark Output Gas. ContractDuration is in YEARS here, not months,
  // which is the sort of thing that silently prices a 3-year deal as 3 months.

  function parseUgp(rows, fuel, onRow, onRefuse, meta) {
    const header = rows[0];
    const A = accessor(header);
    for (const need of ['utility', 'contractduration', 'standingcharge']) {
      if (!A.has(need)) throw new Error(`not a UGP Spark layout, missing ${need}`);
    }
    for (let n = 1; n < rows.length; n++) {
      const row = rows[n];
      if (!row || !row.some((c) => c !== null && c !== undefined && c !== '')) continue;
      const g = (...names) => A.get(row, ...names);
      try {
        const r = blankRow('ugp', fuel);
        const yrs = toNum(g('contractduration'));
        if (yrs == null) throw new Refuse('no contract duration');
        if (yrs < 1 || yrs > 6) throw new Refuse(`contract duration ${yrs} is not a plausible number of YEARS`);
        r.term_months = Math.round(yrs * 12);
        // Squashed key: 'renewal_contract' in the file becomes 'renewalcontract' here.
        // Asking for the underscored name returned null on every row and marked the whole
        // UGP book as acquisition.
        r.sale_type = toBool(g('renewalcontract')) ? 'renewal' : 'acquisition';
        r.product_code = String(g('ugptariffcode') || '').trim() || null;
        r.ldz = String(g('ldz') || '').trim().toUpperCase() || null;
        const gsp = String(g('gsp') || '').trim();
        r.dno_id = /^\d+$/.test(gsp) ? dnoId(gsp) : null;
        r.gsp_group = gsp || null;
        const pc = toNum(g('profileclass'));
        r.profile_class = pc == null ? null : Math.round(pc);
        r.rate_structure = fuel === 'electricity' ? rateStructure(g('ratestructure'), true) : 'single';
        r.tcr_band = tcrBand(g('tcrband'));
        r.aq_min = toNum(g('volumelower'));
        r.aq_max = toNum(g('volumeupper'));
        r.start_date_min = toDate(g('startdate'));
        if (r.start_date_min && (!meta.window_open || r.start_date_min < meta.window_open)) meta.window_open = r.start_date_min;
        r.green = toBool(g('renewablecontract'));
        r.standing_charge_p_day = sc(g('standingcharge'));
        if (fuel === 'gas') {
          r.unit_rate_p_kwh = rate(g('gasrate'));
        } else {
          r.unit_rate_p_kwh = rate(g('anytime'));
          r.day_rate_p_kwh = rate(g('day'));
          r.night_rate_p_kwh = rate(g('night'));
        }
        if (['unit_rate_p_kwh', 'day_rate_p_kwh', 'night_rate_p_kwh'].every((k) => r[k] == null || r[k] === 0)) {
          throw new Refuse('no unit rate on the row');
        }
        onRow(r);
      } catch (e) {
        if (e instanceof Refuse) onRefuse(n + 1, e.message); else throw e;
      }
    }
  }

  // ── Adapter 4: SmartestEnergy ────────────────────────────────────────────────────────
  //
  // PUBLISHES IN POUNDS. 0.2995 is 29.95 p/kWh and 0.3385 is 33.85 p/day. Every rate is
  // multiplied by 100 on the way in. The database CHECK constraints exist because of this
  // supplier: a unit rate between 0 and 1 p/kWh is not a cheap deal.

  function parseSmartest(rows, fuel, onRow, onRefuse, meta) {
    const header = rows[0];
    const A = accessor(header);
    if (!A.has('producttype')) throw new Error('not a SmartestEnergy layout');
    const isElec = A.has('distid');            // the electricity sheet has Dist ID
    for (let n = 1; n < rows.length; n++) {
      const row = rows[n];
      if (!row || !row.some((c) => c !== null && c !== undefined && c !== '')) continue;
      const g = (...names) => A.get(row, ...names);
      try {
        const ptype = String(g('producttype') || '').trim().toLowerCase();
        const rowFuel = ptype.startsWith('elec') ? 'electricity' : ptype.startsWith('gas') ? 'gas' : null;
        if (!rowFuel) throw new Refuse(`unknown product type "${ptype}"`);
        const r = blankRow('smartest', rowFuel);

        const product = String(g('product') || '').trim();
        const pname = String(g('productname') || '').trim();
        r.product_name = product || pname || null;
        // Term is in the product name, e.g. "SmartFix - 1 Year Level" / "1 Year Fixed".
        const mterm = (product + ' ' + pname).match(/(\d+)\s*year/i);
        if (!mterm) throw new Refuse(`cannot read a term from "${product}" / "${pname}"`);
        r.term_months = parseInt(mterm[1], 10) * 12;

        // The gas sheet has a Tariff column carrying Acquisition / Renewal. The electricity sheet
        // carries it in the PRODUCT (15 Dec 2026): "SmartFix - 1 Year Renewal Level1" and
        // "... Renewal_Saver Level2" are the renewal prices, every other product the acquisition
        // price. "Renewable" is the green option, not a renewal, and /renewal/i does not match
        // it. Reading them all as 'any' quoted a customer already with SmartestEnergy the
        // acquisition price, which SmartestEnergy do not offer to their own customers.
        r.sale_type = A.has('tariff') ? saleType(g('tariff'))
          : /renewal/i.test(product + ' ' + pname) ? 'renewal' : 'acquisition';

        if (rowFuel === 'electricity') {
          r.dno_id = dnoId(g('distid'));
          const mt = String(g('metertype') || '').trim().toUpperCase();
          // Half-hourly is out of v1 scope: it prices on capacity bands this row shape does
          // not carry, and the portfolio's HH meters are excluded anyway. Refused by name so
          // the count is explainable rather than mysterious.
          if (mt.startsWith('HH')) throw new Refuse(`half-hourly meter type "${mt}" is out of scope`);
          const SM_MT = { DAY: 'single', E7: 'day_night', EW: 'eve_weekend',
                          EWN: 'day_night_ew', OP: 'off_peak' };
          if (!(mt in SM_MT)) throw new Refuse(`unmapped SmartestEnergy meter type "${mt}"`);
          r.rate_structure = SM_MT[mt];
          const pc = toNum(g('profile'));
          r.profile_class = pc == null ? null : Math.round(pc);
          r.tcr_band = tcrBand(g('voltagetcrband'));
        } else {
          r.ldz = String(g('region') || '').trim().toUpperCase() || null;
          r.rate_structure = 'single';
        }

        r.aq_min = toNum(g('minaq'));
        r.aq_max = toNum(g('maxaq'));
        r.start_date_min = toDate(g('effectivefromdate', 'effectivefrom'));
        r.start_date_max = toDate(g('effectivetodate', 'effectiveto'));
        if (r.start_date_min && (!meta.window_open || r.start_date_min < meta.window_open)) meta.window_open = r.start_date_min;
        if (r.start_date_max && (!meta.window_close || r.start_date_max > meta.window_close)) meta.window_close = r.start_date_max;
        r.green = toBool(g('renewableenergy'));

        // ×100: pounds to pence. This is the whole reason this adapter exists separately.
        const x100 = (v) => { const n = toNum(v); return n == null ? null : n * 100; };
        r.standing_charge_p_day = sc(x100(g('standingcharge')));
        const dayAll = x100(g('dayall'));
        const night = x100(g('night'));
        const ew = x100(g('evewkend'));
        if (rowFuel === 'gas') {
          r.unit_rate_p_kwh = rate(x100(g('unitrate')));
        } else if (r.rate_structure === 'single') {
          r.unit_rate_p_kwh = rate(dayAll);
        } else if (r.rate_structure === 'off_peak') {
          // OP populates Night only; Day/All is blank. Putting a blank in the day column and
          // calling it an off-peak product would price the whole meter at nothing.
          r.offpeak_p_kwh = rate(night);
          if (r.offpeak_p_kwh == null || r.offpeak_p_kwh === 0) {
            throw new Refuse('off-peak row has no off-peak rate');
          }
        } else {
          r.day_rate_p_kwh = rate(dayAll);
          r.night_rate_p_kwh = rate(night);
          r.eve_weekend_p_kwh = rate(ew);
        }
        r.capacity_p_kva_month = capFromDay(x100(g('capacitycharge')));

        if (['unit_rate_p_kwh', 'day_rate_p_kwh', 'night_rate_p_kwh', 'eve_weekend_p_kwh', 'offpeak_p_kwh']
              .every((k) => r[k] == null || r[k] === 0)) {
          throw new Refuse('no unit rate on the row');
        }
        onRow(r);
      } catch (e) {
        if (e instanceof Refuse) onRefuse(n + 1, e.message); else throw e;
      }
    }
  }

  // ── Adapter 5: Utilita (Europa) ──────────────────────────────────────────────────────
  //
  // Small and flat. Region NAMES as well as a DNO area, and its own UPLIFT column, which is
  // the supplier's embedded uplift and is recorded rather than added to the rate — CES's own
  // uplift is applied at quote time, and adding both would double-count.

  function parseUtilita(rows, onRow, onRefuse, meta) {
    const header = rows[0];
    const A = accessor(header);
    if (!A.has('fuel') || !A.has('standingcharge')) throw new Error('not a Utilita Europa layout');
    for (let n = 1; n < rows.length; n++) {
      const row = rows[n];
      if (!row || !row.some((c) => c !== null && c !== undefined && c !== '')) continue;
      const g = (...names) => A.get(row, ...names);
      try {
        const fuelTxt = String(g('fuel') || '').trim().toLowerCase();
        const fuel = fuelTxt.startsWith('elec') ? 'electricity' : fuelTxt.startsWith('gas') ? 'gas' : null;
        if (!fuel) throw new Refuse(`unknown fuel "${fuelTxt}"`);
        const r = blankRow('utilita', fuel);

        const tariff = String(g('tariffname') || '').trim();
        r.product_name = tariff || null;
        const mterm = tariff.match(/(\d+)\s*(?:year|yr|month)/i);
        if (mterm) {
          r.term_months = /month/i.test(mterm[0]) ? parseInt(mterm[1], 10) : parseInt(mterm[1], 10) * 12;
        } else {
          throw new Refuse(`cannot read a term from tariff name "${tariff}"`);
        }
        r.sale_type = 'any';
        r.dno_id = dnoId(g('dnoarea'));
        r.gsp_group = String(g('gsparea') || '').trim() || null;
        const pc = toNum(g('profileclass'));
        r.profile_class = pc == null ? null : Math.round(pc);
        r.rate_structure = null;      // the file does not state one; leave it open
        r.standing_charge_p_day = sc(g('standingcharge'));
        const u = rate(g('unitrate'));
        const nite = rate(g('nightrate'));
        const ew = rate(g('eveningweekendrate'));
        if (nite != null && nite !== 0) {
          r.day_rate_p_kwh = u; r.night_rate_p_kwh = nite;
          r.rate_structure = (ew != null && ew !== 0) ? 'day_night_ew' : 'day_night';
          r.eve_weekend_p_kwh = ew;
        } else if (ew != null && ew !== 0) {
          r.unit_rate_p_kwh = u; r.eve_weekend_p_kwh = ew; r.rate_structure = 'eve_weekend';
        } else {
          r.unit_rate_p_kwh = u; r.rate_structure = 'single';
        }
        r.set_uplift_p_kwh = toNum(g('uplift'));
        // 15 Dec 2026: Utilita's matrix electricity stops at 50,000 kWh a year (their email of 11 Dec 2026, "EAC for
        // electricity is capped to 50,000 for Matrix"). The file has no consumption column, so the cap is set here;
        // above it Utilita price by tender. Gas carries no cap.
        if (fuel === 'electricity') r.aq_max = 50000;
        if (['unit_rate_p_kwh', 'day_rate_p_kwh'].every((k) => r[k] == null || r[k] === 0)) {
          throw new Refuse('no unit rate on the row');
        }
        onRow(r);
      } catch (e) {
        if (e instanceof Refuse) onRefuse(n + 1, e.message); else throw e;
      }
    }
  }

  // ── Shared: supply-start windows, and terms given as a date pair ─────────────────────
  //
  // Four of the five suppliers below price by WHEN THE SUPPLY STARTS and give only the
  // first day of each window. TotalEnergies gas ships 13 monthly windows, and the price
  // falls 7.46 -> 5.47 p/kWh across them for the same meter, so a window boundary a month
  // out is a 2p error. SSE power ships two windows six months apart. Ecotricity ships eight.
  //
  // The honest derivation is the LADDER: a window runs until the day before the next one
  // starts. Same technique as British Gas's consumption bands, which publish only an upper
  // bound. The last window has no successor, so it gets one month, which is the spacing
  // every one of these files actually uses.

  const DAY = 86400000;
  const isoOf = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const utcOf = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };

  const dayBefore = (iso) => isoOf(new Date(utcOf(iso).getTime() - DAY));

  /** Same day n months on, minus a day. Clamps, so 31 Jan + 1 month is 28/29 Feb. */
  function plusMonthsMinusDay(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const target = new Date(Date.UTC(y, m - 1 + n, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(d, lastDay));
    return isoOf(new Date(target.getTime() - DAY));
  }

  /**
   * iso start date -> last day of its window, from the set of start dates in the file.
   *
   * The last window has no successor, so it gets the same length as the gap before it.
   * A fixed one month was wrong for SSE power, whose two windows are SIX months apart:
   * the April book would have closed on 30 April and every May-to-September start would
   * have found no price at all.
   */
  function startWindowLadder(dates) {
    const uniq = [...new Set(dates.filter(Boolean))].sort();
    const out = new Map();
    let lastGap = 1;
    for (let i = 0; i < uniq.length; i++) {
      if (i + 1 < uniq.length) {
        out.set(uniq[i], dayBefore(uniq[i + 1]));
        lastGap = monthsBetween(uniq[i], uniq[i + 1]) || 1;
      } else {
        out.set(uniq[i], plusMonthsMinusDay(uniq[i], lastGap));
      }
    }
    return out;
  }

  const monthsBetween = (a, b) => {
    const [ya, ma] = a.split('-').map(Number), [yb, mb] = b.split('-').map(Number);
    return (yb - ya) * 12 + (mb - ma);
  };

  /**
   * Term in months from a start and an INCLUSIVE end date.
   *
   * Ecotricity publishes no term column at all: 2026-10-01 to 2027-09-30 is a 12 month
   * deal, to 2028-03-31 an 18 month one. 18 and 30 month terms are real here and the portal
   * has to offer them, or a third of Ecotricity's book is invisible.
   */
  function termFromDates(startIso, endIso) {
    if (!startIso || !endIso) throw new Refuse('cannot work out the term without both dates');
    const [ys, ms, ds] = startIso.split('-').map(Number);
    const [ye, me, de] = endIso.split('-').map(Number);
    let m = (ye - ys) * 12 + (me - ms);
    if (de >= ds) m += 1;              // ends on/after the anniversary day, so a whole month
    if (m < 1 || m > 72) throw new Refuse(`derived term ${m} months is outside 1..72`);
    return m;
  }

  /**
   * GSP group letter -> distributor id.
   *
   * MEASURED, not assumed. Ecotricity's own pricebook carries the letter, the two-digit id
   * and the DNO name on every row, and the mapping is NOT sequential past _G: _H is 20
   * (Southern), _J is 19 (South East), _N is 18 and _P is 17. Counting A=10, B=11... through
   * the alphabet gets five of the fourteen wrong, which would price a Southern meter off
   * South East Scotland's grid and look entirely plausible.
   */
  const GSP_TO_DNO = {
    _a: '10', _b: '11', _c: '12', _d: '13', _e: '14', _f: '15', _g: '16',
    _h: '20', _j: '19', _k: '21', _l: '22', _m: '23', _n: '18', _p: '17',
  };
  function gspToDno(v) {
    const k = String(v == null ? '' : v).trim().toLowerCase();
    if (!k) return null;
    const m = k.match(/^_?([a-p])$/);
    if (m && ('_' + m[1]) in GSP_TO_DNO) return GSP_TO_DNO['_' + m[1]];
    throw new Refuse(`unmapped GSP group "${v}"`);
  }

  /**
   * Exit zone -> LDZ, as a table rather than a rule.
   *
   * The obvious rule is "take the first two letters", and it is right for 36 of the 38 zones
   * and wrong for Wales: WA1 is in Wales NORTH (WN) and WA2 in Wales SOUTH (WS), neither of
   * which is "WA". Guessing cost 12,480 refused TotalEnergies rows before this table existed
   * — better than a wrong LDZ, since the LDZ changes both the unit rate and the standing
   * charge, but still a tenth of their book missing.
   *
   * Measured from SSE's gas matrix, which is the one file carrying both columns on every
   * row: 38 zones, 18 LDZs, and no zone maps to two LDZs.
   */
  const ZONE_LDZ = {
    EA1: 'EA', EA2: 'EA', EA3: 'EA', EA4: 'EA',
    EM1: 'EM', EM2: 'EM', EM3: 'EM', EM4: 'EM',
    LC: 'LC', LO: 'LO', LS: 'LS', LT: 'LT', LW: 'LW',
    NE1: 'NE', NE2: 'NE', NE3: 'NE', NO1: 'NO', NO2: 'NO',
    NT1: 'NT', NT2: 'NT', NT3: 'NT', NW1: 'NW', NW2: 'NW',
    SC1: 'SC', SC2: 'SC', SC4: 'SC', SE1: 'SE', SE2: 'SE',
    SO1: 'SO', SO2: 'SO', SW1: 'SW', SW2: 'SW', SW3: 'SW',
    WA1: 'WN', WA2: 'WS',                       // the two the prefix rule gets wrong
    WM1: 'WM', WM2: 'WM', WM3: 'WM',
  };
  function ldzOfZone(v) {
    const z = String(v == null ? '' : v).trim().toUpperCase();
    if (!z) return null;
    if (z in ZONE_LDZ) return ZONE_LDZ[z];
    // An unknown zone falls back to the prefix rather than refusing the row: a new zone is
    // far more likely than a new LDZ, and the prefix is right 36 times out of 38.
    const m = z.match(/^([A-Z]{2})/);
    return m ? m[1] : null;
  }

  // ── Adapter 6: TotalEnergies gas ─────────────────────────────────────────────────────
  //
  // Nine columns and no surprises, which after British Gas is a relief.
  //
  //   PRODUCT_NAME  9_NE_NE1_B_20347   band index _ LDZ _ exit zone _ B _ price id
  //   REGION        the exit zone, same as field 3 of PRODUCT_NAME
  //   AQ_MIN/MAX    exact, non-overlapping, 0 to 292,999
  //   CONTRACT_LENGTH  months: 12, 24, 36, 48, 60
  //   VALID_FROM    the first day this price can start. 13 monthly windows on acquisition,
  //                 55 on renewal, and every grid cell carries all of them.
  //   VALID_TO      the LAST possible contract end, capped at 2032-03-08 where the curve
  //                 runs out. NOT the end of the start window, which is why it is ignored:
  //                 3,192 of 29,640 acquisition rows would give a nonsense window if it were.
  //   STANDING_CHARGE  p/day, banded by AQ: 50 / 150 / 200 / 250. Zero in the _UR files.
  //   FINAL_PRICE   p/kWh
  //
  // The _UR files are the same grid with the standing charge rolled into the unit rate:
  // STANDING_CHARGE is 0 on all 29,640 rows and FINAL_PRICE runs up to 12.80 against 9.18.
  // So sc_type comes from the figure, never from the filename.
  //
  // One real gap in their grid: the bands stop at 73,199 and restart at 73,201, so a meter
  // at exactly 73,200 kWh matches nothing. That is TotalEnergies' own boundary (the small/
  // large supply point threshold) and the honest answer is no price, not a guessed one.

  function parseTotalGas(rows, supplierKey, saleScope, onRow, onRefuse, meta) {
    const header = rows[0];
    const A = accessor(header);
    for (const need of ['productname', 'region', 'aqmin', 'aqmax', 'contractlength',
                        'validfrom', 'standingcharge', 'finalprice']) {
      if (!A.has(need)) throw new Error(`not a TotalEnergies gas layout, missing ${need}`);
    }

    // One pass for the windows, because a ladder cannot be built a row at a time.
    const starts = [];
    for (let n = 1; n < rows.length; n++) {
      if (rows[n] && rows[n].length) starts.push(toDate(A.get(rows[n], 'validfrom')));
    }
    const ladder = startWindowLadder(starts);
    const sorted = [...new Set(starts.filter(Boolean))].sort();
    meta.window_open = sorted[0] || null;
    meta.window_close = sorted.length ? ladder.get(sorted[sorted.length - 1]) : null;

    for (let n = 1; n < rows.length; n++) {
      const row = rows[n];
      if (!row || !row.some((c) => c !== null && c !== undefined && c !== '')) continue;
      const g = (...names) => A.get(row, ...names);
      try {
        const r = blankRow(supplierKey, 'gas');
        r.sale_type = saleScope || 'any';
        r.rate_structure = 'single';

        const term = toNum(g('contractlength'));
        if (term == null) throw new Refuse('no contract length');
        r.term_months = Math.round(term);

        const zone = String(g('region') || '').trim().toUpperCase();
        if (!zone) throw new Refuse('no region');
        r.exit_zone = zone;

        // The LDZ is field 2 of PRODUCT_NAME. Cross-check it against the zone rather than
        // trusting either alone: a mismatch means the composite name has been re-cut.
        const pn = String(g('productname') || '').trim();
        r.product_code = pn || null;
        const parts = pn.split('_');
        const ldzFromName = parts.length >= 3 ? parts[1].toUpperCase() : null;
        const ldzFromZone = ldzOfZone(zone);
        if (ldzFromName && ldzFromZone && ldzFromName !== ldzFromZone) {
          throw new Refuse(`LDZ disagrees: "${ldzFromName}" in the product name, `
                         + `"${ldzFromZone}" from region ${zone}`);
        }
        r.ldz = ldzFromName || ldzFromZone;

        r.aq_min = toNum(g('aqmin'));
        r.aq_max = toNum(g('aqmax'));

        const from = toDate(g('validfrom'));
        if (!from) throw new Refuse('no valid-from date');
        r.start_date_min = from;
        r.start_date_max = ladder.get(from) || plusMonthsMinusDay(from, 1);

        r.standing_charge_p_day = sc(g('standingcharge'));
        r.unit_rate_p_kwh = rate(g('finalprice'));
        if (r.unit_rate_p_kwh == null) throw new Refuse('no unit rate on the row');
        // The figure decides, not the filename. A _UR file is the zero standing charge
        // product and says so by carrying 0.
        r.sc_type = (r.standing_charge_p_day === 0 || r.standing_charge_p_day == null)
          ? 'no_sc' : 'with_sc';
        r.payment_method = 'DD';
        r.product_name = r.sc_type === 'no_sc' ? 'Fixed (zero standing charge)' : 'Fixed';
        onRow(r);
      } catch (e) {
        if (e instanceof Refuse) onRefuse(n + 1, e.message); else throw e;
      }
    }
  }

  // ── Adapter 7: Corona gas ────────────────────────────────────────────────────────────
  //
  // 109 columns, of which 108 are a template nobody filled in.
  //
  // The scary part is the rate LADDER: Rate1_A through R9_D, sixty-four columns, a block
  // pricing model where one meter's consumption is split into bands each with its own
  // p/kWh. The canonical row holds ONE unit rate and cannot express that. Measured on the
  // real file: all 29,792 rows populate Rate1_A_PER_kWh and nothing else. So the row
  // collapses to a single rate — and any row that ever uses a second block is refused by
  // name rather than quietly losing the blocks past the first.
  //
  // THE STANDING CHARGE IS IN POUNDS PER DAY, not pence, despite the column being called
  // DYLY_STDG_CHRG and every other supplier publishing pence. Confirmed by CES and by the
  // arithmetic: at a 55,000 kWh EA1 site the raw figure is 5.46, and 546 p/day alongside
  // Corona's 5.02 p/kWh unit rate gives GBP 4,754 a year, against SSE at GBP 5,087 and
  // Ecotricity at GBP 3,720. Read as pence it would be GBP 2,781 and Corona would win every
  // gas quote in the portfolio by a quarter.
  //
  // Ignored on purpose: DELPHISTART / DELPHIEND are a credit-score gate and CES never
  // credit checks. Recorded here as an explicit decision, not dropped silently.

  // 19 Dec 2026: Corona sell two gas products, Fixed (fixed for the term, nothing passed through) and Standard
  // (transportation and the other industry costs included, but passed through if they rise past what is included),
  // as their 17 Dec 2026 product notes define them. The file calls them F and FF. FF is the dearer on every one of the
  // 47,500 like-for-like pairs in the 17 Dec book (its standing charge 1 to 720 p/day higher), which is Fixed's place:
  // the product that carries no pass-through costs more. Before this F was named "Fixed" and FF "Fixed FF", so Corona's
  // Standard was quoted as Fixed and their Fixed never showed (Zak). Read as stated, not confirmed by Corona.
  const CORONA_GAS_PRODUCT = { f: 'Standard', ff: 'Fixed', standard: 'Standard (deemed)' };

  function parseCoronaGas(rows, supplierKey, onRow, onRefuse, meta) {
    const header = rows[0];
    const A = accessor(header);
    for (const need of ['dnoexitzone', 'fixedrateperiod', 'minconsumption', 'maxconsumption',
                        'rate1aperkwh', 'dylystdgchrg']) {
      if (!A.has(need)) throw new Error(`not a Corona gas layout, missing ${need}`);
    }
    // Every rate-block column past the first, matched on the raw header text, so a file
    // that starts using block pricing is caught rather than losing the later blocks.
    const blockCols = header
      .map((h, i) => [String(h == null ? '' : h), i])
      .filter(([h]) => /^(Rate[1-9]|R9)_[B-D]_PER_kWh$/i.test(h.trim()))
      .map(([, i]) => i);

    // The ledger shows the supply-start window this book covers, so record the span across
    // all three of Corona's windows rather than leaving it blank.
    const ssd = [], lsd = [];
    for (let n = 1; n < rows.length; n++) {
      if (!rows[n] || !rows[n].length) continue;
      const a = toDate(A.get(rows[n], 'firstssd')), b = toDate(A.get(rows[n], 'lastssd'));
      if (a) ssd.push(a); if (b) lsd.push(b);
    }
    meta.window_open = ssd.length ? ssd.sort()[0] : null;
    meta.window_close = lsd.length ? lsd.sort()[lsd.length - 1] : null;

    for (let n = 1; n < rows.length; n++) {
      const row = rows[n];
      if (!row || !row.some((c) => c !== null && c !== undefined && c !== '')) continue;
      const g = (...names) => A.get(row, ...names);
      try {
        const extra = blockCols.filter((i) => { const v = toNum(row[i]); return v != null && v !== 0; });
        if (extra.length) {
          throw new Refuse(`row uses ${extra.length} rate block(s) past the first — `
                         + 'block pricing cannot be expressed as one unit rate');
        }

        const r = blankRow(supplierKey, 'gas');
        r.sale_type = 'any';                 // no acquisition/renewal split in this file
        r.rate_structure = 'single';

        const term = toNum(g('fixedrateperiod'));
        if (term == null) throw new Refuse('no fixed rate period');
        r.term_months = Math.round(term);

        const zone = String(g('dnoexitzone') || '').trim().toUpperCase();
        if (!zone) throw new Refuse('no exit zone');
        r.exit_zone = zone;
        r.ldz = ldzOfZone(zone);           // LLFC and MTC are 'None' on every row

        r.aq_min = toNum(g('minconsumption'));
        r.aq_max = toNum(g('maxconsumption'));
        r.start_date_min = toDate(g('firstssd'));
        r.start_date_max = toDate(g('lastssd'));
        r.quote_valid_from = toDate(g('onsalefrom'));
        r.quote_valid_to = toDate(g('onsaleto'));

        r.unit_rate_p_kwh = rate(g('rate1aperkwh'));
        if (r.unit_rate_p_kwh == null) throw new Refuse('no unit rate on the row');

        // POUNDS per day -> pence per day. See the note above; this x100 is the whole
        // difference between Corona being competitive and Corona winning everything.
        const scRaw = toNum(g('dylystdgchrg'));
        r.standing_charge_p_day = scRaw == null ? null : sc(Math.round(scRaw * 100 * 1e4) / 1e4);
        r.sc_type = (r.standing_charge_p_day === 0) ? 'no_sc' : 'with_sc';

        const pt = key(g('producttype'));
        r.product_name = CORONA_GAS_PRODUCT[pt] || String(g('producttype') || '').trim() || null;
        r.product_code = String(g('suppliertariffcode') || '').trim() || null;
        r.green = toBool(g('renewableenergy'));
        r.amr = toBool(g('amr'));
        r.payment_method = 'DD';
        onRow(r);
      } catch (e) {
        if (e instanceof Refuse) onRefuse(n + 1, e.message); else throw e;
      }
    }
  }

  // ── Adapter 8: Corona power ──────────────────────────────────────────────────────────
  //
  // Twenty-four honest columns. Two things need care.
  //
  // The distributor is given ONLY as a GSP group letter (_A to _P), so it goes through
  // GSP_TO_DNO above, which is measured rather than counted.
  //
  // The rate structure is prose with the band glued on the end: "Small Non Domestic
  // Evening Weekend - Band 1". The band is also in its own column, and the two agree on
  // every row, so the column is used and the suffix stripped.
  //
  // Band N is NOT a TCR band. It is the non-domestic aggregated / related-MPAN case (616
  // rows). Those are refused: a null band would match every meter in the portfolio.
  //
  // Rate 1/2/3 map differently per structure, and the structure is taken from WHICH RATES
  // ARE PRESENT, not from the label. 224 of the 1,904 rows labelled three-rate carry only
  // two rates, and calling those a three-rate tariff would put a night rate in an
  // evening/weekend box.

  const CORONA_PWR_STRUCT = {
    'small non domestic unrestricted':                   'single',
    'standard small non domestic two rate':              'day_night',
    'small non domestic evening weekend':                'eve_weekend',
    'small non domestic three rate evening weekend':     'day_night_ew',
    'non domestic off peak':                             'off_peak',
  };

  function parseCoronaPower(rows, supplierKey, onRow, onRefuse, meta) {
    const header = rows[0];
    const A = accessor(header);
    for (const need of ['supplyzone', 'profile', 'tarifflengthmonths', 'ratestructure',
                        'rate1pkwh', 'dailychargepday']) {
      if (!A.has(need)) throw new Error(`not a Corona power layout, missing ${need}`);
    }
    const ssd = [], lsd = [];
    for (let n = 1; n < rows.length; n++) {
      if (!rows[n] || !rows[n].length) continue;
      const a = toDate(A.get(rows[n], 'firstsupplystartdate'));
      const b = toDate(A.get(rows[n], 'lastsupplystartdate'));
      if (a) ssd.push(a); if (b) lsd.push(b);
    }
    meta.window_open = ssd.length ? ssd.sort()[0] : null;
    meta.window_close = lsd.length ? lsd.sort()[lsd.length - 1] : null;

    for (let n = 1; n < rows.length; n++) {
      const row = rows[n];
      if (!row || !row.some((c) => c !== null && c !== undefined && c !== '')) continue;
      const g = (...names) => A.get(row, ...names);
      try {
        const r = blankRow(supplierKey, 'electricity');
        r.sale_type = 'any';

        const term = toNum(g('tarifflengthmonths'));
        if (term == null) throw new Refuse('no tariff length');
        r.term_months = Math.round(term);

        r.dno_id = gspToDno(g('supplyzone'));
        r.gsp_group = String(g('supplyzone') || '').trim().replace(/^_/, '') || null;
        const pc = toNum(g('profile'));
        r.profile_class = pc == null ? null : Math.round(pc);

        const bandTxt = String(g('band') || '').trim();
        if (/^band\s*n$/i.test(bandTxt)) {
          throw new Refuse('Band N is the aggregated related-MPAN tariff, not a TCR band');
        }
        r.tcr_band = tcrBand(bandTxt);

        r.aq_min = toNum(g('minimumconsumptionkwh'));
        r.aq_max = toNum(g('maximumconsumptionkwh'));
        r.start_date_min = toDate(g('firstsupplystartdate'));
        r.start_date_max = toDate(g('lastsupplystartdate'));
        r.quote_valid_from = toDate(g('onsalefrom'));
        r.quote_valid_to = toDate(g('onsaleto'));

        const label = String(g('ratestructure') || '').trim()
          .replace(/\s*-\s*(band\s*\d|band\s*n|non-domestic aggregated.*)$/i, '')
          .toLowerCase().replace(/\s+/g, ' ');
        const declared = CORONA_PWR_STRUCT[label];
        if (!declared) throw new Refuse(`unmapped Corona rate structure "${g('ratestructure')}"`);

        const r1 = rate(g('rate1pkwh')), r2 = rate(g('rate2pkwh')), r3 = rate(g('rate3pkwh'));
        if (r1 == null) throw new Refuse('no unit rate on the row');
        if (declared === 'single') { r.unit_rate_p_kwh = r1; r.rate_structure = 'single'; }
        else if (declared === 'off_peak') {
          // One rate covering the whole supply. It goes in the unit rate so it can actually
          // be priced; rate_structure still says off_peak so the matcher knows what it is.
          r.unit_rate_p_kwh = r1; r.rate_structure = 'off_peak';
        } else if (declared === 'eve_weekend') {
          r.unit_rate_p_kwh = r1; r.eve_weekend_p_kwh = r2;
          r.rate_structure = r2 == null ? 'single' : 'eve_weekend';
        } else if (declared === 'day_night') {
          r.day_rate_p_kwh = r1; r.night_rate_p_kwh = r2;
          if (r2 == null) { r.unit_rate_p_kwh = r1; r.day_rate_p_kwh = null; r.rate_structure = 'single'; }
          else r.rate_structure = 'day_night';
        } else {
          // Three-rate. Downgrade to two if the third rate is not there, because 224 rows
          // labelled three-rate carry only two.
          r.day_rate_p_kwh = r1; r.night_rate_p_kwh = r2; r.eve_weekend_p_kwh = r3;
          r.rate_structure = r3 == null ? (r2 == null ? 'single' : 'day_night') : 'day_night_ew';
          if (r2 == null) { r.unit_rate_p_kwh = r1; r.day_rate_p_kwh = null; }
        }

        r.standing_charge_p_day = sc(g('dailychargepday'));
        r.sc_type = (r.standing_charge_p_day === 0) ? 'no_sc' : 'with_sc';
        r.green = toBool(g('greentariff'));
        r.product_name = String(g('producttype') || '').trim() || null;   // Fixed / Standard
        r.product_code = String(g('tariffcode') || '').trim() || null;
        r.payment_method = String(g('payment') || '').trim() || null;
        onRow(r);
      } catch (e) {
        if (e instanceof Refuse) onRefuse(n + 1, e.message); else throw e;
      }
    }
  }

  // ── Adapter 8b: Corona power, the MHHS layout (from 19 Oct 2026) ─────────────────────
  //
  // Same 24 column names plus one, but Profile and Rate Structure are EMPTY on every row,
  // "Daily Charge pence/day" is renamed, an availability charge arrives in £/kVA/month, and
  // everything that identifies a tariff moved into its NAME and CODE:
  //
  //   "12 - Months - Smart Fixed - Green - Non-Domestic Aggregated or CT Band 3 - Two Rate"
  //   "End of Curve - Advanced Standard - LV Site Specific Band 2 - Evening Weekend"
  //   code "16_WC_3_DN__F_G_S_1A_1.0"   distributor _ segment _ band _ structure _ ...
  //
  // Measured on CE_PPB_Broker_Flat File_MHHS_20261102.xlsb (106,920 rows):
  //  * Smart and Advanced meters share every unit rate and differ ONLY in the standing charge
  //    (Advanced 27 to 28 p/day dearer, all 53,460 pairs). They load as different products,
  //    "Smart Fixed" and "Advanced Fixed", and are never folded together: folded, the smaller
  //    standing charge would win every quote, which is the TotalEnergies-SSC mistake again.
  //  * Loaded: whole-current non-domestic (WC: Band 1-4, and No Residual) and domestic
  //    aggregated with residual (DA, Band D), the desk's single-meter sites.
  //  * Refused by name: LV, LV-sub and HV "Site Specific" (37,180 rows, every one with an
  //    availability charge) are half-hourly CT sites priced by tender, and with no profile
  //    class left in the file nothing would keep them off a small meter; "related MPAN" (the
  //    aggregated related-meter tariff, Band R here); End of Curve (term "E": runs to a fixed
  //    end date the file does not give).
  //  * Band N now means NO RESIDUAL (it meant related MPAN in the old layout), so the band
  //    letter is read through the tariff name, never on its own.
  //  * Profile class went with MHHS, so profile_class stays null (fits any meter).
  //  * The band column and the band in the name agree on every row; the band in the code and
  //    the distributor in the code are cross-checked too, and a row where they disagree is
  //    refused rather than trusted.

  const CORONA_MHHS_STRUCT = {
    'unrestricted': 'single', 'two rate': 'day_night', 'evening weekend': 'eve_weekend',
    'three rate evening weekend': 'day_night_ew', 'off peak': 'off_peak',
  };
  const CORONA_MHHS_NAME = /^(?:\d+\s*-\s*months\s*-\s*)?(smart|advanced)\s+(fixed|standard)\s*-\s*(green\s*-\s*)?(.+?)\s*-\s*([a-z ]+)$/i;

  /** Is this header the MHHS power layout? (Profile / Rate Structure columns may still exist, empty.) */
  function isCoronaMhhs(A) {
    return A.has('tariffname') && A.has('tariffcode') && A.has('dailychargepenceday');
  }

  function parseCoronaPowerMhhs(rows, supplierKey, onRow, onRefuse, meta) {
    const header = rows[0];
    const A = accessor(header);
    for (const need of ['tariffname', 'tariffcode', 'tarifflengthmonths', 'supplyzone', 'band',
                        'rate1pkwh', 'dailychargepenceday', 'firstsupplystartdate']) {
      if (!A.has(need)) throw new Error(`not the Corona MHHS power layout, missing ${need}`);
    }
    const ssd = [], lsd = [];
    for (let n = 1; n < rows.length; n++) {
      if (!rows[n] || !rows[n].length) continue;
      const a = toDate(A.get(rows[n], 'firstsupplystartdate'));
      const b = toDate(A.get(rows[n], 'lastsupplystartdate'));
      if (a) ssd.push(a); if (b) lsd.push(b);
    }
    meta.window_open = ssd.length ? ssd.sort()[0] : null;
    meta.window_close = lsd.length ? lsd.sort()[lsd.length - 1] : null;

    for (let n = 1; n < rows.length; n++) {
      const row = rows[n];
      if (!row || !row.some((c) => c !== null && c !== undefined && c !== '')) continue;
      const g = (...names) => A.get(row, ...names);
      try {
        const name = String(g('tariffname') || '').trim();
        const code = String(g('tariffcode') || '').trim();
        const tok = code.split('_');
        const seg = String(tok[1] || '').toUpperCase();

        if (/related\s*mpan/i.test(name)) {
          throw new Refuse('related-MPAN tariff (the aggregated related-meter case), not a TCR band');
        }
        if (/site\s*specific/i.test(name) || ['LV', 'LS', 'HV'].includes(seg)) {
          throw new Refuse('site-specific (half-hourly CT) tariff: priced by tender, not on the desk');
        }
        const termRaw = String(g('tarifflengthmonths') == null ? '' : g('tarifflengthmonths')).trim();
        if (/^e$/i.test(termRaw) || /^end of curve/i.test(name)) {
          throw new Refuse('End of Curve contract: it runs to a fixed end date, not a term');
        }
        const term = toNum(termRaw);
        if (term == null) throw new Refuse('no tariff length');

        const m = name.match(CORONA_MHHS_NAME);
        if (!m) throw new Refuse(`unrecognised Corona tariff name "${name}"`);
        const meterType = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
        const productType = m[2].charAt(0).toUpperCase() + m[2].slice(1).toLowerCase();
        const segment = m[4];
        const declared = CORONA_MHHS_STRUCT[m[5].trim().toLowerCase()];
        if (!declared) throw new Refuse(`unmapped Corona rate structure "${m[5].trim()}"`);

        const r = blankRow(supplierKey, 'electricity');
        r.sale_type = 'any';
        r.term_months = Math.round(term);

        // The letters changed meaning with this layout: here N is NO RESIDUAL ("Non-Domestic
        // Aggregated or CT No Residual", 3,300 rows, all Band N) and R is the related-MPAN case
        // (refused above by name). The old layout used N for related MPAN. The NAME decides.
        const bandTxt = String(g('band') || '').trim();
        if (/no\s*residual/i.test(segment)) r.tcr_band = 'no_residual';
        else if (/^band\s*d$/i.test(bandTxt)) r.tcr_band = 'domestic';
        else if (/^band\s*[nr]$/i.test(bandTxt)) throw new Refuse(`band "${bandTxt}" on a tariff that is neither no-residual nor related-MPAN: "${segment}"`);
        else r.tcr_band = tcrBand(bandTxt);
        if (!r.tcr_band) throw new Refuse('no TCR band on the row');
        const nb = segment.match(/band\s*(\d)/i);
        if (nb && r.tcr_band !== 'band_' + nb[1]) {
          throw new Refuse(`band column "${bandTxt}" disagrees with the tariff name "${segment}"`);
        }
        if (/domestic aggregated/i.test(segment) && !/non-?\s*domestic/i.test(segment) && r.tcr_band !== 'domestic') {
          throw new Refuse(`domestic aggregated tariff with band "${bandTxt}"`);
        }

        r.dno_id = gspToDno(g('supplyzone'));
        if (/^\d{2}$/.test(tok[0] || '') && tok[0] !== r.dno_id) {
          throw new Refuse(`distributor disagrees: supply zone says ${r.dno_id}, tariff code says ${tok[0]}`);
        }
        r.gsp_group = String(g('supplyzone') || '').trim().replace(/^_/, '') || null;
        r.profile_class = null;

        r.aq_min = toNum(g('minimumconsumptionkwh'));
        r.aq_max = toNum(g('maximumconsumptionkwh'));
        r.start_date_min = toDate(g('firstsupplystartdate'));
        r.start_date_max = toDate(g('lastsupplystartdate'));
        if (!r.start_date_min) throw new Refuse('no first supply start date');
        r.quote_valid_from = toDate(g('onsalefrom'));
        r.quote_valid_to = toDate(g('onsaleto'));

        const r1 = rate(g('rate1pkwh')), r2 = rate(g('rate2pkwh')), r3 = rate(g('rate3pkwh'));
        if (r1 == null) throw new Refuse('no unit rate on the row');
        if (declared === 'single') { r.unit_rate_p_kwh = r1; r.rate_structure = 'single'; }
        else if (declared === 'off_peak') { r.unit_rate_p_kwh = r1; r.rate_structure = 'off_peak'; }
        else if (declared === 'eve_weekend') {
          r.unit_rate_p_kwh = r1; r.eve_weekend_p_kwh = r2;
          r.rate_structure = r2 == null ? 'single' : 'eve_weekend';
        } else if (declared === 'day_night') {
          if (r2 == null) { r.unit_rate_p_kwh = r1; r.rate_structure = 'single'; }
          else { r.day_rate_p_kwh = r1; r.night_rate_p_kwh = r2; r.rate_structure = 'day_night'; }
        } else {
          r.day_rate_p_kwh = r1; r.night_rate_p_kwh = r2; r.eve_weekend_p_kwh = r3;
          r.rate_structure = r3 == null ? (r2 == null ? 'single' : 'day_night') : 'day_night_ew';
          if (r2 == null) { r.unit_rate_p_kwh = r1; r.day_rate_p_kwh = null; }
        }

        r.standing_charge_p_day = sc(g('dailychargepenceday'));
        r.sc_type = (r.standing_charge_p_day === 0) ? 'no_sc' : 'with_sc';
        // £/kVA/month to p/kVA/month (x100). Only site-specific rows carry one, and those are
        // refused above, so on a loaded row this is 0 and stays empty.
        const cap = toNum(g('availibilitystandingchargekvamonth', 'availabilitystandingchargekvamonth'));
        if (cap) r.capacity_p_kva_month = bounded(Math.round(cap * 100 * 1e6) / 1e6, 1, 20000, 'capacity p/kVA/month');
        r.green = toBool(g('greentariff'));
        if (r.green == null) r.green = !!m[3];
        r.product_name = `${meterType} ${productType}`;        // "Smart Fixed", "Advanced Standard"
        r.product_code = code || null;
        r.payment_method = String(g('payment') || '').trim() || null;
        onRow(r);
      } catch (e) {
        if (e instanceof Refuse) onRefuse(n + 1, e.message); else throw e;
      }
    }
  }

  // ── Adapter 9: Ecotricity ────────────────────────────────────────────────────────────
  //
  // Small, clean, and the only supplier here with NO TERM COLUMN. The term is the gap
  // between Start Date and End Date, which gives 12/18/24 on power and 12/18/24/30/36 on
  // gas. Those 18 and 30 month terms are real products and the portal has to offer them.
  //
  // Power carries the distributor id outright (the "Digit code" column), which is where
  // GSP_TO_DNO above was measured from. It also carries an "Other LLFs" column listing
  // every LLFC that shares the price — 1,824 of 2,688 rows have a list. That is ignored on
  // purpose: Ecotricity states the TCR band directly, the band is what the matcher uses,
  // and exploding one row into six LLFC rows would multiply the book for nothing.
  //
  // Gas is keyed on LDZ and EUC only, with no exit zone at all, so exit_zone stays null and
  // matches any zone within the LDZ. That is Ecotricity's own granularity, not a gap.

  function parseEcotricity(rows, supplierKey, fuel, onRow, onRefuse, meta) {
    const header = rows[0];
    const A = accessor(header);
    const isGas = A.has('euc') || fuel === 'gas';
    if (isGas) {
      for (const need of ['startdate', 'enddate', 'ldz', 'unitrate', 'standingcharge']) {
        if (!A.has(need)) throw new Error(`not an Ecotricity gas layout, missing ${need}`);
      }
    } else {
      for (const need of ['pc', 'digitcode', 'banding', 'scpday']) {
        if (!A.has(need)) throw new Error(`not an Ecotricity power layout, missing ${need}`);
      }
    }

    const startKey = isGas ? 'startdate' : 'startdate';
    const starts = [];
    for (let n = 1; n < rows.length; n++) {
      if (rows[n] && rows[n].length) starts.push(toDate(A.get(rows[n], startKey)));
    }
    const ladder = startWindowLadder(starts);
    const sorted = [...new Set(starts.filter(Boolean))].sort();
    meta.window_open = sorted[0] || null;
    meta.window_close = sorted.length ? ladder.get(sorted[sorted.length - 1]) : null;

    for (let n = 1; n < rows.length; n++) {
      const row = rows[n];
      if (!row || !row.some((c) => c !== null && c !== undefined && c !== '')) continue;
      const g = (...names) => A.get(row, ...names);
      try {
        const r = blankRow(supplierKey, isGas ? 'gas' : 'electricity');
        r.sale_type = 'any';
        // Ecotricity is a 100% renewable supplier; every row is green whether it says so
        // or not, and the file does not say so.
        r.green = true;

        const from = toDate(g(startKey));
        const to = toDate(g('enddate'));
        if (!from) throw new Refuse('no start date');
        r.term_months = termFromDates(from, to);
        r.start_date_min = from;
        r.start_date_max = ladder.get(from) || plusMonthsMinusDay(from, 1);

        if (isGas) {
          r.rate_structure = 'single';
          r.ldz = String(g('ldz') || '').trim().toUpperCase() || null;
          if (!r.ldz) throw new Refuse('no LDZ');
          r.product_code = String(g('euc') || '').trim() || null;
          r.aq_min = toNum(g('lowerband'));
          r.aq_max = toNum(g('upperband'));
          r.unit_rate_p_kwh = rate(g('unitrate'));
          r.standing_charge_p_day = sc(g('standingcharge'));
          if (r.unit_rate_p_kwh == null) throw new Refuse('no unit rate on the row');
        } else {
          const pc = toNum(g('pc'));
          r.profile_class = pc == null ? null : Math.round(pc);
          r.dno_id = dnoId(g('digitcode'));
          r.gsp_group = String(g('region') || '').trim().replace(/^_/, '') || null;
          r.tcr_band = tcrBand(g('banding'));
          r.product_code = String(g('llfc') || '').trim() || null;
          r.standing_charge_p_day = sc(g('scpday'));

          const single = rate(g('singleur'));
          const day = rate(g('dayur'));
          const night = rate(g('nightur'));
          if (day != null && night != null) {
            r.day_rate_p_kwh = day; r.night_rate_p_kwh = night; r.rate_structure = 'day_night';
          } else if (single != null) {
            r.unit_rate_p_kwh = single; r.rate_structure = 'single';
          } else {
            throw new Refuse('no unit rate on the row');
          }
        }
        r.sc_type = (r.standing_charge_p_day === 0) ? 'no_sc' : 'with_sc';
        r.product_name = 'Ecotricity Fixed';
        onRow(r);
      } catch (e) {
        if (e instanceof Refuse) onRefuse(n + 1, e.message); else throw e;
      }
    }
  }

  // ── Adapter 10: SSE ──────────────────────────────────────────────────────────────────
  //
  // Power on sheet OutputFile, gas on sheet SSE Choice. Both carry an explicit Term, so no
  // date arithmetic. The start date on a row is NOT the first day of its window: it is the
  // LAST month that price covers (see sseWindows below, 15 Dec 2026).
  //
  // The five tariff structure codes are mapped from SSE's OWN descriptions and from which
  // rate columns each one actually fills, checked on the real file:
  //
  //   NHH_UNREST  "NHH unrestricted"                        Unrestricted            -> single
  //   NHH_DN      "NHH day/night"                           Day + Night             -> day_night
  //   NHH_DN_EW   "NHH weekday/night/evening & weekend"     Weekday + Night + E&W   -> day_night_ew
  //   NHH_EWN_WD  "NHH evening, weekend & night / weekday"  Weekday + Non Weekday   -> day_night
  //   OFF_PEAK    "NHH off-peak"                            Off Peak                -> off_peak
  //
  // NHH_EWN_WD deserves its note. It is a TWO register tariff where register two is
  // everything that is not a weekday, so it is a day/night shape with an unusual split, not
  // an evening-and-weekend tariff. Mapped here rather than in the shared STRUCT table
  // precisely because the shared table is used by the BKF parser for four other suppliers
  // and this column semantics is SSE's alone. Anyone quoting one should know the 70/30 day
  // split assumption is doing more work than usual.
  //
  // TCR Band arrives as "LV No MIC 1", so the band number is taken and the voltage recorded
  // separately: these are all LV supplies with no maximum import capacity.

  const SSE_STRUCT = {
    nhh_unrest: 'single',
    nhh_dn:     'day_night',
    nhh_dn_ew:  'day_night_ew',
    nhh_ewn_wd: 'day_night',
    off_peak:   'off_peak',
  };

  /**
   * SSE start-date label -> [first, last] day of the supply-start window it prices.
   *
   * SSE's start date is the LAST month a price covers, not the first. Their weekly email
   * states the windows outright, and the 30 Nov and 14 Dec 2026 emails both say:
   *
   *   Electric January 2027   covers starts from December 2026 to January 2027
   *   Electric April 2027     covers starts from February 2027 to April 2027
   *   Gas matrices            cover starts from December 2026 to April 2027
   *
   * while the files carry 2027-01-01 and 2027-04-01 (power) and 2027-01-01 .. 2027-04-01
   * monthly (gas). Read as the first day of a window (the old ladder), a December start got
   * no SSE price at all, a February or March start got the January price instead of the
   * April one, and a May or June start got the April price, which SSE does not offer.
   *
   * So: a label covers every month after the previous label up to and including its own
   * month, and the first label also covers the month before it. That reproduces both
   * published tables exactly, power and gas.
   */
  const firstOfMonth = (iso) => iso.slice(0, 7) + '-01';
  function sseWindows(dates) {
    const labels = [...new Set(dates.filter(Boolean).map(firstOfMonth))].sort();
    const out = new Map();
    for (let i = 0; i < labels.length; i++) {
      const start = i === 0 ? addMonths(labels[0], -1) : addMonths(labels[i - 1], 1);
      out.set(labels[i], [start, plusMonthsMinusDay(labels[i], 1)]);
    }
    return { get: (iso) => (iso ? out.get(firstOfMonth(iso)) : undefined), labels, map: out };
  }

  function parseSse(rows, supplierKey, fuel, onRow, onRefuse, meta) {
    const header = rows[0];
    const A = accessor(header);
    const isGas = A.has('exitzone') || (!A.has('gspregion') && fuel === 'gas');
    if (isGas) {
      for (const need of ['term', 'exitzone', 'ldz', 'unitratepkwh']) {
        if (!A.has(need)) throw new Error(`not an SSE gas layout, missing ${need}`);
      }
    } else {
      for (const need of ['gspregion', 'profileclass', 'tariffstructure', 'term']) {
        if (!A.has(need)) throw new Error(`not an SSE power layout, missing ${need}`);
      }
    }

    const dateKey = isGas ? 'startdate' : 'startdate';
    const starts = [];
    for (let n = 1; n < rows.length; n++) {
      if (rows[n] && rows[n].length) starts.push(toDate(A.get(rows[n], dateKey)));
    }
    const windows = sseWindows(starts);
    const labs = windows.labels;
    meta.window_open = labs.length ? windows.map.get(labs[0])[0] : null;
    meta.window_close = labs.length ? windows.map.get(labs[labs.length - 1])[1] : null;

    for (let n = 1; n < rows.length; n++) {
      const row = rows[n];
      if (!row || !row.some((c) => c !== null && c !== undefined && c !== '')) continue;
      const g = (...names) => A.get(row, ...names);
      try {
        const r = blankRow(supplierKey, isGas ? 'gas' : 'electricity');
        r.sale_type = 'any';                 // SSE's matrix does not split acq from renewal

        const term = toNum(g('term'));
        if (term == null) throw new Refuse('no term');
        r.term_months = Math.round(term);

        const from = toDate(g(dateKey));
        if (!from) throw new Refuse('no start date');
        const win = windows.get(from);
        r.start_date_min = win[0];
        r.start_date_max = win[1];
        // Quotation and Matrix are SSE's own reference ids, and a broker being able to quote
        // the matrix number back to them is worth keeping.
        r.product_code = [String(g('matrix') || '').trim(), String(g('reference') || '').trim()]
          .filter(Boolean).join('/') || null;
        r.product_name = 'SSE Choice';

        if (isGas) {
          r.rate_structure = 'single';
          r.exit_zone = String(g('exitzone') || '').trim().toUpperCase() || null;
          r.ldz = String(g('ldz') || '').trim().toUpperCase() || null;
          r.aq_min = toNum(g('consumptionlowerband'));
          r.aq_max = toNum(g('consumptionupperband'));
          r.unit_rate_p_kwh = rate(g('unitratepkwh'));
          r.standing_charge_p_day = sc(g('standardchargeratepenceperday', 'standardchargerate'));
          if (r.unit_rate_p_kwh == null) throw new Refuse('no unit rate on the row');
        } else {
          r.dno_id = dnoId(g('gspregion'));
          const pcTxt = String(g('profileclass') || '');
          const pcm = pcTxt.match(/(\d)/);
          if (!pcm) throw new Refuse(`cannot read a profile class from "${pcTxt}"`);
          r.profile_class = Number(pcm[1]);

          const bandTxt = String(g('tcrband') || '').trim();
          r.tcr_band = tcrBand(bandTxt);
          if (/no\s*mic/i.test(bandTxt)) r.voltage_level = 'LV_noMIC';
          else if (/^lv[\s-]*sub/i.test(bandTxt)) r.voltage_level = 'LV-SUB';
          else if (/^lv/i.test(bandTxt)) r.voltage_level = 'LV';

          r.aq_min = toNum(g('minconsumption'));
          r.aq_max = toNum(g('maxconsumption'));
          r.standing_charge_p_day = sc(g('standingchargeratepenceperday', 'standingchargerate'));

          const raw = String(g('tariffstructure') || '').trim().toUpperCase();
          if (!(raw.toLowerCase() in SSE_STRUCT)) {
            throw new Refuse(`unmapped SSE tariff structure "${raw}"`);
          }

          const unrest  = rate(g('unrestrictedunitratepkwh', 'unrestrictedunitrate'));
          const day     = rate(g('dayunitratepkwh'));
          const night   = rate(g('nightunitratepkwh'));
          const weekday = rate(g('weekdayunitratepkwh'));
          const nonwd   = rate(g('nonweekdayunitratepkwh'));
          const ew      = rate(g('eveningweekendunitratepkwh'));
          const offpk   = rate(g('offpeakunitratepkwh'));

          if (raw === 'NHH_UNREST')      { r.unit_rate_p_kwh = unrest; r.rate_structure = 'single'; }
          else if (raw === 'OFF_PEAK')   { r.unit_rate_p_kwh = offpk;  r.rate_structure = 'off_peak'; }
          else if (raw === 'NHH_DN')     { r.day_rate_p_kwh = day; r.night_rate_p_kwh = night;
                                           r.rate_structure = 'day_night'; }
          else if (raw === 'NHH_DN_EW')  { r.day_rate_p_kwh = weekday; r.night_rate_p_kwh = night;
                                           r.eve_weekend_p_kwh = ew; r.rate_structure = 'day_night_ew'; }
          else if (raw === 'NHH_EWN_WD') { r.day_rate_p_kwh = weekday; r.night_rate_p_kwh = nonwd;
                                           r.rate_structure = 'day_night'; }
          else throw new Refuse(`unmapped SSE tariff structure "${raw}"`);

          if (['unit_rate_p_kwh', 'day_rate_p_kwh'].every((k) => r[k] == null)) {
            throw new Refuse(`no unit rate on the row for structure ${raw}`);
          }
        }
        r.sc_type = (r.standing_charge_p_day === 0) ? 'no_sc' : 'with_sc';
        onRow(r);
      } catch (e) {
        if (e instanceof Refuse) onRefuse(n + 1, e.message); else throw e;
      }
    }
  }

  // ── Adapter 11: TotalEnergies power ──────────────────────────────────────────────────
  //
  // The most detailed pricebook of the thirteen, and the biggest by an order of magnitude:
  // eight CSVs inside two .7z archives, 459 MB uncompressed, 4,212,736 rows.
  //
  //   PRODUCT_NAME  "YELG 2R B3 04_0153_2C"
  //                 DNO abbreviation, register count, TCR BAND, then PC_SSC_DUoS.
  //                 The band is ONLY here — there is no band column — so it is read out of
  //                 the name, and a name that does not carry one is refused rather than
  //                 quoted at a guessed band.
  //   DIST_ID       10-23, given outright
  //   PC            03 or 04
  //   SSC           215 distinct Standard Settlement Configurations
  //   DUOS_TARIFF_ID_CODES  131 distinct, sometimes several codes in one cell ("13 37 N10")
  //   MIN_CONS / MAX_CONS   11 consumption bands
  //   CONTRACT_LENGTH       12 / 24 / 36 / 48 / 60 months
  //   VALID_FROM    5 quarterly supply-start windows
  //   STANDING_CHARGE  p/day, 347 distinct values up to 1,078 — the TCR residual is in
  //                    here, which is why it is ten times a gas standing charge
  //   UNITS, DAY_UNITS, NIGHT_UNITS, EVE_WE_UNITS, WEEKDAY_UNITS, WINTER_EVE
  //
  // THE REGISTER COUNT IN THE NAME IS NOT RELIABLE, so it is not used. Measured on the
  // acquisition file: "2R" rows appear as day+night (245,300), as weekday+eve/weekend
  // (14,300) and as day+eve/weekend (6,600); "3R" rows appear with three registers (19,800)
  // and with only two (7,700); and 5,225 "1R" rows carry their single rate in NIGHT_UNITS
  // with everything else blank. So the structure is taken from WHICH COLUMNS ARE FILLED,
  // the same rule that stopped EDF pricing at nothing.
  //
  // WINTER_EVE is a sixth register (3,300 rows, 1%) and the canonical row has no column for
  // it. Those rows are refused BY NAME rather than loaded with the winter rate silently
  // dropped, which is how British Gas's 4/5/6-rate STOD rows are handled too.
  //
  // The eight files are one product each: acquisition or renewal, standard or _UR (zero
  // standing charge, rolled into the unit rate), plain or _ECO (green). Sale type and green
  // both come from the PRODUCT, because nothing in the rows says either.

  /**
   * How far ahead a TotalEnergies power supply-start window is worth keeping, in months.
   * CES quotes renewals up to two years out; TotalEnergies publishes four and a half.
   */
  const TE_HORIZON_MONTHS = 24;

  /** DNO abbreviation as TotalEnergies writes it, cross-checked against DIST_ID. */
  const TE_DNO_ABBR = {
    EELC: '10', EMEB: '11', LOND: '12', MANW: '13', MIDE: '14', NEEB: '15', NORW: '16',
    HYDE: '17', SPOW: '18', SEEB: '19', SOUT: '20', SWAE: '21', SWEB: '22', YELG: '23',
  };

  function parseTotalPower(rows, supplierKey, saleScope, green, onRow, onRefuse, meta) {
    const header = rows[0];
    const A = accessor(header);
    for (const need of ['productname', 'distid', 'pc', 'mincons', 'maxcons',
                        'contractlength', 'validfrom', 'standingcharge']) {
      if (!A.has(need)) throw new Error(`not a TotalEnergies power layout, missing ${need}`);
    }

    const starts = [];
    for (let n = 1; n < rows.length; n++) {
      if (rows[n] && rows[n].length) starts.push(toDate(A.get(rows[n], 'validfrom')));
    }
    const ladder = startWindowLadder(starts);
    const sorted = [...new Set(starts.filter(Boolean))].sort();
    meta.window_open = sorted[0] || null;

    // THE 24 MONTH HORIZON. TotalEnergies ships 5 quarterly start windows on acquisition
    // and NINETEEN on renewal, running to March 2031 — 300,564 rows per renewal file are
    // for supply starting more than two years out, and that far end of the curve is where
    // the nonsense lives: night rates of -1.0000, 0.6 and 0.8 p/kWh sitting beside day
    // rates of 22 to 24p on the 2031-03 rows.
    //
    // CES quotes renewals up to two years ahead, so anything past that is refused BY NAME.
    // It is 25% of the whole book and it is not a silent drop: the ledger shows the count
    // and the reason.
    const horizonEnd = sorted.length ? plusMonthsMinusDay(sorted[0], TE_HORIZON_MONTHS + 1) : null;
    const kept = sorted.filter((d) => !horizonEnd || d <= horizonEnd);
    meta.window_close = kept.length ? ladder.get(kept[kept.length - 1]) : null;

    for (let n = 1; n < rows.length; n++) {
      const row = rows[n];
      if (!row || !row.some((c) => c !== null && c !== undefined && c !== '')) continue;
      const g = (...names) => A.get(row, ...names);
      try {
        const r = blankRow(supplierKey, 'electricity');
        r.sale_type = saleScope || 'any';
        r.green = !!green;
        r.payment_method = 'DD';
        r.product_name = green ? 'Fixed ECO' : 'Fixed';

        const term = toNum(g('contractlength'));
        if (term == null) throw new Refuse('no contract length');
        r.term_months = Math.round(term);

        r.dno_id = dnoId(g('distid'));
        if (!r.dno_id) throw new Refuse('no distributor id');
        const pc = toNum(g('pc'));
        r.profile_class = pc == null ? null : Math.round(pc);

        // The band lives inside the product name and nowhere else. "YELG 2R B3 04_0153_2C".
        const pn = String(g('productname') || '').trim();
        // ── The SSC is a MATCHING DIMENSION, not a note. ────────────────────────────
        // It used to be folded into product_code as a human-readable breadcrumb because
        // meters carried no SSC to match it against. Measured once TE power was actually
        // loaded: of 13,255 distinct match keys (distributor + profile class + rate shape +
        // band + consumption band + term), **every single one** carried more than one
        // price, up to 120 behind one key, median spread 2.28 p/kWh — £912 a year on a
        // 40,000 kWh site, 26.84 p/kWh at worst. The fold then picked the cheapest, so
        // TotalEnergies won quotes at prices TotalEnergies would refuse.
        //
        // meters.ssc now exists (1,779 of 1,944 electricity meters), so the SSC goes in its
        // own column and the matcher uses it.
        const sscRaw = String(g('ssc') || '').trim();
        r.ssc = /^\d{1,4}$/.test(sscRaw) ? sscRaw.padStart(4, '0') : null;
        if (!r.ssc) throw new Refuse(`no SSC on a TotalEnergies power row ("${sscRaw}") — `
                                   + 'their prices differ by SSC and cannot be matched without it');
        r.product_code = [pn, r.ssc, String(g('duostariffidcodes') || '').trim()]
                         .filter(Boolean).join(' | ') || null;
        const parts = pn.split(/\s+/);
        const bm = pn.match(/\bB([1-4])\b/);
        if (!bm) throw new Refuse(`no TCR band in the product name "${pn}"`);
        r.tcr_band = 'band_' + bm[1];

        // Cross-check the DNO abbreviation against DIST_ID. They agree on every row today,
        // and if they ever stop the composite name has been re-cut and nothing else here
        // can be trusted either.
        const abbr = (parts[0] || '').toUpperCase();
        if (abbr in TE_DNO_ABBR && TE_DNO_ABBR[abbr] !== r.dno_id) {
          throw new Refuse(`distributor disagrees: "${abbr}" is ${TE_DNO_ABBR[abbr]}, `
                         + `DIST_ID says ${r.dno_id}`);
        }

        r.aq_min = toNum(g('mincons'));
        r.aq_max = toNum(g('maxcons'));

        const from = toDate(g('validfrom'));
        if (!from) throw new Refuse('no valid-from date');
        if (horizonEnd && from > horizonEnd) {
          throw new Refuse(`supply starts ${from}, past the ${TE_HORIZON_MONTHS} month `
                         + `horizon (${horizonEnd}) — that end of the curve carries `
                         + 'extrapolated rates');
        }
        r.start_date_min = from;
        r.start_date_max = ladder.get(from) || plusMonthsMinusDay(from, 3);

        r.standing_charge_p_day = sc(g('standingcharge'));
        r.sc_type = (r.standing_charge_p_day === 0) ? 'no_sc' : 'with_sc';

        // A winter evening register the canonical row cannot hold. Refuse rather than load
        // the row with that rate quietly missing.
        const winter = rate(g('wintereve', 'winterevunits'));
        if (winter != null) {
          throw new Refuse('has a WINTER_EVE register, which this engine does not price');
        }

        const single  = rate(g('units'));
        const day     = rate(g('dayunits'));
        const night   = rate(g('nightunits'));
        const ew      = rate(g('eveweunits'));
        const weekday = rate(g('weekdayunits'));

        // Structure from what is FILLED, never from the "1R"/"2R"/"3R" token, which
        // disagrees with the columns on 28,600 rows of the acquisition file alone.
        const filled = [
          ['unit', single], ['day', day], ['night', night], ['ew', ew], ['weekday', weekday],
        ].filter(([, v]) => v != null);
        if (!filled.length) throw new Refuse('no unit rate on the row');

        const has = (k) => filled.some(([n2]) => n2 === k);
        if (filled.length === 1) {
          // One register is a single rate whichever column it sits in: 5,225 rows put it in
          // NIGHT_UNITS with everything else blank.
          r.unit_rate_p_kwh = filled[0][1];
          r.rate_structure = 'single';
        } else if (has('day') && has('night') && has('ew')) {
          r.day_rate_p_kwh = day; r.night_rate_p_kwh = night; r.eve_weekend_p_kwh = ew;
          r.rate_structure = 'day_night_ew';
        } else if (has('night') && has('ew') && has('weekday')) {
          // Weekday plus night plus evening/weekend: the weekday register is the day one.
          r.day_rate_p_kwh = weekday; r.night_rate_p_kwh = night; r.eve_weekend_p_kwh = ew;
          r.rate_structure = 'day_night_ew';
        } else if (has('day') && has('night')) {
          r.day_rate_p_kwh = day; r.night_rate_p_kwh = night; r.rate_structure = 'day_night';
        } else if (has('weekday') && has('night')) {
          r.day_rate_p_kwh = weekday; r.night_rate_p_kwh = night; r.rate_structure = 'day_night';
        } else if (has('weekday') && has('ew')) {
          r.unit_rate_p_kwh = weekday; r.eve_weekend_p_kwh = ew; r.rate_structure = 'eve_weekend';
        } else if (has('day') && has('ew')) {
          r.unit_rate_p_kwh = day; r.eve_weekend_p_kwh = ew; r.rate_structure = 'eve_weekend';
        } else {
          throw new Refuse('unmapped register combination: '
                         + filled.map(([k]) => k).join('+'));
        }
        onRow(r);
      } catch (e) {
        if (e instanceof Refuse) onRefuse(n + 1, e.message); else throw e;
      }
    }
  }

  // ── Where the header row actually is ─────────────────────────────────────────────────
  //
  // Every supplier up to now put its column names on row 1. SEFE does not: the flat file
  // has a blank first row and a blank first column, and the matrix file has the issue date,
  // a group banner and a units row above its header. So the LAYOUT GATE was hashing a row
  // of empty cells, which would have registered "blank" as SEFE's fingerprint and then
  // matched any other file that also happened to start blank.
  //
  // The parser knows where its own header lives, so it says. Anything not listed keeps the
  // old behaviour of row 0.
  /**
   * Which row holds the column names.
   *
   * FOUND BY CONTENT, never by a row number. The first version of this used fixed indices
   * (5 for the matrix, 1 for the flat file) taken from reading the files in a spreadsheet,
   * and it broke instantly: the portal reads sheets with `blankrows: false`, which drops
   * SEFE's empty preamble rows and shifts everything up. A row number is a fact about how
   * the file was READ, not about the file.
   *
   * So: the header is the first row that names the columns this parser needs. Anything
   * above it is preamble and anything below is data.
   */
  // -- Adapter 13: Dyce Energy -----------------------------------------------------------
  //
  // Dyce publish one flat file per product on their pricing documents page (public
  // wp-content links). Their weekly "Price update" email carries no attachment, only a link
  // to that page.
  //
  //   Electricity: sheet "Broker Flat-File", 20 columns, one row per start month x term x
  //   distributor x profile class x rate structure x NDA band x EAC band.
  //     Type            Acquisition (the only value)
  //     Tariff ID       "Dec26-6M-Acq DY4 Gold Standard": month, term, sale, tier, product
  //     ProfileClass    3 on the single-rate rows, 4 on every two- and three-rate row
  //     Area Code       distributor id 10..23
  //     ratestructure   Standard / Day Night / Evening And Weekend / Evening Weekend And Night
  //     LLF_Band        "NDA Band 1".."NDA Band 4": the TCR residual band of a non-domestic
  //                     aggregated (LV, no MIC) supply, whatever the column is called.
  //                     Measured on the 14 Dec 2026 Gold book: the standing charge rises from a
  //                     median 158.6 p/day on band 1 to 613.0 on band 4 and the unit rates
  //                     differ by band on 18,793 of 22,400 price points, so it is a real
  //                     pricing dimension and is kept as tcr_band.
  //     EAC Min / Max   1,000 to 300,000 kWh; bigger sites are priced by tenders@
  //     Tariff Code     DY4 SR / TR DN / TR DE / MR, then Standard or Green
  //     Term            "6 Months".."36 Months"
  //     Start Date / End Date   the supply-start window itself, explicit. No ladder needed.
  //     Single / Day / Night / Evening/Weekend Rate   p/kWh; Standing charge electricity p/day
  //     Capacity_Rate, Metering_Charge   empty on every row. Refused if a value ever appears,
  //                     because nothing here would add it to a quote.
  //     Green           Standard / Green (Silver ships both)
  //
  //   Gas: sheet "Gas Broker Pricing", 14 columns: Type, Tariff ID, Ldz, ContractDuration,
  //   AQ Min / Max, Minimum/MaximumContractStartDate (the start window), Minimum/
  //   MaximumValidQuoteDate (a COPY of the start window on every row, so it says nothing
  //   about how long a quote stays good and is not read), Carbon_Offset, StandingCharge p/day,
  //   UnitRate p/kWh, Version (the book date). LDZ only, no exit zone.
  //
  // Products, from Dyce's own note of 14 Dec 2026: Gold is the core fixed contract; Advanced
  // Saver is the cheapest but takes one month's usage up front; Silver is for a Creditsafe
  // score of 30 to 49, electricity only, and only once Dyce have confirmed the customer. The
  // product comes from the Tariff ID, and a row naming none of the three is refused.

  const DYCE_STRUCT = {
    'standard':                  { rs: 'single',       regs: ['single'] },
    'day night':                 { rs: 'day_night',    regs: ['day', 'night'] },
    'evening and weekend':       { rs: 'eve_weekend',  regs: ['day', 'ew'] },
    'evening weekend and night': { rs: 'day_night_ew', regs: ['day', 'night', 'ew'] },
  };

  function dyceProduct(tariffId) {
    const s = ' ' + String(tariffId == null ? '' : tariffId).toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' ';
    if (/ adv(anced)? ?saver /.test(s)) return 'Advanced Saver';
    if (s.includes(' silver ')) return 'Silver';
    if (s.includes(' gold ')) return 'Gold';
    throw new Refuse(`cannot tell the Dyce product from the tariff id "${tariffId}"`);
  }

  function dyceGreen(v, what) {
    const k = String(v == null ? '' : v).trim().toLowerCase();
    if (k === 'standard' || k === '') return false;
    if (k === 'green') return true;
    throw new Refuse(`unmapped ${what} "${v}"`);
  }

  function parseDyce(rows, supplierKey, fuel, onRow, onRefuse, meta) {
    const A = accessor(rows[0] || []);
    const isGas = A.has('ldz') && A.has('contractduration');
    const need = isGas
      ? ['type', 'tariffid', 'ldz', 'contractduration', 'aqmin', 'aqmax', 'minimumcontractstartdate',
         'maximumcontractstartdate', 'standingcharge', 'unitrate']
      : ['type', 'tariffid', 'profileclass', 'areacode', 'ratestructure', 'llfband', 'eacmin', 'eacmax',
         'term', 'startdate', 'enddate', 'singlerate', 'dayrate', 'nightrate', 'eveningweekendrate',
         'standingchargeelectricity'];
    for (const k of need) {
      if (!A.has(k)) throw new Error(`not a Dyce ${isGas ? 'gas' : 'electricity'} flat file, missing ${k}`);
    }
    let open = null, close = null;
    for (let n = 1; n < rows.length; n++) {
      const row = rows[n];
      if (!row || !row.some((c) => c !== null && c !== undefined && c !== '')) continue;
      const g = (...names) => A.get(row, ...names);
      try {
        const r = blankRow(supplierKey, isGas ? 'gas' : 'electricity');
        r.sale_type = saleType(g('type'));
        const id = String(g('tariffid') || '').trim();
        r.product_name = dyceProduct(id);
        r.product_code = id || null;

        const from = toDate(g(isGas ? 'minimumcontractstartdate' : 'startdate'));
        const to = toDate(g(isGas ? 'maximumcontractstartdate' : 'enddate'));
        if (!from || !to) throw new Refuse('no supply-start window on the row');
        if (to < from) throw new Refuse(`start window ends (${to}) before it opens (${from})`);
        r.start_date_min = from;
        r.start_date_max = to;

        const termTxt = isGas ? g('contractduration') : g('term');
        const tm = String(termTxt == null ? '' : termTxt).match(/^\s*(\d{1,2})\s*(m|months?)?\s*$/i);
        if (!tm) throw new Refuse(`cannot read a term from "${termTxt}"`);
        r.term_months = Number(tm[1]);

        r.standing_charge_p_day = sc(g(isGas ? 'standingcharge' : 'standingchargeelectricity'));
        if (r.standing_charge_p_day == null) throw new Refuse('no standing charge on the row');

        if (isGas) {
          r.rate_structure = 'single';
          r.ldz = String(g('ldz') || '').trim().toUpperCase() || null;
          if (!r.ldz) throw new Refuse('no LDZ');
          r.aq_min = toNum(g('aqmin'));
          r.aq_max = toNum(g('aqmax'));
          r.unit_rate_p_kwh = rate(g('unitrate'));
          if (r.unit_rate_p_kwh == null) throw new Refuse('no unit rate on the row');
          r.green = dyceGreen(g('carbonoffset'), 'Carbon_Offset value');
        } else {
          r.dno_id = dnoId(g('areacode'));
          if (!r.dno_id) throw new Refuse('no distributor (Area Code)');
          const pc = toNum(g('profileclass'));
          if (pc == null) throw new Refuse('no profile class');
          r.profile_class = Math.round(pc);
          r.tcr_band = tcrBand(g('llfband'));
          if (!r.tcr_band) throw new Refuse('no NDA band');
          r.aq_min = toNum(g('eacmin'));
          r.aq_max = toNum(g('eacmax'));
          for (const k of ['capacityrate', 'meteringcharge']) {
            const v = toNum(g(k));
            if (v != null && v !== 0) throw new Refuse(`${k} carries ${v}, which nothing here would charge`);
          }
          const sKey = String(g('ratestructure') || '').trim().toLowerCase().replace(/\s+/g, ' ');
          const st = DYCE_STRUCT[sKey];
          if (!st) throw new Refuse(`unmapped Dyce rate structure "${g('ratestructure')}"`);
          const regs = {
            single: rate(g('singlerate')), day: rate(g('dayrate')),
            night: rate(g('nightrate')), ew: rate(g('eveningweekendrate')),
          };
          const filled = Object.keys(regs).filter((k) => regs[k] != null).sort().join('+');
          if (filled !== [...st.regs].sort().join('+')) {
            throw new Refuse(`structure ${sKey} expects ${st.regs.join('+')} but the row fills ${filled || 'nothing'}`);
          }
          r.rate_structure = st.rs;
          if (st.rs === 'single') r.unit_rate_p_kwh = regs.single;
          else {
            r.day_rate_p_kwh = regs.day;
            r.night_rate_p_kwh = regs.night;
            r.eve_weekend_p_kwh = regs.ew;
          }
          r.green = dyceGreen(g('green'), 'Green value');
        }
        r.sc_type = r.standing_charge_p_day === 0 ? 'no_sc' : 'with_sc';
        if (!open || from < open) open = from;
        if (!close || to > close) close = to;
        onRow(r);
      } catch (e) {
        if (e instanceof Refuse) onRefuse(n + 1, e.message); else throw e;
      }
    }
    meta.window_open = open;
    meta.window_close = close;
    if (isGas) {
      for (let n = 1; n < rows.length && !meta.version; n++) {
        const v = toDate(A.get(rows[n] || [], 'version'));
        if (v) meta.version = v;
      }
    }
  }

  function headerRowIndex(parserKey, rows, sheetName) {
    if (parserKey === 'sefe') return sefeHeaderRow(rows);
    return 0;
  }

  /** The row that carries 'band' and 'ldz'. -1 if this is not a SEFE price sheet. */
  function sefeHeaderRow(rows) {
    for (let i = 0; i < Math.min(30, rows.length); i++) {
      const cells = (rows[i] || []).map(c => key(c));
      if (cells.includes('band') && cells.includes('ldz')) return i;
    }
    return -1;
  }

  /**
   * matrix or flat, decided on the HEADER'S OWN COLUMNS.
   *
   * Not on the sheet name and not on the filename: the flat file's sheet is called
   * "3. Flatfile excl. zero SC" and that leading number is exactly the sort of thing a
   * supplier renumbers between releases.
   */
  function sefeShape(rows, sheetName) {
    const h = sefeHeaderRow(rows);
    if (h >= 0) {
      const cells = (rows[h] || []).map(c => key(c));
      if (cells.includes('contractstartmonths')) return 'matrix';
      if (cells.includes('contractstartdatefrom')) return 'flat';
    }
    // Fall back to the names only if the header is unreadable.
    if (/matrix\s*prices/i.test(String(sheetName || ''))) return 'matrix';
    return 'flat';
  }

  // ── Adapter 12: SEFE Energy, gas only ────────────────────────────────────────────────
  //
  // SEFE send the same prices twice, in two shapes, and the pair cross-validate perfectly:
  // all 9,880 rows of the flat file are identical to the matrix file's Standard rates, to
  // the last decimal. The matrix file carries 494 rows the flat file does not (one extra
  // supply-start window), so it is the better upload, but both are accepted and both route
  // to the same product — whichever arrives replaces the other.
  //
  //   MATRIX  sheet "Matrix prices", header on row 5.
  //     band | LDZ | Contract term (Months) | Contract start (months) | Demand | UR cost |
  //     SC cost | Total cost | then THREE pairs of UR/SC: Standard, low SC, zero SC.
  //     Only Standard carries numbers today — low SC is blank on every priced row and zero
  //     SC is "N/A" on all 46,620 — so the other two are read but expected to be absent.
  //     36,246 of the rows are "N/A" throughout: combinations SEFE does not price.
  //     Demand / UR cost / SC cost / Total cost are a worked example on a nominal demand,
  //     NOT rates, and are ignored.
  //
  //   FLAT    sheet "3. Flatfile excl. zero SC", header on row 1, blank column A.
  //     Matrix | Band | Min | Max | Contract Duration | LDZ | Contract startdatefrom |
  //     Contract startdateto | Standing Charge (£/day) | Unit Rate (p/kWh)
  //
  // THE STANDING CHARGE IS POUNDS PER DAY. Both files label it so, which is a mercy after
  // Corona. 0.634 to 19.806 £/day becomes 63 to 1,981 p/day, which lines up with the other
  // gas suppliers across the same consumption bands.
  //
  // THE CONTRACT START IS AN OFFSET IN THE MATRIX FILE, in whole months from
  // matrix_issue_date in cell D3. Offset 0 against the 3 Sep 2026 issue gives a window of
  // 03/09/2026 to 02/10/2026, which is exactly what the flat file states for the same rows.
  //
  // SEFE price on the LDZ ALONE — there is no exit zone anywhere in either file — so
  // exit_zone stays null and matches any zone inside the LDZ. That is their granularity,
  // not a gap. Band 1 (1 to 2,000 kWh) is priced in neither file, so the smallest sites get
  // no SEFE price rather than a borrowed one.
  //
  // The rates are COMMISSION-FREE. The workbook's own "Single site pricing" sheet has
  // inputs for commission type, commission p/kWh and commission £/day, and shows the
  // Standard product rates separately — so these are the raw supplier prices and CES's
  // uplift goes on top, which is what the uplift box on the quote already does.

  function parseSefe(rows, supplierKey, onRow, onRefuse, meta, sheetName, aqBands, latestStart) {
    const shape = sefeShape(rows, sheetName);
    const hRow = sefeHeaderRow(rows);
    if (hRow < 0) throw new Error('no SEFE header row on sheet "' + sheetName + '": no row '
      + 'names both band and LDZ');
    const header = rows[hRow] || [];
    const A = accessor(header);

    if (shape === 'matrix') {
      for (const need of ['band', 'ldz', 'contracttermmonths', 'contractstartmonths']) {
        if (!A.has(need)) throw new Error(`not a SEFE matrix layout, missing ${need}`);
      }
    } else {
      for (const need of ['band', 'min', 'max', 'contractduration', 'ldz',
                          'contractstartdatefrom']) {
        if (!A.has(need)) throw new Error(`not a SEFE flat-file layout, missing ${need}`);
      }
    }

    // The matrix file dates everything off one cell. Without it the offsets are meaningless,
    // so a missing issue date is a hard stop rather than a row-level refusal.
    //
    // It also needs the LATEST START DATE, because the final window is short. Deriving it
    // as a calendar month from the start day put the last window at 2027-10-02 when SEFE's
    // own flat file says 2027-09-30 — 741 rows two days too generous, and a quote for a
    // 1 October start that SEFE would not honour. Their "Single site pricing" sheet states
    // the cap, so it is read rather than guessed.
    let issue = null;
    if (shape === 'matrix') {
      // Anywhere above the header. Its row number moves when blank rows are dropped, so it
      // is found by its own label rather than by position.
      for (let i = 0; i < hRow && !issue; i++) {
        const row = rows[i] || [];
        for (let j = 0; j < row.length - 1; j++) {
          if (key(row[j]) === 'matrixissuedate') { issue = toDate(row[j + 1]); break; }
        }
      }
      if (!issue) throw new Error('no matrix_issue_date in the SEFE matrix file, so the '
        + 'contract-start offsets cannot be turned into dates');
      meta.version = issue;
    }

    // UR and SC repeat three times across the matrix header (Standard, low SC, zero SC), so
    // the accessor's first-wins lookup cannot separate them. Positions instead, taken from
    // the banner row above the header rather than assumed.
    let stdUr = -1, stdSc = -1;
    if (shape === 'matrix') {
      // The "Standard | low SC | zero SC" banner sits above the header, but how far above
      // depends on whether the blank rows survived the read, so it is searched for.
      let at = -1;
      for (let i = hRow - 1; i >= 0 && at < 0; i--) {
        const cells = (rows[i] || []).map(c => key(c));
        const j = cells.indexOf('standard');
        if (j >= 0) at = j;
      }
      const names = header.map(c => key(c));
      for (let j = (at >= 0 ? at : 9); j < names.length; j++) {
        if (stdUr < 0 && names[j] === 'ur') { stdUr = j; continue; }
        if (stdUr >= 0 && names[j] === 'sc') { stdSc = j; break; }
      }
      if (stdUr < 0 || stdSc < 0) {
        throw new Error('cannot find the Standard UR and SC columns in the SEFE matrix');
      }
    }

    const starts = [];
    if (shape === 'flat') {
      for (let n = hRow + 1; n < rows.length; n++) {
        if (rows[n] && rows[n].length) starts.push(toDate(A.get(rows[n], 'contractstartdatefrom')));
      }
    }
    const ladder = shape === 'flat' ? startWindowLadder(starts) : null;
    const sorted = [...new Set(starts.filter(Boolean))].sort();
    if (shape === 'flat') {
      meta.window_open = sorted[0] || null;
      meta.window_close = sorted.length ? ladder.get(sorted[sorted.length - 1]) : null;
    }

    let openest = null, closest = null;
    for (let n = hRow + 1; n < rows.length; n++) {
      const row = rows[n];
      if (!row || !row.some((c) => c !== null && c !== undefined && c !== '')) continue;
      const g = (...names) => A.get(row, ...names);
      try {
        const bandTxt = String(g('band') || '').trim();
        if (!bandTxt) continue;                  // trailing formatting rows

        const r = blankRow(supplierKey, 'gas');
        r.sale_type = 'any';                     // SEFE's matrix does not split acq from renewal
        r.rate_structure = 'single';
        r.payment_method = 'DD';
        r.product_name = 'Matrix (Standard SC)';

        r.ldz = String(g('ldz') || '').trim().toUpperCase() || null;
        if (!r.ldz) throw new Refuse('no LDZ');
        // No exit zone in either file. SEFE price per LDZ, so this stays null and matches
        // any zone inside it.

        let ur, scRaw, from, to, term;
        if (shape === 'matrix') {
          ur = row[stdUr]; scRaw = row[stdSc];
          if (String(ur).trim() === 'N/A' || String(scRaw).trim() === 'N/A') {
            throw new Refuse('SEFE do not price this band, LDZ, term and start together');
          }
          term = toNum(g('contracttermmonths'));
          const off = toNum(g('contractstartmonths'));
          if (off == null) throw new Refuse('no contract-start offset');
          from = addMonths(issue, Math.round(off));
          to = plusMonthsMinusDay(from, 1);
          // SEFE's last window is short. Their own latest-start date is the truth.
          if (latestStart && to > latestStart) to = latestStart;
          if (latestStart && from > latestStart) {
            throw new Refuse(`supply starts ${from}, past SEFE's latest start ${latestStart}`);
          }
        } else {
          ur = g('unitratepkwh'); scRaw = g('standingchargeday', 'standingcharge');
          term = toNum(String(g('contractduration') || '').replace(/[^0-9.]/g, ''));
          from = toDate(g('contractstartdatefrom'));
          if (!from) throw new Refuse('no contract start date');
          // Their own end date, falling back to the ladder if it is ever missing.
          to = toDate(g('contractstartdateto')) || ladder.get(from) || plusMonthsMinusDay(from, 1);
          r.aq_min = toNum(g('min'));
          r.aq_max = toNum(g('max'));
        }

        if (term == null) throw new Refuse('no contract duration');
        r.term_months = Math.round(term);
        r.start_date_min = from;
        r.start_date_max = to;
        if (from && (!openest || from < openest)) openest = from;
        if (to && (!closest || to > closest)) closest = to;

        // The band index only becomes a consumption range via the AQ bands table, which the
        // matrix file carries on its own sheet. Without it the row would match every meter.
        if (r.aq_min == null && aqBands && aqBands[bandTxt]) {
          r.aq_min = aqBands[bandTxt][0];
          r.aq_max = aqBands[bandTxt][1];
        }
        if (r.aq_min == null || r.aq_max == null) {
          throw new Refuse(`band ${bandTxt} has no consumption range, so it would match `
                         + 'every meter');
        }
        r.product_code = `band ${bandTxt} | ${r.ldz}`;

        r.unit_rate_p_kwh = rate(ur);
        if (r.unit_rate_p_kwh == null) throw new Refuse('no unit rate on the row');
        // POUNDS per day -> pence per day. Both files label the column £/day.
        const scN = toNum(scRaw);
        r.standing_charge_p_day = scN == null ? null
          : sc(Math.round(scN * 100 * 1e4) / 1e4);
        r.sc_type = (r.standing_charge_p_day === 0) ? 'no_sc' : 'with_sc';
        onRow(r);
      } catch (e) {
        if (e instanceof Refuse) onRefuse(n + 1, e.message); else throw e;
      }
    }
    if (shape === 'matrix') { meta.window_open = openest; meta.window_close = closest; }
  }

  /** Same day n months on, clamped. Used for SEFE's contract-start offsets. */
  function addMonths(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1 + n, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    t.setUTCDate(Math.min(d, last));
    return isoOf(t);
  }

  // ── Dispatch ─────────────────────────────────────────────────────────────────────────

  /**
   * parse({ parserKey, supplierKey, fuel, sheets }) -> { rows, refusals, meta }
   *
   * `sheets` is [{ name, rows }] where rows is an array of arrays, header first. The caller
   * reads the workbook, because it also has to pick the sheet, and the sheet a supplier
   * hides its data in is a per-supplier fact (UGP's visible sheet is a formula front end).
   */
  function parse(opts) {
    const { parserKey, supplierKey, fuel, sheets, saleScope } = opts;
    const rows = [];
    const refusals = [];
    const meta = { version: null, window_open: null, window_close: null };
    const onRow = (r) => rows.push(r);
    const MAX_KEPT = 200;   // enough to diagnose; the count is what matters at scale
    // Every refusal counted by reason, not just the first 200 kept. British Gas V313's first
    // 200 were all "4 rate stod" while 153,216 of its 156,096 were half-hourly lines: the
    // first 200 alone told the desk the wrong story. (A property on the array, so the JSON
    // stored with the upload is unchanged.)
    const counts = {};
    let distinct = 0;
    const onRefuse = (line, reason) => {
      if (refusals.length < MAX_KEPT) refusals.push({ row: line, reason });
      else refusals.overflow = (refusals.overflow || 0) + 1;
      const k = counts[reason] != null || distinct < 50 ? reason : 'other reasons';
      if (counts[k] == null) { counts[k] = 0; if (k === reason) distinct++; }
      counts[k]++;
    };
    refusals.counts = counts;

    // SEFE's consumption ranges are on a separate sheet, so they are read before any price
    // row is looked at.
    let sefeBands = null, sefeLatestStart = null;
    if (parserKey === 'sefe') {
      // "Latest contract start date:" on the Single site pricing sheet. It caps the final
      // supply-start window, which is shorter than a month.
      for (const sh of sheets) {
        for (const row of (sh.rows || []).slice(0, 40)) {
          for (let j = 0; j < (row || []).length; j++) {
            if (/^latestcontractstartdate/.test(key(row[j]))) {
              for (let k2 = j + 1; k2 < row.length; k2++) {
                const d = toDate(row[k2]);
                if (d) { sefeLatestStart = d; break; }
              }
            }
          }
          if (sefeLatestStart) break;
        }
        if (sefeLatestStart) break;
      }
      const bs = sheets.find(sh => /aq\s*bands/i.test(sh.name || ''));
      if (bs && bs.rows) {
        sefeBands = {};
        for (let i = 2; i < bs.rows.length; i++) {
          const row = bs.rows[i] || [];
          const band = String(row[0] == null ? '' : row[0]).trim();
          const lo = toNum(row[1]), hi = toNum(row[2]);
          if (band && lo != null && hi != null) sefeBands[band] = [lo, hi];
        }
        if (!Object.keys(sefeBands).length) sefeBands = null;
      }
    }

    for (const sheet of sheets) {
      if (!sheet.rows || !sheet.rows.length) continue;
      switch (parserKey) {
        case 'bkf':       parseBkf(sheet.rows, supplierKey, onRow, onRefuse); break;
        case 'bg_long':   parseBgLong(sheet.rows, supplierKey, sheet.fuel || fuel, onRow, onRefuse, meta); break;
        case 'ugp_spark': parseUgp(sheet.rows, sheet.fuel || fuel, onRow, onRefuse, meta); break;
        case 'smartest':  parseSmartest(sheet.rows, sheet.fuel || fuel, onRow, onRefuse, meta); break;
        case 'utilita':   parseUtilita(sheet.rows, onRow, onRefuse, meta); break;
        // TotalEnergies ships gas as 9 columns and power as 17, so the header decides.
        case 'te_gas':
        case 'te_power':
        case 'total_energies': {
          const A = accessor(sheet.rows[0] || []);
          if (A.has('finalprice') || A.has('region')) {
            parseTotalGas(sheet.rows, supplierKey, saleScope, onRow, onRefuse, meta);
          } else if (A.has('distid') || A.has('dayunits')) {
            parseTotalPower(sheet.rows, supplierKey, saleScope, opts.green,
                            onRow, onRefuse, meta);
          } else {
            throw new Error('sheet "' + sheet.name + '" is neither the TotalEnergies gas '
              + 'nor the TotalEnergies power layout');
          }
          break;
        }
        case 'corona_gas':   parseCoronaGas(sheet.rows, supplierKey, onRow, onRefuse, meta); break;
        case 'corona_power':
          if (isCoronaMhhs(accessor(sheet.rows[0] || []))) parseCoronaPowerMhhs(sheet.rows, supplierKey, onRow, onRefuse, meta);
          else parseCoronaPower(sheet.rows, supplierKey, onRow, onRefuse, meta);
          break;
        case 'ecotricity':   parseEcotricity(sheet.rows, supplierKey, sheet.fuel || fuel, onRow, onRefuse, meta); break;
        // Corona ships two completely different layouts, 109 columns for gas and 24 for
        // power, so the header decides which. One supplier, one parser key, two shapes.
        case 'corona': {
          const A = accessor(sheet.rows[0] || []);
          if (A.has('dnoexitzone') || A.has('rate1aperkwh')) {
            parseCoronaGas(sheet.rows, supplierKey, onRow, onRefuse, meta);
          } else if (isCoronaMhhs(A)) {
            parseCoronaPowerMhhs(sheet.rows, supplierKey, onRow, onRefuse, meta);
          } else if (A.has('supplyzone') || A.has('ratestructure')) {
            parseCoronaPower(sheet.rows, supplierKey, onRow, onRefuse, meta);
          } else {
            throw new Error('sheet "' + sheet.name + '" is neither the Corona gas nor the '
              + 'Corona power layout');
          }
          break;
        }
        case 'sse':          parseSse(sheet.rows, supplierKey, sheet.fuel || fuel, onRow, onRefuse, meta); break;
        case 'dyce':         parseDyce(sheet.rows, supplierKey, sheet.fuel || fuel, onRow, onRefuse, meta); break;
        // SEFE's matrix file gives a BAND INDEX, not a consumption range: the ranges live
        // on their own "AQ bands" sheet. Without it every row would match every meter, so
        // the table is built first and the price sheet is skipped if it is missing.
        case 'sefe': {
          // Only the price sheets carry rows; the others are lookups already read above.
          if (/aq\s*bands|single\s*site|postcode/i.test(sheet.name || '')) break;
          parseSefe(sheet.rows, supplierKey, onRow, onRefuse, meta, sheet.name, sefeBands,
                    sefeLatestStart);
          break;
        }
        default: throw new Error(`no parser called "${parserKey}"`);
      }
    }
    return { rows, refusals, meta };
  }

  root.PricingParsers = {
    /**
     * The version pricing.html checks against its own EXPECTS_PARSERS.
     *
     * Bump this whenever a change alters what a rate MEANS — a new supplier, a unit
     * conversion, a new matching dimension like EDF's selling days. Then bump the same
     * string in pricing.html. If the two disagree the page refuses to parse and says so.
     *
     * This exists because a stale parser does not fail visibly, it writes plausible wrong
     * prices into the database. It happened: the EDF selling-days fix was deployed, CES
     * re-uploaded EDF, and the browser was still running the previous file — so the
     * re-upload wrote 8,916 rows with no selling days and the wrong rate kept winning.
     * Caching headers are the first line of defence and this is the second.
     */
    VERSION: '2026-12-19.1',
    parse, normHeader, readZip, headerRowIndex, csvRows, CANON_FIELDS, P_KVA_DAY_TO_MONTH,
    // exported for the test suite
    _internals: { saleType, rateStructure, tcrBand, toNum, toDate, toBool, dnoId, rate, sc,
                  capFromDay, key, scType, eonProductName, zipCryptoDecrypt, winzipAesDecrypt, AES, crc32,
                  gspToDno, ldzOfZone, termFromDates, plusMonthsMinusDay, startWindowLadder,
                  dayBefore, monthsBetween, GSP_TO_DNO, ZONE_LDZ, SSE_STRUCT,
                  CORONA_PWR_STRUCT, TE_DNO_ABBR, TE_HORIZON_MONTHS, sefeShape, sefeHeaderRow,
                  addMonths, sseWindows, DYCE_STRUCT, dyceProduct },
  };
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).PricingParsers;
}
