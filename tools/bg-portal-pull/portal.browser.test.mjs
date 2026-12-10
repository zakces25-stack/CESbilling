// portal.browser.test.mjs - listDocuments() in a real headless Chromium, on fake Documents pages
// (CES, 10 Dec 2026).
//
// Every scheduled run from 30 Nov to 9 Dec 2026 failed at the same step: the click on the folder
// list's Go! button waited 60 s and never happened. The first test run of the fix on the real portal
// (10 Dec) showed why: choosing the folder posts the page back and the re-drawn page has no Go! button,
// so the old code waited to click a button that was gone. These pages rebuild that post-back, a full
// reload, and the ways a button can be unclickable (covered, hidden, a second hidden Go! earlier in
// the page), and check the documents are read and the run log says what the page looked like.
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

// folderCell: what the Folder Name column says; mixed: one row of another folder as well;
// otherOnly: every row is another folder's.
const table = (o = {}) => {
  const cell = o.otherOnly ? 'Broker Docs' : (o.folderCell || 'Energy Quote Tools &amp; Flatfiles');
  const row = (id, name, size, folder) => `<tr><td><a href="/servlet/servlet.FileDownload?file=${id}">View</a></td><td>${name}</td><td></td><td>${size}</td><td>xlsx</td><td>${folder}</td><td>04/12/2026</td></tr>`;
  return `<table id="docTable"><thead><tr><th>Action</th><th>Document Name</th><th>Description</th><th>Size</th><th>Type</th><th>Folder Name</th><th>Last Modified</th></tr></thead><tbody>
${row('015000000000001AAA', 'Standard_Elec_V318.xlsx', '21.9 MB', cell)}
${row('015000000000002AAA', 'Standard_Gas_Acq_V318.xlsx', '1.2 MB', cell)}
${o.mixed ? row('015000000000003AAA', 'Broker_Guide.pdf', '0.3 MB', 'Broker Docs') : ''}
</tbody></table>`;
};

// One page, with switches:
//   header  a hidden Go! in another form, earlier in the page
//   cover   a loading layer over the page that never clears
//   hide    the real Go! hidden
//   dead    Go! does nothing
//   flash   choosing a folder shows a loading layer for 300 ms
//   postback  choosing a folder posts back (A4J): a loading layer, then the form is re-drawn WITHOUT
//             a Go! button and the folder's documents are listed (what the real portal did on 10 Dec)
//   postbackEmpty  the same, but no documents are listed
//   reload  choosing a folder reloads the page with that folder chosen; Go! then lists it
//   selected  (set from the URL) the folder already chosen
function page(o = {}) {
  const sel = o.selected ? FOLDER : '';
  const opt = (v, t) => `<option value="${v}"${v === sel ? ' selected' : ''}>${t}</option>`;
  const onchange = o.flash ? 'onchange="flashLayer()"'
    : (o.postback || o.postbackEmpty) ? `onchange="postBack(${o.postbackEmpty ? 'false' : 'true'})"`
      : o.reload ? 'onchange="location.href = location.pathname + location.search + \'&f=\' + this.value"' : '';
  return `<!doctype html><html><head><title>Documents</title><style>
#loadingOverlay{position:fixed;inset:0;background:rgba(255,255,255,.6);z-index:9999}
</style></head><body>
${o.header ? '<form id="pageId:searchForm"><div style="display:none"><input class="btn" value="Go!" type="button" id="headerGo" onclick="window.__wrongGo=(window.__wrongGo||0)+1"></div></form>' : ''}
<form id="pageId:headBlock"><span id="pageId:headBlock:j_id37">
  <select id="pageId:headBlock:j_id37:SelectFolder" ${onchange}>
    ${opt('', '--None--')}${opt('00l0g000001Aaaa', 'Other folder')}${opt(FOLDER, LABEL.replace('&', '&amp;'))}
  </select>
  <span id="goWrap" ${o.hide ? 'style="display:none"' : ''}><input class="btn" value="Go!" type="button" id="pageId:headBlock:j_id37:j_id43" onclick="${o.dead ? 'window.__dead=1' : 'loadpages()'}"></span>
</span></form>
${o.cover ? '<div id="loadingOverlay"></div>' : ''}
<div id="docs"></div>
<script>
window.__loads = 0; window.__goClicks = 0;
document.addEventListener('click', function (e) { if (e.target && e.target.value === 'Go!') window.__goClicks++; }, true);
function loadpages(){ window.__loads++; setTimeout(function(){ document.getElementById('docs').innerHTML = ${JSON.stringify(table(o))}; }, 150); }
function flashLayer(){ var d = document.createElement('div'); d.id = 'loadingOverlay'; document.body.appendChild(d); setTimeout(function(){ d.remove(); }, 300); }
function postBack(withDocs){
  var d = document.createElement('div'); d.id = 'loadingOverlay'; document.body.appendChild(d);
  setTimeout(function(){
    var s = document.getElementById('pageId:headBlock:j_id37:SelectFolder'), v = s.value;
    document.getElementById('pageId:headBlock:j_id37').innerHTML = s.outerHTML;   // re-drawn without Go!
    document.getElementById('pageId:headBlock:j_id37:SelectFolder').value = v;
    d.remove();
    if (withDocs) loadpages();
  }, 300);
}
</script></body></html>`;
}

