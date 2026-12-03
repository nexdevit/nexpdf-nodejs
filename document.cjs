'use strict';
/**
 * The NexPDF document API over the WebAssembly engine, as CommonJS so that ESM (`index.mjs`) and
 * CommonJS hosts (the Electron main process, `@nexdevit/nexpdf-electron`) share one implementation.
 *
 * Every function of the C SDK is also available on `doc.raw` (a `WasmDocument`), with the same
 * JSON options as the C, Android, iOS and .NET SDKs, and every function of the WebAssembly
 * module is exported as is (api.cjs, generated from the C header).
 *
 * Signing levels that need the network (PAdES B-T, B-LT, B-LTA) run in JavaScript with `fetch`
 * around the engine's steps (signing.cjs): `await doc.signOnline(p12, password, { level, tsaUrl })`.
 */
const { readFile, writeFile } = require('node:fs/promises');

const api = require('./api.cjs');
const { createSigning } = require('./signing.cjs');

const { wasm, WasmDocument } = api;
const signing = createSigning(wasm);

const json = (s) => (s ? JSON.parse(s) : null);
const str = (o) => (o == null ? undefined : typeof o === 'string' ? o : JSON.stringify(o));
const u8 = (b) => (b instanceof Uint8Array ? b : b instanceof ArrayBuffer ? new Uint8Array(b) : Uint8Array.from(b));
const bytesOf = async (src) => (typeof src === 'string' ? readFile(src) : u8(src));

/** Error thrown when opening fails; `passwordRequired` / `wrongPassword` mark password problems. */
function openError(e) {
  const err = e instanceof Error ? e : new Error(String(e));
  err.passwordRequired = /password required|incorrect password/.test(err.message);
  err.wrongPassword = /incorrect password/.test(err.message);
  return err;
}

/** Activates a license key or license XML. `appId` must match the key's application id. Returns 2 (licensed) or 1 (trial). */
function activateLicense(keyOrXml, appId = 'nexpdf-node') {
  return wasm.activateLicense(keyOrXml, appId);
}
const licenseStatus = () => JSON.parse(wasm.licenseStatus());
const version = () => wasm.version();
/** Verifies every signature of a signed PDF file (its exact bytes). */
const verifySignatures = (pdfBytes, rootsPem) =>
  json(rootsPem ? wasm.verifySignaturesWithRootsJson(u8(pdfBytes), rootsPem) : wasm.verifySignaturesJson(u8(pdfBytes)));
/** Certificate details of a PKCS#12 (.p12 / .pfx) file. */
const pkcs12Info = (p12, password) => json(wasm.pkcs12InfoJson(u8(p12), password));
/** Adds long-term-validation data (/DSS) to a signed PDF. */
const addLtv = (pdfBytes) => wasm.addLtv(u8(pdfBytes));
/** What `PdfDocument.open` does with these bytes: 'ebook', 'office' or 'pdf' (PDF or pictures). */
const detectKind = (bytes) => wasm.detectKind(u8(bytes));

/**
 * External signing (HSM, smart card, cloud KMS, signing service), in three steps that need no state
 * in between: `doc.prepareExternalSignature(cert)` → `externalSignatureData(prepared, cert)` (the
 * bytes the device signs) → `completeExternalSignature(prepared, cert, signature)`.
 */
const externalSignatureData = (prepared, cert) => wasm.externalSignatureData(u8(prepared), u8(cert));
/**
 * The signed PDF. `algorithm`: 'rsa' (PKCS#1 v1.5 SHA-256, default) or 'ecdsa' (SHA-256, DER or raw r||s),
 * or 0 / 1. `options`: `{ tsa_url, ltv }` (no network under WebAssembly: leave both out).
 */
function completeExternalSignature(prepared, cert, signature, { algorithm = 'rsa', ...options } = {}) {
  const alg = algorithm === 'ecdsa' || algorithm === 1 ? 1 : 0;
  return wasm.completeExternalSignature(u8(prepared), u8(cert), u8(signature), alg, Object.keys(options).length ? str(options) : undefined);
}

class PdfDocument {
  /** @param {import('./wasm/nexpdf.js').WasmDocument} raw */
  constructor(raw) {
    Object.defineProperty(this, 'raw', { value: raw });
  }

  /**
   * Opens a PDF — or a Word / Excel / PowerPoint file, an EPUB / FictionBook / XPS book or a CBZ comic,
   * converted — from a path or bytes. Encrypted PDFs need `{ password }`; a missing or wrong one
   * throws an error with `passwordRequired` (and `wrongPassword`) set.
   */
  static async open(source, options = {}) {
    return PdfDocument.fromBytes(await bytesOf(source), options);
  }
  static fromBytes(bytes, { password } = {}) {
    try {
      return new PdfDocument(WasmDocument.open(u8(bytes), password));
    } catch (e) {
      throw openError(e);
    }
  }
  static fromHtml(html) { return new PdfDocument(WasmDocument.fromHtml(html)); }
  /** EPUB, FictionBook (.fb2 / .fb2.zip), XPS / OpenXPS or CBZ, converted to PDF (module: conversion). */
  static async fromEbook(source) { return new PdfDocument(WasmDocument.fromEbook(u8(await bytesOf(source)))); }
  /** Word / Excel / PowerPoint, converted to PDF (module: conversion). */
  static async fromOffice(source) { return new PdfDocument(WasmDocument.fromOffice(u8(await bytesOf(source)))); }
  /** JPEG / PNG / TIFF pictures, one page each. */
  static async fromImage(source) { return new PdfDocument(WasmDocument.openImage(u8(await bytesOf(source)))); }

