// node test/smoke.mjs  (set NEXPDF_LICENSE to a key or license XML for the `web` platform, app `nexpdf-node`)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { activateLicense, licenseStatus, PdfDocument, verifySignatures, version } from '../index.mjs';

const lic = process.env.NEXPDF_LICENSE;
if (lic) activateLicense(lic.trim().startsWith('<') || lic.startsWith('NEX') ? lic : readFileSync(lic, 'utf8'));
console.log('NexPDF', version(), licenseStatus().state);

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
console.log('ok');
