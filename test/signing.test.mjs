// Online signing levels (PAdES B-T, B-LT, B-LTA) through fetch, against the mock PKI of
// nexpdf-crypto on 127.0.0.1.   node --test test/signing.test.mjs
// Needs a licensed engine: NEXPDF_LICENSE (a `web` key for app `nexpdf-node`) or a module built
// with `npm run build:test` (run with `npm run test:with-test-module`). NEXPDF_MOCK_PKI may name a prebuilt mock_pki_server binary.
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';

import * as nex from '../index.mjs';

const require = createRequire(import.meta.url);
const { licenseForTests, startMockPki } = require('./helpers.cjs');
const { signingSuite } = require('./signing-suite.cjs');

const licensed = licenseForTests(nex.wasm, nex.activateLicense, 'nexpdf-node');
let pki;

if (!licensed) {
  test('online signing', { skip: 'unlicensed: set NEXPDF_LICENSE or build with `npm run build:test` and use `npm run test:with-test-module`' }, () => {});
} else {
  before(async () => { pki = await startMockPki(); });
  after(() => pki?.close());
  signingSuite(test, () => nex, () => pki);
}
