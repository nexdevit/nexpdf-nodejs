'use strict';
// Shared by the web, Node.js and Electron SDK tests: the C functions of the header, the check
// that a package reaches all of them, a licensed engine for tests, and the local mock PKI.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
const HEADER = path.join(ROOT, 'crates', 'nexpdf-ffi', 'include', 'nexpdf.h');

/** Not JavaScript calls: failures throw exceptions and the bindings manage memory. */
const NOT_JS = new Set([
  'nexpdf_last_error', 'nexpdf_clear_error', 'nexpdf_free_string', 'nexpdf_free_bytes',
  // Native builds only: the WASM engine has no file system. In JavaScript read or write the
  // bytes yourself (fs.readFile / fs.writeFile) and use the byte calls.
  'nexpdf_open_file', 'nexpdf_save_file',
]);
/**
 * Declared `extern` in the header (function pointers, bound by hand per language; the generators
 * skip them). In JavaScript nexpdf_set_tsa_callback is the `tsa` function option of the online
 * signing calls (signing.cjs) and Electron's setTsaCallback.
 */
const HAND_BOUND = new Set(['nexpdf_set_tsa_callback']);

/** Every function declared in nexpdf.h (read independently of the generator). */
function headerFunctions() {
  const text = fs.readFileSync(HEADER, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*#.*$/gm, '');
  return [...new Set([...text.matchAll(/\b(nexpdf_\w+)\s*\(/g)].map((m) => m[1]))].sort();
}

/**
 * Problems with how `exports` (a package's public API) reaches the C API: every header function
 * must have an entry in `C_FUNCTIONS` that resolves to a function of `exports` (`x`,
 * `WasmDocument.x` or `WasmDocument.prototype.x`). Returns a list of messages (empty when fine).
 */
function apiProblems(exports, C_FUNCTIONS) {
  const problems = [];
  for (const name of headerFunctions()) {
    if (HAND_BOUND.has(name) && !(name in C_FUNCTIONS)) continue;
    if (!(name in C_FUNCTIONS)) {
      problems.push(`${name}: not in C_FUNCTIONS (run python3 scripts/gen_wasm_bindings.py)`);
      continue;
    }
    const where = C_FUNCTIONS[name];
    if (where === null) {
      if (!NOT_JS.has(name)) problems.push(`${name}: marked as not a JS call`);
      continue;
    }
    const target = where.split('.').reduce((o, k) => (o == null ? undefined : o[k]), exports);
    if (typeof target !== 'function') problems.push(`${name}: ${where} is not a function of the package (rebuild the wasm module?)`);
  }
  for (const name of Object.keys(C_FUNCTIONS)) if (!headerFunctions().includes(name)) problems.push(`${name}: in C_FUNCTIONS but not in the header`);
  return problems;
}

/**
 * Unlocks the engine for the licensed tests: NEXPDF_LICENSE (a `web` key for `appId`), else the
 * test-only `activateTestLicense` of modules built with `--features test-license`. Returns false
 * when neither is available.
 */
function licenseForTests(wasm, activate, appId) {
  const key = process.env.NEXPDF_LICENSE;
  if (key) {
    activate(key.trim().startsWith('<') || key.startsWith('NEX') ? key : fs.readFileSync(key, 'utf8'), appId);
    return true;
  }
  if (typeof wasm.activateTestLicense === 'function') {
    wasm.activateTestLicense();
    return true;
  }
  return false;
}

const fromB64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
const pem = (der) => `-----BEGIN CERTIFICATE-----\n${Buffer.from(der).toString('base64').replace(/.{64}/g, '$&\n')}\n-----END CERTIFICATE-----\n`;

/**
 * Starts the mock PKI of nexpdf-crypto (time-stamp authority, OCSP responder, CRL) on 127.0.0.1:
 * the binary in NEXPDF_MOCK_PKI, else `cargo run --example mock_pki_server`. Resolves to
 * `{ base, tsaUrl, ca, tsaCa, signers: [{ cert, certPem (with the CA), key, ocsp }], close }`.
 */
function startMockPki() {
  const [cmd, args] = process.env.NEXPDF_MOCK_PKI
    ? [path.resolve(process.env.NEXPDF_MOCK_PKI), []]
    : ['cargo', ['run', '-q', '-p', 'nexpdf-crypto', '--features', 'testing', '--example', 'mock_pki_server']];
  const child = spawn(cmd, args, {
    cwd: ROOT,
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, CARGO_INCREMENTAL: '0', CARGO_PROFILE_DEV_DEBUG: '0' },
  });
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('mock PKI did not start')); }, 600_000);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`mock PKI exited (${code})`)); });
    child.stdout.on('data', (d) => {
      out += d;
      const nl = out.indexOf('\n');
      if (nl < 0) return;
      clearTimeout(timer);
      child.removeAllListeners('exit');
      const info = JSON.parse(out.slice(0, nl));
      const ca = fromB64(info.ca);
      resolve({
        base: info.base,
        tsaUrl: info.tsa_url,
        ca,
        tsaCa: fromB64(info.tsa_ca),
        signers: info.signers.map((s) => {
          const cert = fromB64(s.cert);
          return { cert, certPem: new TextEncoder().encode(pem(cert) + pem(ca)), key: Buffer.from(s.key, 'base64'), ocsp: s.ocsp };
        }),
        close: () => { child.stdin.end(); child.kill(); },
      });
    });
  });
}

module.exports = { ROOT, headerFunctions, apiProblems, licenseForTests, startMockPki, NOT_JS };
