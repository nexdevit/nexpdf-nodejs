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
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const wasm = require('./wasm/nexpdf.js');

export const { WasmDocument } = wasm;

const json = (s) => (s ? JSON.parse(s) : null);
const str = (o) => (o == null ? undefined : typeof o === 'string' ? o : JSON.stringify(o));
const bytesOf = async (src) => (typeof src === 'string' ? readFile(src) : src instanceof ArrayBuffer ? new Uint8Array(src) : src);

/** Activates a license key or license XML. `appId` must match the key's application id. Returns 2 (licensed) or 1 (trial). */
export function activateLicense(keyOrXml, appId = 'nexpdf-node') {
  return wasm.activateLicense(keyOrXml, appId);
}
export const licenseStatus = () => JSON.parse(wasm.licenseStatus());
export const version = () => wasm.version();
/** Verifies every signature of a signed PDF file (its exact bytes). */
export const verifySignatures = (pdfBytes, rootsPem) =>
  json(rootsPem ? wasm.verifySignaturesWithRootsJson(pdfBytes, rootsPem) : wasm.verifySignaturesJson(pdfBytes));
/** Certificate details of a PKCS#12 (.p12 / .pfx) file. */
export const pkcs12Info = (p12, password) => json(wasm.pkcs12InfoJson(p12, password));
/** Adds long-term-validation data (/DSS) to a signed PDF. */
export const addLtv = (pdfBytes) => wasm.addLtv(pdfBytes);

export class PdfDocument {
  /** @param {import('./wasm/nexpdf.js').WasmDocument} raw */
  constructor(raw) {
    Object.defineProperty(this, 'raw', { value: raw });
  }

  /** Opens a PDF — or a Word / Excel / PowerPoint file, converted — from a path or bytes. */
  static async open(source, { password } = {}) {
    return new PdfDocument(WasmDocument.open(await bytesOf(source), password));
  }
  static fromBytes(bytes, { password } = {}) { return new PdfDocument(WasmDocument.open(bytes, password)); }
  static fromHtml(html) { return new PdfDocument(WasmDocument.fromHtml(html)); }

  get pageCount() { return this.raw.pageCount(); }
  pageSize(page) { return { width: this.raw.pageWidth(page), height: this.raw.pageHeight(page) }; }
  text(page) { return this.raw.extractPageText(page); }
  markdown() { return this.raw.extractMarkdown(); }
  search(query) { return json(this.raw.searchJson(query)); }
  metadata() { return json(this.raw.metadataJson()); }
  outlines() { return json(this.raw.outlinesJson()); }
  security() { return json(this.raw.securityJson()); }

  toBytes() { return this.raw.saveBytes(); }
  async save(path) { await writeFile(path, this.raw.saveBytes()); return path; }
  /** PNG of a page. */
  render(page, { dpi = 150 } = {}) { return this.raw.renderPagePng(page, dpi); }

  toDocx() { return this.raw.toDocx(); }
  toXlsx() { return this.raw.toXlsx(); }
  toPptx() { return this.raw.toPptx(); }
  toHtml() { return this.raw.toHtml(); }
  /** Responsive HTML for reading on phones: `{ pages, images, full_page, title }`. */
  toReflowHtml(options) { return this.raw.toReflowHtml(str(options)); }

  annotations(page) { return json(this.raw.annotationsJson(page)); }
  addAnnotation({ page = 0, kind, color = '#E5484D', opacity = 1, contents = '', rect }) {
    const [llx, lly, urx, ury] = rect;
    return this.raw.addAnnotation(page, kind, color, opacity, contents, llx, lly, urx, ury);
  }
  /** Picture stamp from RGBA pixels. */
  addImageStamp({ page = 0, rect, rgba, width, height, opacity = 1 }) {
    const [llx, lly, urx, ury] = rect;
    return this.raw.addImageStamp(page, llx, lly, urx, ury, rgba, width, height, opacity);
  }
  /** Stores a measurement: `{ kind: 'distance'|'perimeter'|'area', points: [[x,y],…], unit, per_point, label }`. */
  addMeasurement(page, measurement) { return json(this.raw.addMeasurement(page, str(measurement))); }
  measurements() { return json(this.raw.measurementsJson()); }
  /** `{ color, fit, scale, opacity, pages }`, optionally a picture as RGB pixels. */
  setBackground(options = {}, image) {
    return image ? this.raw.setPageBackground(str(options), image.rgb, image.width, image.height) : this.raw.setPageBackground(str(options), new Uint8Array(0), 0, 0);
  }
  removeBackground(pages) { return this.raw.removePageBackground(str(pages ?? [])); }

  formFields() { return json(this.raw.formFieldsJson()); }
  fillField(name, value) { return this.raw.fillFormField(name, String(value)); }
  fillForm(values) { return this.raw.importFormJson(str(values)); }
  flattenForms() { return this.raw.flattenForms(); }

  /** OCR scanned pages and add a searchable text layer: `{ engine, languages, dpi, pages, force }`. */
  ocr(options) { return json(this.raw.ocr(str(options))); }
  optimize() { return json(this.raw.optimize()); }

  merge(other) { return this.raw.appendDocument(other.raw ?? other); }
  extractPages(indices) { return new PdfDocument(this.raw.extractPages(Uint32Array.from(indices))); }
  rotatePage(page, degrees) { return this.raw.rotatePage(page, degrees); }
  deletePage(page) { return this.raw.deletePage(page); }

  addWatermark(text) { return this.raw.addWatermark(text); }
  redact(page, [llx, lly, urx, ury], { fillWhite = false } = {}) { return this.raw.applyRedaction(page, llx, lly, urx, ury, fillWhite ? 1 : 0); }
  encrypt(userPassword, ownerPassword, permissions) {
    return permissions == null ? this.raw.encryptAes256(userPassword, ownerPassword) : this.raw.encryptWithPermissions(userPassword, ownerPassword, permissions);
  }
  /** Signs with a self-signed test identity (PAdES B-B). Returns the signed file bytes. */
  signTest({ signer, reason, location } = {}) { return this.raw.signPades(signer, reason, location); }
  /** Signs with a PKCS#12 identity. `options`: `{ level, reason, location, tsa, visible, … }` as in the C SDK. */
  sign(p12, password, options) { return this.raw.signPkcs12(p12, password, str(options)); }

  close() { this.raw.free(); }
}

export { NexPdfClient } from './client.mjs';
