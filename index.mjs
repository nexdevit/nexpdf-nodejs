/**
 * @nexdevit/nexpdf-node — the NexPDF SDK in-process for Node.js (also Deno and Bun) through WebAssembly.
 *
 *   import { activateLicense, PdfDocument } from '@nexdevit/nexpdf-node';
 *   activateLicense(await readFile('license.xml', 'utf8'), 'my-service');
 *   const doc = await PdfDocument.open('in.pdf');
 *   await doc.ocr({ languages: 'por+eng' });
 *   await doc.save('out.pdf');
 *
 * Every function of the C SDK is also available on `doc.raw` (a `WasmDocument`), with the same
 * JSON options as the C, Android, iOS and .NET SDKs.
 */
// The implementation is CommonJS (document.cjs) so the Electron main process shares it.
import api from './document.cjs';

// Every function of the WebAssembly module (generated from the C header).
export * from './api.cjs';
// Hand-written calls (these replace the raw functions of the same name).
export const {
  PdfDocument,
  activateLicense,
  licenseStatus,
  version,
  verifySignatures,
  pkcs12Info,
  addLtv,
  detectKind,
  externalSignatureData,
  completeExternalSignature,
  timestampSignature,
  addLtvOnline,
  timestampDocument,
  upgradeSignature,
  signPkcs12Online,
  completeExternalSignatureOnline,
} = api;

export { NexPdfClient } from './client.mjs';
