// portal.mjs - the browser side of the BG portal puller (CES, 28 Nov 2026).
//
// The BGB partner portal is a Salesforce Classic community (Visualforce pages), mapped by hand on
// 28 Nov 2026 with CES signed in:
//   Login     https://bgbpartnerportal.my.site.com/login : input#username, input#password, input#Login.
//             Anonymous pages redirect there; a protected page answers 401 and a script redirect.
//   Documents /apex/BGB_Document?sfdc.tabName=01r0g000000Q9EE : a folder <select> whose id ends in
//             ":SelectFolder" (00l0g000001UxTlAAK = "Energy Quote Tools & Flatfiles") and a "Go!" button.
//             The folder then shows a jQuery DataTable (10 of 36 rows on screen): Action (View link) |
//             Document Name | Description | Size | Type | Folder Name | Last Modified (dd/mm/yyyy).
//   Download  the View link, /servlet/servlet.FileDownload?file=015..., with the session cookie:
//             200, content-disposition inline; filename="Standard_Gas_Acq_DSC_V317.xlsx", a real xlsx.
//
// Playwright is passed in (run.mjs imports it), so the tests load this file without a browser.
// Nothing here prints the password: it is typed into the page and nowhere else.

import { BASE, LOGIN_PATH, DOCS_PATH, LayoutError } from './lib.mjs';

/**
 * Runs IN THE PAGE (page.evaluate serialises it, so it must not use anything from this module).
 * Every row of the documents table, through the DataTable API when the page has it (the screen only
 * holds 10 rows), else the rows in the DOM. doc and win default to the page's own.
 */
export function extractRows(doc, win) {
  const d = doc || document;
  const w = win || window;
  const out = { rows: [], headers: [], how: '' };
  const tables = Array.prototype.slice.call(d.querySelectorAll('table'));
  const links = (t) => !!t.querySelector('a[href*="servlet.FileDownload"]');
  // 10 Dec 2026: the portal nests the documents list inside Visualforce layout tables, and the first
  // table holding a download link was the OUTER one (13 rows: 10 documents + 3 layout rows, and no
  // DataTable API). Take the innermost table that holds the links.
  const innermost = (t) => !Array.prototype.some.call(t.querySelectorAll('table') || [], links);
  const lists = tables.filter((t) => links(t) && innermost(t));
  const tbl = lists.find((t) => /Document Name/i.test(t.textContent || '')) || lists[0]
    || tables.find((t) => /Document Name/i.test(t.textContent || '') && links(t)) || tables.find(links);
  if (!tbl) return out;
  out.headers = Array.prototype.slice.call(tbl.querySelectorAll('thead th')).map((th) => String(th.textContent || '').trim());
  let trs = null;
  const $ = w && (w.jQuery || w.j$ || w.$j || w.$);
  try {
    if ($ && $.fn && $.fn.dataTable && $.fn.dataTable.isDataTable(tbl)) {
      trs = $(tbl).DataTable().rows().nodes().toArray();
      out.how = 'datatable';
    }
  } catch (e) { trs = null; }
  if (!trs) {
    // Its own body rows. Not querySelectorAll('tbody tr'): inside a layout table that also matches this
    // table's HEADER row (the outer table's tbody is an ancestor), and any table nested in a cell.
    trs = tbl.tBodies
      ? Array.prototype.concat.apply([], Array.prototype.map.call(tbl.tBodies, (b) => Array.prototype.slice.call(b.rows)))
      : Array.prototype.slice.call(tbl.querySelectorAll('tbody tr'));
    out.how = 'dom';
  }
  const find = (re) => out.headers.findIndex((h) => re.test(h));
  let iName = find(/document name/i), iDesc = find(/description/i), iSize = find(/^size/i), iType = find(/^type/i),
    iFolder = find(/folder/i), iMod = find(/last modified/i);
  for (const tr of trs) {
    const tds = Array.prototype.slice.call(tr.querySelectorAll('td'));
    if (!tds.length) continue;   // a heading row, not a document
    if (iName < 0 && tds.length >= 7) { iName = 1; iDesc = 2; iSize = 3; iType = 4; iFolder = 5; iMod = 6; out.how += '+positions'; }
    const a = tr.querySelector('a[href*="servlet.FileDownload"]');
    const cell = (i) => (i >= 0 && tds[i] ? String(tds[i].textContent || '').trim() : '');
    out.rows.push({ name: cell(iName), href: a ? a.getAttribute('href') : '', description: cell(iDesc), size: cell(iSize),
      type: cell(iType), folder: cell(iFolder), modified: cell(iMod) });
  }
  return out;
}

