'use strict';
// `prepack`: refuses to pack a wasm/ module built with the test-only activateTestLicense
// (feature test-license), which unlocks every module without a key. Shared by the web SDK.
const fs = require('node:fs');
const path = require('node:path');

const dir = path.resolve(process.argv[2] || path.join(__dirname, 'wasm'));
const glue = path.join(dir, 'nexpdf.js');
if (!fs.existsSync(glue)) {
  console.error(`${glue} is missing: build the module first`);
  process.exit(1);
}
const text = fs.readFileSync(glue, 'utf8') + fs.readFileSync(path.join(dir, 'nexpdf_bg.wasm')).toString('latin1');
if (text.includes('activateTestLicense') || text.includes('panicForTests')) {
  console.error(`${dir} holds a test build (test-license): rebuild it with the release script before publishing`);
  process.exit(1);
}