// The real list (10 Dec): a DataTable of 36 documents, 10 a page, nested inside Visualforce layout
// tables. Standard_Elec_V318 is on page 2 here, so reading page 1 alone would miss it.
// api: 'jQuery' | 'j$' | null (no DataTable API reachable, only the pager).
const BOOKS = ['Natural REGO_Elec', 'Gas Carbon Neutral_Gas_Ren', 'Gas Carbon Neutral_Gas_Ren_DSC', 'Gas Carbon Neutral_Gas_Acq',
  'Gas Carbon Neutral_Gas_Acq_DSC', 'BGB_Gas_Broker_Tool', 'Standard_Gas_Ren', 'Standard_Gas_Ren_DSC', 'Standard_Gas_Acq',
  'Standard_Gas_Acq_DSC', 'BGB_Elec_Broker_Tool', 'Standard_Elec'];
const LIST36 = [318, 317, 316].flatMap((v, i) => BOOKS.map((b, j) => ({
  name: `${b}_V${v}.${b === 'BGB_Elec_Broker_Tool' ? 'xlsb' : 'xlsx'}`, id: `015R5000${v}${String(j).padStart(2, '0')}AAA`,
  modified: ['04/12/2026', '27/11/2026', '20/11/2026'][i] })));
function paged({ api }) {
  const rows = LIST36.map((d) => `<tr><td><a href="/servlet/servlet.FileDownload?file=${d.id}">View</a></td><td>${d.name}</td><td></td><td>1 MB</td><td>xlsx</td><td>Energy Quote Tools &amp; Flatfiles</td><td>${d.modified}</td></tr>`);
  return `<!doctype html><html><head><title>Documents</title></head><body>
<form id="pageId:headBlock"><span id="pageId:headBlock:j_id37">
  <select id="pageId:headBlock:j_id37:SelectFolder" onchange="postBack()"><option value="">Broker Docs</option><option value="${FOLDER}">Energy Quote Tools &amp; Flatfiles</option></select>
  <input class="btn" value="Go!" type="button" id="pageId:headBlock:j_id37:j_id43">
</span></form>
<table class="outer"><tbody><tr><td>Documents</td></tr><tr><td><div id="docsArea"></div></td></tr><tr><td>Footer</td></tr></tbody></table>
<script>
var ROWS = ${JSON.stringify(rows)}, pageNo = 0, TRS = [], inner = null, next = null;
function render(){
  var body = inner.tBodies[0]; body.innerHTML = '';
  TRS.slice(pageNo * 10, pageNo * 10 + 10).forEach(function (tr) { body.appendChild(tr); });
  next.className = 'paginate_button next' + ((pageNo + 1) * 10 >= TRS.length ? ' disabled' : '');
}
function postBack(){
  setTimeout(function(){
    var s = document.getElementById('pageId:headBlock:j_id37:SelectFolder'), v = s.value;
    document.getElementById('pageId:headBlock:j_id37').innerHTML = s.outerHTML;
    document.getElementById('pageId:headBlock:j_id37:SelectFolder').value = v;
    document.getElementById('docsArea').innerHTML = '<div class="dataTables_wrapper"><table id="docTable"><thead><tr><th>Action</th><th>Document Name</th><th>Description</th><th>Size</th><th>Type</th><th>Folder Name</th><th>Last Modified</th></tr></thead><tbody></tbody></table>'
      + '<div class="dataTables_paginate"><a class="paginate_button previous">Previous</a><a class="paginate_button next">Next</a></div></div>';
    inner = document.getElementById('docTable'); next = document.querySelector('.dataTables_paginate .next');
    var holder = document.createElement('tbody'); holder.innerHTML = ROWS.join(''); TRS = Array.prototype.slice.call(holder.rows);
    next.onclick = function(){ if (/disabled/.test(next.className)) return; pageNo++; render(); };
    render();
    ${api ? `var jq = function (t) { return { DataTable: function () { return { rows: function () { return { nodes: function () { return { toArray: function () { return t === inner ? TRS.slice() : []; } }; } }; } }; } }; };
    jq.fn = { dataTable: { isDataTable: function (t) { return t === inner; } } };
    window[${JSON.stringify(api)}] = jq;` : ''}
  }, 200);
}
</script></body></html>`;
}