/**
 * Where a sign-in attempt ended up. 'in' | 'login_page' | 'verification_required' | 'password_change'.
 * formShown: the username and password boxes are still on the page.
 */
export function loginState(url, text, formShown) {
  let path = '';
  try { const u = new URL(url); path = u.pathname + u.search; } catch (_) { path = String(url || ''); }
  if (/\/_ui\/identity\/verification/i.test(path) || /verify your identity/i.test(String(text || ''))) return 'verification_required';
  if (/changepassword|change your password|password has expired/i.test(path + ' ' + String(text || ''))) return 'password_change';
  return formShown ? 'login_page' : 'in';
}

async function bodyText(page) {
  return page.locator('body').innerText({ timeout: 5000 }).catch(() => '');
}
async function loginFormShown(page) {
  const [u, p] = await Promise.all([page.locator('#username').count().catch(() => 0), page.locator('#password').count().catch(() => 0)]);
  return u > 0 && p > 0;
}

/** Sign in. {ok:true} or {ok:false, outcome:'login_failed'|'verification_required', message}. */
export async function login(page, { username, password, base = BASE, timeoutMs = 60000 }) {
  await page.goto(base + LOGIN_PATH, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  if (!(await loginFormShown(page))) throw new LayoutError('the BG login page has no username and password boxes');
  await page.fill('#username', username);
  await page.fill('#password', password);
  await Promise.all([
    page.waitForURL((u) => !/^\/login(\/|$)/i.test(u.pathname), { timeout: timeoutMs }).catch(() => null),
    page.click('#Login'),
  ]);
  // Salesforce goes through frontdoor.jsp and a script redirect before the home page settles.
  await page.waitForLoadState('domcontentloaded', { timeout: timeoutMs }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  const url = page.url();
  const text = await bodyText(page);
  const state = loginState(url, text, await loginFormShown(page));
  if (state === 'verification_required') {
    return { ok: false, outcome: 'verification_required', message: 'the portal asked for an identity verification code' };
  }
  if (state === 'password_change') {
    return { ok: false, outcome: 'login_failed', message: 'the portal wants the password changed before it lets anyone in' };
  }
  if (state === 'login_page') {
    const err = await page.locator('#error, .loginError, #errorMessage').first().innerText({ timeout: 2000 }).catch(() => '');
    return { ok: false, outcome: 'login_failed', message: String(err || '').trim().slice(0, 300) || 'the portal stayed on the login page' };
  }
  return { ok: true, url };
}

const firstLine = (e) => String((e && e.message) || e).split('\n')[0];

/**
 * The Go! button for the folder list, or null. An input button's accessible name is its value, so this
 * matches "Go!", "Go" or " Go! ". Prefers the folder list's own form, then a visible one: a page can
 * hold more than one Go! (a header search, a hidden copy).
 */
export async function findGo(page, select) {
  const name = /^\s*go!?\s*$/i;
  for (const scope of [select.locator('xpath=ancestor::form[1]'), page]) {
    const all = scope.getByRole('button', { name, includeHidden: true });
    if (!(await all.count())) continue;
    const visible = all.filter({ visible: true });
    return (await visible.count()) ? visible.first() : all.first();
  }
  return null;
}

/** One line on what the Documents page holds right now: the folder shown, the buttons, the documents. */
export async function describePage(page) {
  try {
    return await page.evaluate(() => {
      const sel = document.querySelector('select[id$=":SelectFolder"]');
      const opt = sel && sel.options[sel.selectedIndex];
      const labels = Array.prototype.slice.call(document.querySelectorAll('input[type="button"], input[type="submit"], button'))
        .map((b) => String(b.value || b.textContent || '').trim()).filter(Boolean);
      const go = labels.filter((t) => /^go!?$/i.test(t)).length;
      return `folder list ${sel ? 'shows "' + (opt ? String(opt.text || '').trim() : '?') + '"' : 'missing'}, ${go} Go button(s), `
        + `${labels.length} button(s) in all [${labels.slice(0, 10).join(' | ')}], ${document.querySelectorAll('table').length} table(s), `
        + `${document.querySelectorAll('a[href*="servlet.FileDownload"]').length} document link(s)`;
    });
  } catch (e) {
    return `could not read the page (${firstLine(e)})`;
  }
}

/** One line on why a button might not be clickable: size, display, what is on top of it. */
export async function describeGo(go) {
  try {
    return await go.evaluate((el) => {
      const name = (n) => (n ? n.tagName.toLowerCase() + (n.id ? '#' + n.id : '')
        + (typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : '') : 'nothing');
      try { el.scrollIntoView({ block: 'center' }); } catch (_) { /* best effort */ }
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      const out = [`${Math.round(r.width)}x${Math.round(r.height)} at ${Math.round(r.left)},${Math.round(r.top)}`,
        `display ${cs.display}, visibility ${cs.visibility}${el.disabled ? ', disabled' : ''}`];
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (s.display === 'none' || s.visibility === 'hidden') { out.push(`hidden by ${name(n)}`); break; }
      }
      if (r.width && r.height) {
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        out.push(top === el || (top && el.contains(top)) ? 'nothing on top of it' : `covered by ${name(top)}`);
      }
      out.push(`${document.querySelectorAll('input[value="Go!"], input[value=" Go! "]').length} Go! button(s) on the page`);
      return out.join(', ');
    });
  } catch (e) {
    return `could not describe the button (${String((e && e.message) || e).split('\n')[0]})`;
  }
}

/** Wait for a post-back or reload to finish (each wait is capped; a quiet page passes at once). */
async function settle(page, ms = 10000) {
  await page.waitForLoadState('domcontentloaded', { timeout: ms }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: ms }).catch(() => {});
  await page.waitForTimeout(300);
}

