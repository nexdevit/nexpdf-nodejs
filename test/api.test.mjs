// Every C function of nexpdf.h is reachable from @nexdevit/nexpdf-node (ESM and CommonJS), and
// the generated files are up to date.   node --test test/api.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { test } from 'node:test';

import * as esm from '../index.mjs';

const require = createRequire(import.meta.url);
const { apiProblems, headerFunctions, ROOT } = require('./helpers.cjs');
const cjs = require('../document.cjs');

test('the generated API layer matches the header', () => {
  execFileSync('python3', ['scripts/gen_wasm_bindings.py', '--check'], { cwd: ROOT, stdio: 'pipe' });
});

test('every header function is reachable from the ESM entry', () => {
  assert.ok(headerFunctions().length > 150);
  assert.deepEqual(apiProblems(esm, esm.C_FUNCTIONS), []);
});

test('every header function is reachable from the CommonJS entry', () => {
  assert.deepEqual(apiProblems(cjs, cjs.C_FUNCTIONS), []);
});

test('the 1.1 calls the docs name are exported', () => {
  for (const name of [
    'templateDocxFill', 'readBarcodesImageJson', 'ocrLoadModel', 'ocrModelsJson', 'ocrUnloadModels', 'addDocumentTimestampBytes',
    'documentTimestampRequest', 'completeDocumentTimestamp', 'signatureTimestampRequest', 'addSignatureTimestamp', 'ltvRequestsJson',
    'addLtvWithResponses', 'timestampSignature', 'addLtvOnline', 'timestampDocument', 'upgradeSignature', 'completeExternalSignatureOnline',
  ]) {
    assert.equal(typeof esm[name], 'function', name);
    assert.equal(typeof cjs[name], 'function', name);
  }
  for (const name of ['templateHtmlToPdf', 'templateDocxToPdf', 'fromHtml']) assert.equal(typeof esm.WasmDocument[name], 'function', name);
  assert.equal(typeof esm.PdfDocument.prototype.signOnline, 'function');
  // The neural OCR calls are compiled in (feature "neural"): listing works with no model loaded
  // (or asks for the license, not for a feature).
  try {
    assert.ok(Array.isArray(JSON.parse(esm.ocrModelsJson())));
  } catch (e) {
    assert.match(String(e.message), /license/);
  }
});