  get pageCount() { return this.raw.pageCount(); }
  pageSize(page) { return { width: this.raw.pageWidth(page), height: this.raw.pageHeight(page) }; }
  /** `{ width, height, rotation, user_unit, crop, to_display }`: how the page is displayed. */
  pageView(page) { return json(this.raw.pageViewJson(page)); }
  text(page) { return this.raw.extractPageText(page); }
  markdown() { return this.raw.extractMarkdown(); }
  search(query) { return json(this.raw.searchJson(query)); }
  metadata() { return json(this.raw.metadataJson()); }
  setMetadata({ title, author, subject, keywords } = {}) { return this.raw.setMetadata(title, author, subject, keywords); }
  outlines() { return json(this.raw.outlinesJson()); }
  security() { return json(this.raw.securityJson()); }
  /** `{ labels: ['i', 'ii', '1'], ranges: [{ start, style, prefix, first }] }`. */
  pageLabels() { return json(this.raw.pageLabelsJson()); }
  /** Ranges `[{ start, style: 'decimal'|'roman'|'ROMAN'|'letters'|'LETTERS'|'none', prefix, first }]`; `[]` removes them. */
  setPageLabels(ranges) { return this.raw.setPageLabelsJson(str(ranges)); }

  toBytes() { return this.raw.saveBytes(); }
  /** Linearized ("Fast Web View") PDF bytes: the first page shows before the download ends. */
  toLinearizedBytes() { return this.raw.saveLinearized(); }
  /** Writes the PDF to `path`; `{ linearized: true }` for Fast Web View. */
  async save(path, { linearized = false } = {}) {
    await writeFile(path, linearized ? this.raw.saveLinearized() : this.raw.saveBytes());
    return path;
  }
  /** PNG of a page. */
  render(page, { dpi = 150 } = {}) { return this.raw.renderPagePng(page, dpi); }
  /** PNG thumbnail whose longer side is `maxSize` pixels. */
  thumbnail(page, maxSize = 256) { return this.raw.renderThumbPng(page, maxSize); }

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
  removeAnnotation(page, { num, gen = 0 }) { return this.raw.removeAnnotation(page, num, gen); }
  exportXfdf() { return this.raw.exportXfdf(); }
  importXfdf(xfdf) { return this.raw.importXfdf(xfdf); }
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
  exportForm() { return json(this.raw.exportFormJson()); }
  flattenForms() { return this.raw.flattenForms(); }

  /** OCR scanned pages and add a searchable text layer: `{ engine, languages, dpi, pages, force }`. */
  ocr(options) { return json(this.raw.ocr(str(options))); }
  optimize() { return json(this.raw.optimize()); }
  /** Compacts internal buffers; returns the approximate number of bytes reclaimed. */
  trimMemory() { return this.raw.trimMemory(); }
  /** Estimated heap memory used by this document, in bytes. */
  memoryUsage() { return this.raw.memoryUsageBytes(); }

  merge(other) { return this.raw.appendDocument(other.raw ?? other); }
  extractPages(indices) { return new PdfDocument(this.raw.extractPages(Uint32Array.from(indices))); }
  rotatePage(page, degrees) { return this.raw.rotatePage(page, degrees); }
  deletePage(page) { return this.raw.deletePage(page); }
  movePage(from, to) { return this.raw.movePage(from, to); }

  addWatermark(text) { return this.raw.addWatermark(text); }
  redact(page, [llx, lly, urx, ury], { fillWhite = false } = {}) { return this.raw.applyRedaction(page, llx, lly, urx, ury, fillWhite ? 1 : 0); }
  encrypt(userPassword, ownerPassword, permissions) {
    return permissions == null ? this.raw.encryptAes256(userPassword, ownerPassword) : this.raw.encryptWithPermissions(userPassword, ownerPassword, permissions);
  }
  /** Removes the encryption (needs owner access: opened with the owner password, or pass it). */
  removePassword(ownerPassword) { return this.raw.removePassword(ownerPassword); }
  /** Signs with a self-signed test identity (PAdES B-B). Returns the signed file bytes. */
  signTest({ signer, reason, location } = {}) { return this.raw.signPades(signer, reason, location); }
  /** Signs with a PKCS#12 identity. `options`: `{ level, reason, location, tsa, visible, … }` as in the C SDK. */
  sign(p12, password, options) { return this.raw.signPkcs12(u8(p12), password, str(options)); }
  /**
   * External signing, step 1: this document with an empty signature. `cert` is the signer
   * certificate (PEM or DER, optionally followed by its chain); `options` as for `sign`
   * (`name`, `reason`, `location`, `field`, `appearance`). Then call `externalSignatureData`.
   */
  prepareExternalSignature(cert, options) { return this.raw.prepareExternalSignature(u8(cert), str(options)); }
  /**
   * Signs at any PAdES level: `{ level: 'B-T' | 'B-LT' | 'B-LTA', tsaUrl, … }` plus the options of
   * `sign`. The engine signs; `fetch` gets the time-stamps and the OCSP / CRL data.
   */
  signOnline(p12, password, options) { return signing.signPkcs12Online(this.raw, u8(p12), password, options); }

  close() { this.raw.free(); }
}

module.exports = {
  // Every function of the WebAssembly module (raw: JSON strings in and out), then the friendlier
  // hand-written calls below, some of which replace the raw function of the same name.
  ...api,
  ...signing,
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
};