/** Folder names compared loosely: case, runs of spaces and a stray &amp; never make a different folder. */
export const sameFolder = (a, b) => {
  const n = (s) => String(s || '').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim().toLowerCase();
  return n(a) === n(b);
};

/** What the documents table holds, for the run log: row count, folder names seen, columns, how read. */
export function tableSummary(raw) {
  if (!raw || !raw.rows || !raw.rows.length) return 'no documents table';
  const counts = new Map();
  for (const r of raw.rows) counts.set(r.folder || '(blank)', (counts.get(r.folder || '(blank)') || 0) + 1);
  const folders = [...counts].slice(0, 5).map(([f, n]) => `"${f}" x${n}`).join(', ');
  return `${raw.rows.length} row(s), folder column ${folders}; columns [${(raw.headers || []).join(' | ')}] read via ${raw.how || '?'}`;
}

/**
 * This folder's rows from the documents table, others left out; null while it shows none of them.
 * Keeps the raw read in .raw for the run log.
 */
async function readOnce(page, label) {
  const raw = await page.evaluate(extractRows).catch(() => null);   // null while the page is navigating
  if (!raw || !raw.rows.length) return { res: null, raw };
  const mine = raw.rows.filter((r) => !r.folder || sameFolder(r.folder, label));
  return { res: mine.length ? { ...raw, rows: mine, others: raw.rows.length - mine.length } : null, raw };
}

/** Poll until this folder's documents are listed, or time runs out. {res, raw}: raw is the last read. */
async function readFolder(page, label, ms) {
  const deadline = Date.now() + ms;
  for (;;) {
    const r = await readOnce(page, label);
    if (r.res || Date.now() >= deadline) return r;
    await page.waitForTimeout(750);
  }
}

/**
 * When the list could only be read off the screen (no DataTable API), it shows 10 rows a page: press
 * the pager's Next until it stops, keeping every new document. Returns the rows of every page.
 */
async function readAllPages(page, label, first, log) {
  if (!first || String(first.how || '').indexOf('dom') !== 0) return first;
  const rows = new Map(first.rows.map((r) => [r.href || r.name, r]));
  let pages = 1;
  for (; pages < 30; pages++) {
    const moved = await page.evaluate(() => {
      const next = document.querySelector('.dataTables_paginate .next, .dataTables_paginate .paginate_button.next, a.paginate_button.next');
      if (!next || /\bdisabled\b/.test(next.className || '') || next.getAttribute('aria-disabled') === 'true') return false;
      next.click();
      return true;
    }).catch(() => false);
    if (!moved) break;
    await page.waitForTimeout(400);
    const r = await readOnce(page, label);
    if (!r.res) break;
    let added = 0;
    for (const row of r.res.rows) {
      const k = row.href || row.name;
      if (!rows.has(k)) { rows.set(k, row); added++; }
    }
    if (!added) break;
  }
  if (pages > 1) log(`Read ${pages} pages of the list: ${rows.size} documents`);
  return { ...first, rows: [...rows.values()], how: pages > 1 ? `${first.how}+${pages} pages` : first.how };
}

