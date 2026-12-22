/*
 * pdf-loader.js - the one place that loads pdf.js, for every page that reads or draws a PDF.
 *
 * 22 Dec 2026: the version used to be written in five places. It is now set here only, and the
 * files are kept on this site in /pdfjs-<version>/ (the "legacy" build from the pdfjs-dist npm
 * package, .mjs renamed to .js so the server sends it as JavaScript). To update: add the new
 * folder, change PDFJS below, bump VERSION and every ?v=.
 *
 * Use:  cesPdfJs().then(function (pdfjsLib) { ... })
 * Nothing is fetched until the first call.
 */
(function (root) {
  'use strict';
  var VERSION = '2026-12-22.1';
  var PDFJS = '/pdfjs-6.5.438/';
  var loading = null;
  function load() {
    if (loading) return loading;
    loading = import(PDFJS + 'pdf.min.js').then(function (m) {
      m.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
      var lib = Object.assign({}, m);
      // Scanned pages (JPEG 2000 and JBIG2 pictures) are decoded by small modules fetched from here.
      lib.getDocument = function (src) {
        return m.getDocument(Object.assign({ wasmUrl: new URL(PDFJS + 'wasm/', root.location.href).href }, src));
      };
      return lib;
    }).catch(function (e) {
      loading = null;                       // a dropped connection must not stick until a reload
      console.error('pdf.js', e);
      throw new Error('pdf.js could not be loaded. Check the connection and try again.');
    });
    return loading;
  }
  load.VERSION = VERSION;
  root.cesPdfJs = load;
})(window);