let browser;
test.before(async () => { browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); });

async function run(variant, extra = {}) {
  const ctx = await browser.newContext();
  const build = variant.paged ? () => paged(variant) : null;
  const p = await ctx.newPage();
  p.setDefaultTimeout(30000);
  await p.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.host !== 'bgportal.test') return route.abort();
    const selected = u.searchParams.get('f') === FOLDER;
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: build ? build() : page({ ...variant, selected }) });
  });
  const lines = [];
  const started = Date.now();
  let res = null, err = null;
  try {
    res = await listDocuments(p, { folderId: FOLDER, base: BASE, timeoutMs: 4000, clickTimeoutMs: 1500, log: (s) => lines.push(s), ...extra });
  } catch (e) { err = e; }
  const state = await p.evaluate(() => ({ loads: window.__loads, goClicks: window.__goClicks, wrongGo: window.__wrongGo || 0,
    url: location.pathname + location.search }));
  await ctx.close();
  const fallback = lines.filter((l) => /could not be clicked normally/.test(l));
  const after = lines.find((l) => l.startsWith('After choosing ')) || '';
  return { res, err, lines, fallback, after, state, ms: Date.now() - started };
}
const names = (r) => r.res.rows.map((x) => x.name);

test('a plain page: the folder is chosen, Go! is clicked normally, both documents are read', async () => {
  const r = await run({});
  assert.equal(r.err, null, r.err && r.err.message);
  assert.equal(r.state.url, DOCS_PATH);
  assert.equal(r.res.folderLabel, LABEL);
  assert.deepEqual(names(r), ['Standard_Elec_V318.xlsx', 'Standard_Gas_Acq_V318.xlsx']);
  assert.ok(r.res.rows.every((x) => /servlet\.FileDownload\?file=015/.test(x.href) && x.modified === '04/12/2026'));
  assert.equal(r.state.loads, 1);
  assert.deepEqual(r.fallback, [], 'no fallback needed');
  assert.match(r.lines[0], /^Documents page: folder list shows "--None--", 1 Go button\(s\), 1 button\(s\) in all \[Go!\], 0 table\(s\), 0 document link\(s\)$/);
});

test('the real portal (10 Dec): choosing the folder posts back, the Go! button disappears, the documents are read without it', async () => {
  const r = await run({ postback: true });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.deepEqual(names(r), ['Standard_Elec_V318.xlsx', 'Standard_Gas_Acq_V318.xlsx']);
  assert.equal(r.state.goClicks, 0, 'no Go! pressed: there was none to press');
  assert.equal(r.state.loads, 1);
  assert.match(r.after, /^After choosing Energy Quote Tools & Flatfiles: folder list shows "Energy Quote Tools & Flatfiles", 0 Go button\(s\)/);
  assert.match(r.after, /; 2 row\(s\), folder column "Energy Quote Tools & Flatfiles" x2; columns \[Action \| Document Name \| Description \| Size \| Type \| Folder Name \| Last Modified\] read via dom$/);
});

test('the folder column spelled a little differently (case, spaces, &amp;): still this folder', async () => {
  const r = await run({ postback: true, folderCell: '  energy quote tools &amp;amp;  FLATFILES ' });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.deepEqual(names(r), ['Standard_Elec_V318.xlsx', 'Standard_Gas_Acq_V318.xlsx']);
});