/** After choosing the folder: {res} when it is already listed, else {go} when there is a Go!, else {raw}. */
async function documentsOrGo(page, select, label, ms) {
  const deadline = Date.now() + ms;
  for (;;) {
    const r = await readOnce(page, label);
    if (r.res) return { res: r.res, raw: r.raw };
    const go = await findGo(page, select).catch(() => null);   // a page mid-reload throws: just look again
    if (go) return { go, raw: r.raw };
    if (Date.now() >= deadline) return { raw: r.raw };
    await page.waitForTimeout(500);
  }
}

/**
 * Open the folder and read every document in it. Throws LayoutError when the page is not as mapped.
 * Returns {rows (raw, for lib.normaliseRows), folderLabel, how, headers}.
 */
export async function listDocuments(page, { folderId, base = BASE, timeoutMs = 60000, clickTimeoutMs = 15000, log = () => {} }) {
  await page.goto(base + DOCS_PATH, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  if (await loginFormShown(page)) throw new LayoutError('the portal signed the session out when the Documents page opened');
  const select = page.locator('select[id$=":SelectFolder"]').first();
  try {
    await select.waitFor({ state: 'attached', timeout: Math.min(timeoutMs, 30000) });
  } catch (_) {
    throw new LayoutError('the folder list is not on the Documents page');
  }
  const opt = await select.evaluate((s, id) => {
    const want = String(id || '');
    const o = Array.prototype.slice.call(s.options).find((x) => x.value === want || x.value.slice(0, 15) === want.slice(0, 15));
    return o ? { value: o.value, label: String(o.text || '').trim() } : null;
  }, folderId);
  if (!opt) throw new LayoutError(`folder ${folderId} is not in the folder list`);
  log(`Documents page: ${await describePage(page)}`);
  await select.selectOption(opt.value);
  // 10 Dec 2026, first test run on the real portal: choosing the folder posts the page back (A4J) and
  // the re-drawn page has NO Go! button at all. The old code found the Go! that was there before the
  // post-back and waited 60 s to click a button that no longer existed: every run from 30 Nov to 9 Dec.
  // So: let the page settle, read the folder's documents if they are already there, and press Go! only
  // if the page still has one.
  await settle(page);
  const found = await documentsOrGo(page, select, opt.label, Math.min(timeoutMs, 15000));
  log(`After choosing ${opt.label}: ${await describePage(page)}; ${tableSummary(found.raw)}`);
  if (!found.res && found.go) {
    try {
      await found.go.click({ timeout: clickTimeoutMs });
    } catch (e) {
      // If Playwright will not judge it clickable (covered, hidden), fire its own onclick and say why.
      log(`The Go! button could not be clicked normally (${firstLine(e)}): ${await describeGo(found.go)}. Pressing it through the page instead.`);
      await found.go.evaluate((el) => el.click());
    }
    await settle(page);
  }
  let res = found.res || null, raw = found.raw || null;
  if (!res) ({ res, raw } = await readFolder(page, opt.label, Math.min(timeoutMs, 45000)));
  if (!res) {
    if (raw && raw.rows && raw.rows.length) throw new LayoutError(`the list shows other folders, not ${opt.label}: ${tableSummary(raw)}`);
    throw new LayoutError(`no documents appeared after choosing the ${opt.label} folder${found.go ? ' and pressing Go!' : ''} (${await describePage(page)})`);
  }
  if (res.others) log(`${res.others} document(s) of other folders in the list were left out (${tableSummary(raw)})`);
  res = await readAllPages(page, opt.label, res, log);
  return { rows: res.rows, folderLabel: opt.label, how: res.how, headers: res.headers };
}

/** GET a document with the signed-in session. */
export async function download(context, url, { timeoutMs = 180000 } = {}) {
  const r = await context.request.get(url, { timeout: timeoutMs, maxRedirects: 5 });
  const h = r.headers();
  return { status: r.status(), contentType: h['content-type'] || '', disposition: h['content-disposition'] || '', bytes: await r.body() };
}

/** The portal object run.mjs uses: {login, listDocuments, download, close}. */
export async function openPlaywrightPortal({ chromium, base = BASE, timeoutMs = 60000, headless = true, log = () => {} }) {
  const browser = await chromium.launch({ headless });
  try {
    const context = await browser.newContext({ locale: 'en-GB', timezoneId: 'Europe/London', viewport: { width: 1280, height: 900 } });
    context.setDefaultTimeout(timeoutMs);
    const page = await context.newPage();
    return {
      login: (creds) => login(page, { ...creds, base, timeoutMs }),
      listDocuments: (o) => listDocuments(page, { ...o, base, timeoutMs, log }),
      download: (url) => download(context, url),
      close: () => browser.close(),
    };
  } catch (e) {
    await browser.close().catch(() => {});
    throw e;
  }
}
