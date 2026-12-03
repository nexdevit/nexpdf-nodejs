'use strict';
// Online signing levels (B-T, B-LT, B-LTA) against the local mock PKI, for any SDK whose API has
// PdfDocument, externalSignatureData, completeExternalSignatureOnline, verifySignatures,
// timestampSignature, addLtvOnline and timestampDocument (web engine, Node.js, Electron).
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** Counts the requests that go out, by "METHOD /path". */
function countingFetch() {
  const calls = [];
  const f = (url, init) => {
    calls.push(`${init.method} ${new URL(url).pathname}`);
    return fetch(url, init);
  };
  return { fetch: f, calls };
}

/** A `tsa` function that POSTs the request to a TSA itself, counting its calls. */
function tsaPoster(tsaUrl) {
  const t = { calls: 0 };
  t.fn = async (request) => {
    assert.ok(request instanceof Uint8Array && request[0] === 0x30, 'a DER TimeStampReq');
    t.calls += 1;
    const res = await fetch(tsaUrl, { method: 'POST', headers: { 'Content-Type': 'application/timestamp-query' }, body: request });
    assert.equal(res.status, 200);
    return new Uint8Array(await res.arrayBuffer());
  };
  return t;
}

function externalSign(api, signer, html, options) {
  const doc = api.PdfDocument.fromHtml(html);
  const prepared = doc.prepareExternalSignature(signer.certPem, { name: 'Ana Remota' });
  const key = crypto.createPrivateKey({ key: signer.key, format: 'der', type: 'pkcs8' });
  const signature = crypto.sign('sha256', api.externalSignatureData(prepared, signer.certPem), key);
  return api.completeExternalSignatureOnline(prepared, signer.certPem, signature, { algorithm: 'ecdsa', ...options });
}