test('the list mixes in another folder\'s documents: only this folder\'s are kept, and the log says so', async () => {
  const r = await run({ postback: true, mixed: true });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.deepEqual(names(r), ['Standard_Elec_V318.xlsx', 'Standard_Gas_Acq_V318.xlsx']);
  assert.ok(r.lines.some((l) => /^1 document\(s\) of other folders in the list were left out \(3 row\(s\), folder column "Energy Quote Tools & Flatfiles" x2, "Broker Docs" x1;/.test(l)), JSON.stringify(r.lines));
});

test('the list only shows another folder: layout_changed that names the folders it saw', async () => {
  const r = await run({ postback: true, otherOnly: true });
  assert.ok(r.err && r.err.name === 'LayoutError', r.err && r.err.message);
  assert.match(r.err.message, /^the list shows other folders, not Energy Quote Tools & Flatfiles: 2 row\(s\), folder column "Broker Docs" x2; columns \[/);
});

test('post-back with no documents: layout_changed that describes the page, inside the time limit', async () => {
  const r = await run({ postbackEmpty: true });
  assert.ok(r.err && r.err.name === 'LayoutError', r.err && r.err.message);
  assert.match(r.err.message, /^no documents appeared after choosing the Energy Quote Tools & Flatfiles folder \(folder list shows "Energy Quote Tools & Flatfiles", 0 Go button\(s\)/);
  assert.ok(r.ms < 25000, `took ${r.ms} ms`);
});

test('choosing the folder reloads the page with it chosen: Go! on the new page lists it', async () => {
  const r = await run({ reload: true });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.match(r.state.url, /&f=00l0g000001UxTlAAK$/, 'the page really reloaded');
  assert.equal(r.state.goClicks, 1);
  assert.deepEqual(names(r), ['Standard_Elec_V318.xlsx', 'Standard_Gas_Acq_V318.xlsx']);
});

test('a hidden Go! earlier in the page: the folder form\'s own Go! is used', async () => {
  const r = await run({ header: true });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.equal(r.state.wrongGo, 0, 'the header Go! was never pressed');
  assert.equal(r.state.loads, 1);
  assert.deepEqual(r.fallback, []);
  assert.equal(r.res.rows.length, 2);
});

test('Go! covered by a loading layer that never clears: pressed through the page, the log names the layer', async () => {
  const r = await run({ cover: true });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.equal(r.state.loads, 1, 'the button\'s own onclick ran once');
  assert.equal(r.res.rows.length, 2);
  assert.equal(r.fallback.length, 1, JSON.stringify(r.lines));
  assert.match(r.fallback[0], /^The Go! button could not be clicked normally \(.*Timeout 1500ms exceeded/);
  assert.match(r.fallback[0], /covered by div#loadingOverlay/);
  assert.match(r.fallback[0], /Pressing it through the page instead\.$/);
});

test('Go! hidden (no visible copy): pressed through the page, the log says what hides it', async () => {
  const r = await run({ hide: true });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.equal(r.state.loads, 1);
  assert.equal(r.res.rows.length, 2);
  assert.equal(r.fallback.length, 1, JSON.stringify(r.lines));
  assert.match(r.fallback[0], /hidden by span#goWrap/);
});

test('a loading layer that clears by itself: a normal click, no fallback', async () => {
  const r = await run({ flash: true });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.equal(r.state.loads, 1);
  assert.deepEqual(r.fallback, []);
  assert.equal(r.res.rows.length, 2);
});

test('Go! does nothing: layout_changed that says Go! was pressed and what the page shows', async () => {
  const r = await run({ dead: true });
  assert.ok(r.err && r.err.name === 'LayoutError', r.err && r.err.message);
  assert.match(r.err.message, /^no documents appeared after choosing the Energy Quote Tools & Flatfiles folder and pressing Go! \(folder list shows "Energy Quote Tools & Flatfiles", 1 Go button\(s\).*0 document link\(s\)\)$/);
  assert.ok(r.ms < 25000, `took ${r.ms} ms`);
});

test('the folder is not in the list: layout_changed, nothing pressed', async () => {
  const r = await run({}, { folderId: '00l0g000009Zzzz' });
  assert.ok(r.err && r.err.name === 'LayoutError');
  assert.match(r.err.message, /folder 00l0g000009Zzzz is not in the folder list/);
  assert.equal(r.state.loads, 0);
});

test('the real list: nested in layout tables, 36 documents 10 a page, read whole through the DataTable', async () => {
  const r = await run({ paged: true, api: 'jQuery' });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.equal(r.res.how, 'datatable');
  assert.equal(r.res.rows.length, 36);
  assert.ok(names(r).includes('Standard_Elec_V318.xlsx'), 'the page-2 book is there');
  assert.ok(r.res.rows.every((x) => x.folder === LABEL && /FileDownload\?file=015R5000/.test(x.href)), 'no layout rows');
  assert.ok(!r.lines.some((l) => /other folders/.test(l)), JSON.stringify(r.lines));
});

test('the same list with jQuery only under j$ (noConflict): still the DataTable', async () => {
  const r = await run({ paged: true, api: 'j$' });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.equal(r.res.how, 'datatable');
  assert.equal(r.res.rows.length, 36);
});

test('no DataTable API to reach: pages through with Next and still gets all 36', async () => {
  const r = await run({ paged: true, api: null });
  assert.equal(r.err, null, r.err && r.err.message);
  assert.equal(r.res.rows.length, 36);
  assert.equal(r.res.how, 'dom+4 pages');
  assert.ok(names(r).includes('Standard_Elec_V318.xlsx'));
  assert.ok(r.lines.includes('Read 4 pages of the list: 36 documents'), JSON.stringify(r.lines));
});
