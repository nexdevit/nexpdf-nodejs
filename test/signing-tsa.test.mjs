// signing.cjs's `tsa` option (a JavaScript function in place of `tsaUrl`) over the NATIVE engine:
// createSigning() is bound to an adapter that runs the same step functions as the WebAssembly
// module (signatureTimestampRequest, addSignatureTimestamp, prepareDocumentTimestamp, …) through
// nexpdf_invoke of a host-built libnexpdf_ffi (test/ffi_invoke.py), so the online signing code is
// tested where no wasm module with these functions is built. The same checks run on the wasm
// module in signing-suite.cjs.
//   NEXPDF_MOCK_PKI=<worktree>/target/debug/examples/mock_pki_server \
//   NEXPDF_LICENSE=<worktree>/licensing/webviewer-trial.key node --test test/signing-tsa.test.mjs
// NEXPDF_FFI_LIB names the library (default target/debug/libnexpdf_ffi.{dylib,so}); the licence
// is a `server` key for app `nexpdf-webviewer`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';

const require = createRequire(import.meta.url);
const { ROOT, startMockPki } = require('./helpers.cjs');
const { pkcs12Of, tsaPoster } = require('./signing-suite.cjs');
const { createSigning } = require('../signing.cjs');

const LIB = process.env.NEXPDF_FFI_LIB ?? path.join(ROOT, 'target', 'debug', process.platform === 'darwin' ? 'libnexpdf_ffi.dylib' : 'libnexpdf_ffi.so');
const KEY = process.env.NEXPDF_LICENSE;
const missing = !fs.existsSync(LIB) ? `no ${LIB}` : !KEY ? 'set NEXPDF_LICENSE (a server key for nexpdf-webviewer)' : !process.env.NEXPDF_MOCK_PKI ? 'set NEXPDF_MOCK_PKI' : null;

const b64 = (b) => Buffer.from(b).toString('base64');
const bytes = (s) => new Uint8Array(Buffer.from(s, 'base64'));

/** Runs calls in one native process (after activating the licence); returns the last result. */
function invoke(...calls) {
  const key = KEY && (KEY.trim().startsWith('<') || KEY.startsWith('NEX') ? KEY : fs.readFileSync(KEY, 'utf8'));
  const shifted = calls.map((c) => ({ ...c, args: c.args.map((a) => (a && typeof a === 'object' && '$result' in a ? { $result: a.$result + 1 } : a)) }));
  const input = JSON.stringify({ lib: LIB, calls: [{ fn: 'license_activate', args: [key, 'server', 'nexpdf-webviewer'] }, ...shifted] });
  const replies = JSON.parse(execFileSync('python3', ['-I', new URL('./ffi_invoke.py', import.meta.url).pathname], { input, maxBuffer: 1 << 28 }));
  for (const r of replies) if (!r.ok) throw new Error(r.error);
  return replies.at(-1).result;
}

/** The WebAssembly module's signing steps, on the native engine. */
const nativeWasm = {
  signatureTimestampRequest: (pdf, hash) => bytes(invoke({ fn: 'signature_timestamp_request', args: [b64(pdf), hash ?? null] })),
  addSignatureTimestamp: (pdf, token) => bytes(invoke({ fn: 'add_signature_timestamp', args: [b64(pdf), b64(token)] })),
  documentTimestampRequest: (prepared, hash) => bytes(invoke({ fn: 'document_timestamp_request', args: [b64(prepared), hash ?? null] })),
  completeDocumentTimestamp: (prepared, token) => bytes(invoke({ fn: 'complete_document_timestamp', args: [b64(prepared), b64(token)] })),
  ltvRequestsJson: (pdf, known) => invoke({ fn: 'ltv_requests_json', args: [b64(pdf), known ?? null] }),
  addLtvWithResponses: (pdf, answers) => bytes(invoke({ fn: 'add_ltv_with_responses', args: [b64(pdf), answers ?? null] })),
  WasmDocument: {
    fromBytes: (pdf) => ({
      prepareDocumentTimestamp: (config) => bytes(invoke({ fn: 'open_bytes', args: [b64(pdf)] }, { fn: 'prepare_document_timestamp', args: [{ $result: 0 }, config ?? null] })),
      free() {},
    }),
  },
};
/** A document made from HTML, signed by the native engine. */
const htmlDoc = (html) => ({
  signPkcs12: (p12, password, options) =>
    bytes(invoke({ fn: 'from_html', args: [html] }, { fn: 'sign_pkcs12', args: [{ $result: 0 }, b64(p12), password ?? null, options ?? null] })),
});
const verify = (pdf) => JSON.parse(invoke({ fn: 'verify_signatures_json', args: [b64(pdf)] }));