/** A PKCS#12 file for a mock PKI signer (needs the openssl command). */
function pkcs12Of(signer, password) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexpdf-p12-'));
  try {
    const key = crypto.createPrivateKey({ key: signer.key, format: 'der', type: 'pkcs8' });
    fs.writeFileSync(path.join(dir, 'key.pem'), key.export({ type: 'pkcs8', format: 'pem' }));
    fs.writeFileSync(path.join(dir, 'cert.pem'), signer.certPem);
    execFileSync('openssl', ['pkcs12', '-export', '-inkey', 'key.pem', '-in', 'cert.pem', '-passout', `pass:${password}`, '-out', 'id.p12'], { cwd: dir, stdio: 'pipe' });
    return new Uint8Array(fs.readFileSync(path.join(dir, 'id.p12')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Registers the tests. `getApi()` / `getPki()` return the SDK API and the started mock PKI;
 * `sign` (optional) replaces `externalSign` (e.g. to go through Electron IPC).
 */
function signingSuite(test, getApi, getPki) {
  test('external signature at B-T, B-LT and B-LTA (OCSP)', async () => {
    const api = getApi();
    const pki = getPki();
    const signer = pki.signers.find((s) => s.ocsp);
    for (const level of ['B-T', 'B-LT', 'B-LTA']) {
      const counter = countingFetch();
      const signed = await externalSign(api, signer, '<p>Contrato de prestação de serviços</p>', { level, tsaUrl: pki.tsaUrl, fetch: counter.fetch });
      const report = api.verifySignatures(signed);
      assert.equal(report[0].signature_ok, true, level);
      assert.equal(report[0].pades_level, level, JSON.stringify(report));
      if (level === 'B-T') assert.deepEqual(counter.calls, ['POST /tsr']);
      if (level !== 'B-T') {
        assert.equal(report[0].revocation, 'good', level);
        // OCSP answered, so the CRL is not downloaded.
        assert.ok(counter.calls.includes('POST /ocsp') && !counter.calls.includes('GET /crl'), counter.calls.join(', '));
      }
      if (level === 'B-LTA') {
        assert.equal(report.length, 2);
        assert.equal(report[1].document_timestamp, true);
        assert.deepEqual(counter.calls.filter((c) => c === 'POST /tsr'), ['POST /tsr', 'POST /tsr']);
      }
    }
  });

  test('PKCS#12 signature at B-LTA with a certificate that only has a CRL', async () => {
    const api = getApi();
    const pki = getPki();
    const signer = pki.signers.find((s) => !s.ocsp);
    const counter = countingFetch();
    const doc = api.PdfDocument.fromHtml('<p>Recibo</p>');
    const signed = await doc.signOnline(pkcs12Of(signer, 'segredo'), 'segredo', { level: 'B-LTA', tsaUrl: pki.tsaUrl, reason: 'Aprovação', fetch: counter.fetch });
    const [sig, ts] = api.verifySignatures(signed);
    assert.equal(sig.signature_ok, true);
    assert.equal(sig.pades_level, 'B-LTA');
    assert.equal(sig.revocation, 'good');
    assert.equal(ts.document_timestamp, true);
    assert.ok(counter.calls.includes('GET /crl'), counter.calls.join(', '));
  });

  test('step by step: signature time-stamp, /DSS, document time-stamp', async () => {
    const api = getApi();
    const pki = getPki();
    const signer = pki.signers.find((s) => s.ocsp);
    const bb = await externalSign(api, signer, '<p>Passo a passo</p>', {});
    assert.equal(api.verifySignatures(bb)[0].pades_level, 'B-B');
    const bt = await api.timestampSignature(bb, { tsaUrl: pki.tsaUrl });
    assert.equal(bt.length, bb.length, 'the time-stamp goes into the reserved signature space');
    assert.equal(api.verifySignatures(bt)[0].pades_level, 'B-T');
    const blt = await api.addLtvOnline(bt);
    assert.equal(api.verifySignatures(blt)[0].pades_level, 'B-LT');
    const blta = await api.timestampDocument(blt, { tsaUrl: pki.tsaUrl, hash: 'SHA-384' });
    assert.equal(api.verifySignatures(blta)[0].pades_level, 'B-LTA');
    // Archive renewal: /DSS for the document time-stamp too, then another one.
    const renewed = await api.timestampDocument(blta, { tsaUrl: pki.tsaUrl, ltv: true });
    assert.equal(api.verifySignatures(renewed).length, 3);
  });

  test('a tsa function instead of tsaUrl: signature time-stamp, document time-stamp, B-LTA, failures', async () => {
    const api = getApi();
    const pki = getPki();
    const signer = pki.signers.find((s) => s.ocsp);
    const tsa = tsaPoster(pki.tsaUrl);
    const counter = countingFetch();
    const bb = await externalSign(api, signer, '<p>Carimbo por função</p>', {});
    const bt = await api.timestampSignature(bb, { tsa: tsa.fn, fetch: counter.fetch });
    assert.equal(tsa.calls, 1);
    assert.deepEqual(counter.calls, [], 'the tsa function replaces the POST');
    const [sig] = api.verifySignatures(bt);
    assert.equal(sig.pades_level, 'B-T');
    assert.equal(sig.timestamp, true);
    assert.equal(sig.timestamp_ok, true);
    const stamped = await api.timestampDocument(bt, { tsa: tsa.fn });
    assert.equal(tsa.calls, 2);
    assert.equal(api.verifySignatures(stamped)[1].document_timestamp, true);
    // The level helpers take it too (signature and document time-stamps both go through it).
    const blta = await externalSign(api, signer, '<p>Arquivo</p>', { level: 'B-LTA', tsa: tsa.fn });
    assert.equal(api.verifySignatures(blta)[0].pades_level, 'B-LTA');
    assert.equal(tsa.calls, 4);
    const p12 = pkcs12Of(signer, 'segredo');
    const viaP12 = await api.PdfDocument.fromHtml('<p>PKCS#12</p>').signOnline(p12, 'segredo', { level: 'B-T', tsa: tsa.fn });
    assert.equal(api.verifySignatures(viaP12)[0].timestamp_ok, true);
    assert.equal(tsa.calls, 5);

    await assert.rejects(api.timestampSignature(bb, { tsa: () => { throw new Error('TSA offline'); } }), /TSA callback failed: TSA offline/);
    await assert.rejects(api.timestampSignature(bb, { tsa: async () => { throw new Error('refused'); } }), /TSA callback failed: refused/);
    await assert.rejects(api.timestampSignature(bb, { tsa: async () => new Uint8Array(0) }), /TSA callback failed/);
    await assert.rejects(api.timestampDocument(bt, { tsa: 'http://x' }), /tsa must be a function/);
  });

  test('errors: missing TSA, a TSA that fails, unsigned documents', async () => {
    const api = getApi();
    const pki = getPki();
    const signer = pki.signers[0];
    await assert.rejects(externalSign(api, signer, '<p>x</p>', { level: 'B-T' }), /needs tsaUrl/);
    await assert.rejects(externalSign(api, signer, '<p>x</p>', { level: 'B-X', tsaUrl: pki.tsaUrl }), /unknown level/);
    await assert.rejects(externalSign(api, signer, '<p>x</p>', { level: 'B-T', tsaUrl: `${pki.base}/missing` }), /HTTP 404/);
    const unsigned = api.PdfDocument.fromHtml('<p>sem assinatura</p>').toBytes();
    await assert.rejects(api.timestampSignature(unsigned, { tsaUrl: pki.tsaUrl }), /not signed/);
  });
}

module.exports = { signingSuite, externalSign, pkcs12Of, tsaPoster };
