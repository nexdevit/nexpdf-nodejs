// node test/smoke.mjs  (set NEXPDF_LICENSE to a key or license XML for the `web` platform, app `nexpdf-node`)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  activateLicense, completeExternalSignature, detectKind, externalSignatureData, licenseStatus, PdfDocument, verifySignatures, version,
} from '../index.mjs';

const fixture = (name) => new URL(`./fixtures/${name}`, import.meta.url);
const read = (name) => new Uint8Array(readFileSync(fixture(name)));

const lic = process.env.NEXPDF_LICENSE;
if (lic) activateLicense(lic.trim().startsWith('<') || lic.startsWith('NEX') ? lic : readFileSync(lic, 'utf8'));
console.log('NexPDF', version(), licenseStatus().state);

// Viewing needs no license: open (also from a path), text, search, render, labels, memory.
{
  const doc = await PdfDocument.open(fixture('contrato.pdf').pathname);
  assert.equal(doc.pageCount, 3);
  assert.ok(doc.text(0).length > 0);
  assert.ok(doc.render(0, { dpi: 30 }).length > 100);
  assert.ok(Array.isArray(doc.pageLabels().labels));
  assert.ok(doc.trimMemory() >= 0);
  doc.close();

  // Encrypted PDFs: a missing or wrong password is reported as such; the right one opens.
  const locked = read('locked.pdf');
  assert.throws(() => PdfDocument.fromBytes(locked), (e) => e.passwordRequired && !e.wrongPassword);
  assert.throws(() => PdfDocument.fromBytes(locked, { password: 'errada' }), (e) => e.passwordRequired && e.wrongPassword);
  assert.equal(PdfDocument.fromBytes(locked, { password: 'segredo' }).pageCount, 3);

  // E-books and comics go to the e-book converter, other ZIPs to the Office one.
  assert.equal(detectKind(read('book.epub')), 'ebook');
  assert.equal(detectKind(read('comic.cbz')), 'ebook');
  assert.equal(detectKind(read('office.docx')), 'office');
  assert.equal(detectKind(read('contrato.pdf')), 'pdf');

  // The CommonJS entry (used by the Electron main process) is the same module instance.
  const cjs = createRequire(import.meta.url)('../document.cjs');
  assert.equal(cjs.PdfDocument, PdfDocument);
  console.log('viewer paths ok');
}

if (licenseStatus().state === 'unlicensed') {
  // Without a key only viewing works; anything else throws a clear license error.
  assert.throws(() => PdfDocument.fromHtml('<p>x</p>'), /requires a NexPDF license key/);
  console.log('ok (unlicensed: set NEXPDF_LICENSE to run the full test)');
  process.exit(0);
}

const doc = PdfDocument.fromHtml('<h1>Relatório</h1><p>O volume de vendas cresceu 12% no trimestre.</p><ul><li>Lisboa</li><li>Porto</li></ul>');
assert.equal(doc.pageCount, 1);
assert.match(doc.text(0), /vendas cresceu/);
assert.ok(doc.render(0, { dpi: 40 }).length > 100);
assert.match(doc.toReflowHtml({ images: false }), /<li>Lisboa<\/li>/);

{
  const m = doc.addMeasurement(0, { kind: 'distance', points: [[0, 0], [72, 0]], unit: 'mm' });
  assert.equal(m.text, '25.40 mm');
  assert.equal(doc.measurements().length, 1);
  assert.equal(doc.setBackground({ color: '#fbf4e2' }), 1);
  assert.equal(doc.search('vendas').length, 1);
  const again = PdfDocument.fromBytes(doc.toDocx());
  assert.match(again.text(0), /vendas/);
  const signed = doc.signTest({ signer: 'Teste', reason: 'Aprovação' });
  const [sig] = verifySignatures(signed);
  assert.equal(sig.signature_ok, true);
  const ocr = doc.ocr({ engine: 'builtin', force: true });
  assert.equal(ocr.pages, 1);
  console.log('licensed paths ok — OCR words:', ocr.words);
}

{
  const book = await PdfDocument.open(fixture('book.epub').pathname);
  assert.ok(book.pageCount >= 1);
  assert.equal((await PdfDocument.fromEbook(read('comic.cbz'))).pageCount, 2);
  assert.ok((await PdfDocument.open(read('office.docx'))).pageCount >= 1);

  const doc = PdfDocument.fromHtml('<p>Um</p>');
  assert.equal(doc.setPageLabels([{ start: 0, style: 'roman' }]), 1);
  assert.deepEqual(doc.pageLabels().labels, ['i']);
  assert.match(new TextDecoder('latin1').decode(doc.toLinearizedBytes().subarray(0, 1024)), /\/Linearized/);

  // External signing with a key outside the engine (here Node's own crypto stands in for an HSM).
  const { generateKeyPairSync, sign } = await import('node:crypto');
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(`${tmpdir()}/nexpdf-`);
  try {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    writeFileSync(`${dir}/key.pem`, privateKey.export({ type: 'pkcs8', format: 'pem' }));
    execFileSync('openssl', ['req', '-new', '-x509', '-key', `${dir}/key.pem`, '-subj', '/CN=Remote Signer', '-days', '30', '-out', `${dir}/cert.pem`]);
    const cert = new Uint8Array(readFileSync(`${dir}/cert.pem`));
    const prepared = doc.prepareExternalSignature(cert, { name: 'Remote Signer', reason: 'Aprovação' });
    const signature = sign('sha256', externalSignatureData(prepared, cert), privateKey);
    const signed = completeExternalSignature(prepared, cert, signature, { algorithm: 'ecdsa' });
    assert.equal(verifySignatures(signed)[0].signature_ok, true);
    console.log('e-books, labels, linearized and external signing ok');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
console.log('ok');
