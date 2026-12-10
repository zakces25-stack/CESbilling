// portal.browser.test.mjs - listDocuments() in a real headless Chromium, on fake Documents pages
// (CES, 10 Dec 2026).
//
// Every scheduled run from 30 Nov to 9 Dec 2026 failed at the same step: the click on the folder
// list's Go! button waited 60 s and never happened. These pages reproduce the ways a Visualforce page
// can make a button unclickable (covered by a loading layer, hidden, a second hidden Go! earlier in
// the page) and check that the documents are still read, and that the run log says what was wrong.
// No network: every request is answered by page.route.
//
// Needs Playwright with Chromium: `npm ci` here then `npx playwright install chromium`, then
// `npm run test:browser`. PW_REQUIRE_FROM=<path to a playwright package.json> uses another install.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { listDocuments } from './portal.mjs';
import { DOCS_PATH } from './lib.mjs';

const require = createRequire(process.env.PW_REQUIRE_FROM || import.meta.url);
const { chromium } = require('playwright');

const BASE = 'https://bgportal.test';
const FOLDER = '00l0g000001UxTlAAK';
const LABEL = 'Energy Quote Tools & Flatfiles';

const TABLE = `<table id="docTable"><thead><tr><th>Action</th><th>Document Name</th><th>Description</th><th>Size</th><th>Type</th><th>Folder Name</th><th>Last Modified</th></tr></thead><tbody>
<tr><td><a href="/servlet/servlet.FileDownload?file=015000000000001AAA">View</a></td><td>Standard_Elec_V318.xlsx</td><td></td><td>21.9 MB</td><td>xlsx</td><td>Energy Quote Tools &amp; Flatfiles</td><td>04/12/2026</td></tr>
<tr><td><a href="/servlet/servlet.FileDownload?file=015000000000002AAA">View</a></td><td>Standard_Gas_Acq_V318.xlsx</td><td></td><td>1.2 MB</td><td>xlsx</td><td>Energy Quote Tools &amp; Flatfiles</td><td>04/12/2026</td></tr>
</tbody></table>`;

// One page, with switches: header (a hidden Go! in another form first), cover (a loading layer over
// the page), hide (the real Go! hidden), dead (Go! does nothing), flash (a layer that clears in 300 ms).
function page(o = {}) {
  return `<!doctype html><html><head><title>Documents</title><style>
#loadingOverlay{position:fixed;inset:0;background:rgba(255,255,255,.6);z-index:9999}
</style></head><body>
${o.header ? '<form id="pageId:searchForm"><div style="display:none"><input class="btn" value="Go!" type="button" id="headerGo" onclick="window.__wrongGo=(window.__wrongGo||0)+1"></div></form>' : ''}
<form id="pageId:headBlock">
  <select id="pageId:headBlock:j_id37:SelectFolder" ${o.flash ? 'onchange="flashLayer()"' : ''}>
    <option value="">--None--</option><option value="00l0g000001Aaaa">Other folder</option><option value="${FOLDER}">${LABEL.replace('&', '&amp;')}</option>
  </select>
  <span id="goWrap" ${o.hide ? 'style="display:none"' : ''}><input class="btn" value="Go!" type="button" id="pageId:headBlock:j_id37:j_id43" onclick="${o.dead ? 'window.__dead=1' : 'loadpages()'}"></span>
</form>
${o.cover ? '<div id="loadingOverlay"></div>' : ''}
<div id="docs"></div>
<script>
window.__loads = 0;
function loadpages(){ window.__loads++; setTimeout(function(){ document.getElementById('docs').innerHTML = ${JSON.stringify(TABLE)}; }, 150); }
function flashLayer(){ var d = document.createElement('div'); d.id = 'loadingOverlay'; document.body.appendChild(d); setTimeout(function(){ d.remove(); }, 300); }
</script></body></html>`;
}

let browser;
test.before(async () => { browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); });