const signing = createSigning(nativeWasm);
let pki;
let p12;

if (missing) {
  test('tsa function over the native engine', { skip: missing }, () => {});
} else {
  before(async () => {
    pki = await startMockPki();
    p12 = pkcs12Of(pki.signers.find((s) => s.ocsp), 'segredo');
  });
  after(() => pki?.close());

  test('B-T with a tsa function: called once, the time-stamp verifies', async () => {
    const tsa = tsaPoster(pki.tsaUrl);
    const signed = await signing.signPkcs12Online(htmlDoc('<p>Contrato</p>'), p12, 'segredo', { name: 'Ana', level: 'B-T', tsa: tsa.fn });
    assert.equal(tsa.calls, 1);
    const [sig] = verify(signed);
    assert.equal(sig.signature_ok, true);
    assert.equal(sig.timestamp, true);
    assert.equal(sig.timestamp_ok, true);
    assert.equal(sig.pades_level, 'B-T');
  });

  test('timestampSignature and timestampDocument take the function; tsaUrl still works', async () => {
    const tsa = tsaPoster(pki.tsaUrl);
    const bb = await signing.signPkcs12Online(htmlDoc('<p>Passo</p>'), p12, 'segredo', { reserved: 32768 });
    assert.equal(verify(bb)[0].timestamp, false);
    const bt = await signing.timestampSignature(bb, { tsa: tsa.fn });
    assert.equal(verify(bt)[0].timestamp_ok, true);
    const stamped = await signing.timestampDocument(bt, { tsa: tsa.fn });
    assert.equal(tsa.calls, 2);
    assert.equal(verify(stamped)[1].document_timestamp, true);
    // `tsa` wins over `tsaUrl`; without it, `tsaUrl` is POSTed to as before.
    await signing.timestampSignature(bb, { tsa: tsa.fn, tsaUrl: `${pki.base}/missing` });
    assert.equal(tsa.calls, 3);
    assert.equal(verify(await signing.timestampSignature(bb, { tsaUrl: pki.tsaUrl }))[0].timestamp_ok, true);
  });

  test('B-LTA through upgradeSignature: both time-stamps from the function', async () => {
    const tsa = tsaPoster(pki.tsaUrl);
    const bb = await signing.signPkcs12Online(htmlDoc('<p>Arquivo</p>'), p12, 'segredo', { reserved: 32768 });
    const blta = await signing.upgradeSignature(bb, 'B-LTA', { tsa: tsa.fn });
    assert.equal(tsa.calls, 2);
    const [sig, ts] = verify(blta);
    assert.equal(sig.pades_level, 'B-LTA');
    assert.equal(sig.timestamp_ok, true);
    assert.equal(ts.document_timestamp, true);
  });

  test('a tsa function that fails rejects with "TSA callback failed"', async () => {
    const bb = await signing.signPkcs12Online(htmlDoc('<p>x</p>'), p12, 'segredo', { reserved: 32768 });
    await assert.rejects(signing.timestampSignature(bb, { tsa: () => { throw new Error('TSA offline'); } }), /TSA callback failed: TSA offline/);
    await assert.rejects(signing.timestampDocument(bb, { tsa: async () => { throw new Error('refused'); } }), /TSA callback failed: refused/);
    await assert.rejects(signing.signPkcs12Online(htmlDoc('<p>y</p>'), p12, 'segredo', { level: 'B-T', tsa: async () => null }), /TSA callback failed/);
    await assert.rejects(signing.upgradeSignature(bb, 'B-T', {}), /needs tsaUrl \(or a tsa function\)/);
    await assert.rejects(signing.timestampSignature(bb, { tsa: 'http://x' }), /tsa must be a function/);
  });
}