async function run(variant, extra = {}) {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await p.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.host !== 'bgportal.test') return route.abort();
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: page(variant) });
  });
  const lines = [];
  const started = Date.now();
  let res = null, err = null;
  try {
    res = await listDocuments(p, { folderId: FOLDER, base: BASE, timeoutMs: 4000, clickTimeoutMs: 1500, log: (s) => lines.push(s), ...extra });
  } catch (e) { err = e; }
  const state = await p.evaluate(() => ({ loads: window.__loads, wrongGo: window.__wrongGo || 0, url: location.pathname + location.search }));
  await ctx.close();
  return { res, err, lines, state, ms: Date.now() - started };
}

test('a plain page: the folder is chosen, Go! is clicked normally, both documents are read', async () => {
  const r = await run({});
  assert.equal(r.err, null, r.err && r.err.message);
  assert.equal(r.state.url, DOCS_PATH);
  assert.equal(r.res.folderLabel, LABEL);
  assert.deepEqual(r.res.rows.map((x) => x.name), ['Standard_Elec_V318.xlsx', 'Standard_Gas_Acq_V318.xlsx']);
  assert.ok(r.res.rows.every((x) => /servlet\.FileDownload\?file=015/.test(x.href) && x.modified === '04/12/2026'));
  assert.equal(r.state.loads, 1);
  assert.deepEqual(r.lines, [], 'no fallback needed, nothing logged');
});

test('a hidden Go! earlier in the page (what .first() used to pick): the folder form\'s own Go! is used', async () => {
  const r = await run({ header: true });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.equal(r.state.wrongGo, 0, 'the header Go! was never pressed');
  assert.equal(r.state.loads, 1);
  assert.deepEqual(r.lines, []);
  assert.equal(r.res.rows.length, 2);
});

test('Go! covered by a loading layer that never clears: pressed through the page, the log names the layer', async () => {
  const r = await run({ cover: true });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.equal(r.state.loads, 1, 'the button\'s own onclick ran once');
  assert.equal(r.res.rows.length, 2);
  assert.equal(r.lines.length, 1, JSON.stringify(r.lines));
  assert.match(r.lines[0], /^The Go! button could not be clicked normally \(.*Timeout 1500ms exceeded/);
  assert.match(r.lines[0], /covered by div#loadingOverlay/);
  assert.match(r.lines[0], /Pressing it through the page instead\.$/);
});

test('Go! hidden (no visible copy): pressed through the page, the log says what hides it', async () => {
  const r = await run({ hide: true });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.equal(r.state.loads, 1);
  assert.equal(r.res.rows.length, 2);
  assert.equal(r.lines.length, 1, JSON.stringify(r.lines));
  assert.match(r.lines[0], /hidden by span#goWrap/);
});

test('a loading layer that clears by itself (A4J status after the folder change): a normal click, no fallback', async () => {
  const r = await run({ flash: true });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.equal(r.state.loads, 1);
  assert.deepEqual(r.lines, []);
  assert.equal(r.res.rows.length, 2);
});

test('Go! does nothing: a layout_changed error that describes the button, inside the time limit', async () => {
  const r = await run({ dead: true });
  assert.ok(r.err, 'it must fail');
  assert.equal(r.err.name, 'LayoutError');
  assert.match(r.err.message, /^no documents appeared after choosing the Energy Quote Tools & Flatfiles folder and pressing Go! \(/);
  assert.match(r.err.message, /nothing on top of it/);
  assert.ok(r.ms < 15000, `took ${r.ms} ms`);
});

test('the folder is not in the list: layout_changed, Go! never pressed', async () => {
  const r = await run({}, { folderId: '00l0g000009Zzzz' });
  assert.ok(r.err && r.err.name === 'LayoutError');
  assert.match(r.err.message, /folder 00l0g000009Zzzz is not in the folder list/);
  assert.equal(r.state.loads, 0);
});
