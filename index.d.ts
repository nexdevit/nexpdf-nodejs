import type { WasmDocument } from './wasm/nexpdf.js';
import type { CompleteOnlineOptions, OnlineSigning, SignOnlineOptions } from './signing';
// Every function of the WebAssembly module (generated from the C header); the declarations
// below replace the raw functions of the same name.
export * from './api';
export type * from './signing';
export { WasmDocument } from './wasm/nexpdf.js';
export { NexPdfClient } from './client.mjs';

export type Rect = [llx: number, lly: number, urx: number, ury: number];
export type Source = string | Uint8Array | ArrayBuffer;

export function activateLicense(keyOrXml: string, appId?: string): number;
export function licenseStatus(): { state: string; licensee?: string; tier?: string; modules: string[]; days_left?: number; watermark?: boolean };
export function version(): string;
export function verifySignatures(pdfBytes: Uint8Array, rootsPem?: string): Array<Record<string, unknown>>;
export function pkcs12Info(p12: Uint8Array, password: string): Record<string, unknown>;
export function addLtv(pdfBytes: Uint8Array): Uint8Array;
/** What `PdfDocument.open` does with these bytes. */
export function detectKind(bytes: Uint8Array): 'ebook' | 'office' | 'pdf';
/** External signing, step 2: the bytes the HSM / card / KMS signs (DER signed attributes). */
export function externalSignatureData(prepared: Uint8Array, cert: Uint8Array): Uint8Array;
/** External signing, step 3: the signed PDF. */
export function completeExternalSignature(
  prepared: Uint8Array,
  cert: Uint8Array,
  signature: Uint8Array,
  options?: { algorithm?: 'rsa' | 'ecdsa' | 0 | 1; tsa_url?: string; ltv?: boolean },
): Uint8Array;

/**
 * Online signing levels (PAdES B-T, B-LT, B-LTA): the engine signs, `fetch` gets the
 * time-stamps and the OCSP / CRL data. See `PdfDocument.signOnline` too.
 */
export declare const timestampSignature: OnlineSigning['timestampSignature'];
export declare const addLtvOnline: OnlineSigning['addLtvOnline'];
export declare const timestampDocument: OnlineSigning['timestampDocument'];
export declare const upgradeSignature: OnlineSigning['upgradeSignature'];
export declare const signPkcs12Online: OnlineSigning['signPkcs12Online'];
/** External signing, step 3, at any level (`{ algorithm, level, tsaUrl }`). */
export function completeExternalSignatureOnline(prepared: Uint8Array, cert: Uint8Array, signature: Uint8Array, options?: CompleteOnlineOptions): Promise<Uint8Array>;

/** Thrown by `open` / `fromBytes`. */
export interface OpenError extends Error {
  /** The file is encrypted and the password was missing or wrong. */
  passwordRequired: boolean;
  wrongPassword: boolean;
}
export interface PageLabelRange { start: number; style?: 'decimal' | 'roman' | 'ROMAN' | 'letters' | 'LETTERS' | 'none'; prefix?: string; first?: number }
export interface SignOptions { name?: string; reason?: string; location?: string; contact?: string; field?: string; appearance?: { page?: number; rect?: Rect; ink?: string; text?: string }; [k: string]: unknown }

export interface OcrOptions { engine?: 'auto' | 'builtin' | 'tesseract'; languages?: string; dpi?: number; pages?: number[]; force?: boolean }
export interface OcrReport { engine: string; pages: number; skipped: number; words: number; confidence: number; text: string[] }
export interface Measurement { kind: 'distance' | 'perimeter' | 'area'; points: Array<[number, number]>; unit?: string; per_point?: number; label?: string; color?: string }
export interface BackgroundOptions { color?: string | null; fit?: 'cover' | 'stretch' | 'center'; scale?: number; opacity?: number; pages?: number[] }

export class PdfDocument {
  readonly raw: WasmDocument;
  static open(source: Source, options?: { password?: string }): Promise<PdfDocument>;
  static fromBytes(bytes: Uint8Array, options?: { password?: string }): PdfDocument;
  static fromHtml(html: string): PdfDocument;
  /** EPUB, FictionBook, XPS / OpenXPS or CBZ, converted. */
  static fromEbook(source: Source): Promise<PdfDocument>;
  /** Word / Excel / PowerPoint, converted. */
  static fromOffice(source: Source): Promise<PdfDocument>;
  /** JPEG / PNG / TIFF, one page per picture. */
  static fromImage(source: Source): Promise<PdfDocument>;
  readonly pageCount: number;
  pageSize(page: number): { width: number; height: number };
  pageView(page: number): { width: number; height: number; rotation: number; user_unit: number; crop: Rect; to_display: number[] };
  text(page: number): string;
  markdown(): string;
  search(query: string): Array<Record<string, unknown>>;
  metadata(): Record<string, unknown>;
  setMetadata(m: { title?: string; author?: string; subject?: string; keywords?: string }): number;
  outlines(): Array<Record<string, unknown>>;
  security(): Record<string, unknown>;
  pageLabels(): { labels: string[]; ranges: PageLabelRange[] };
  setPageLabels(ranges: PageLabelRange[]): number;
  toBytes(): Uint8Array;
  /** Linearized ("Fast Web View") PDF bytes. */
  toLinearizedBytes(): Uint8Array;
  save(path: string, options?: { linearized?: boolean }): Promise<string>;
  render(page: number, options?: { dpi?: number }): Uint8Array;
  thumbnail(page: number, maxSize?: number): Uint8Array;
  toDocx(): Uint8Array;
  toXlsx(): Uint8Array;
  toPptx(): Uint8Array;
  toHtml(): string;
  toReflowHtml(options?: { pages?: number[]; images?: boolean; full_page?: boolean; title?: string }): string;
  annotations(page: number): Array<Record<string, unknown>>;
  addAnnotation(a: { page?: number; kind: string; color?: string; opacity?: number; contents?: string; rect: Rect }): number;
  removeAnnotation(page: number, ref: { num: number; gen?: number }): number;
  exportXfdf(): string;
  importXfdf(xfdf: string): number;
  addImageStamp(s: { page?: number; rect: Rect; rgba: Uint8Array; width: number; height: number; opacity?: number }): number;
  addMeasurement(page: number, m: Measurement): { num: number; gen: number; value: number; text: string };
  measurements(): Array<Measurement & { page: number; num: number; gen: number; value: number; text: string; scale: string | null }>;
  setBackground(options?: BackgroundOptions, image?: { rgb: Uint8Array; width: number; height: number }): number;
  removeBackground(pages?: number[]): number;
  formFields(): Array<Record<string, unknown>>;
  fillField(name: string, value: string | number | boolean): number;
  fillForm(values: Record<string, unknown> | string): number;
  exportForm(): Record<string, unknown>;
  flattenForms(): number;
  ocr(options?: OcrOptions): OcrReport;
  optimize(): Record<string, number>;
  /** Compacts internal buffers; the approximate number of bytes reclaimed. */
  trimMemory(): number;
  memoryUsage(): number;
  merge(other: PdfDocument | WasmDocument): number;
  extractPages(indices: number[]): PdfDocument;
  rotatePage(page: number, degrees: number): number;
  deletePage(page: number): number;
  movePage(from: number, to: number): number;
  addWatermark(text: string): number;
  redact(page: number, rect: Rect, options?: { fillWhite?: boolean }): number;
  encrypt(userPassword: string, ownerPassword: string, permissions?: number): number;
  removePassword(ownerPassword?: string): number;
  signTest(o?: { signer?: string; reason?: string; location?: string }): Uint8Array;
  sign(p12: Uint8Array, password: string, options?: Record<string, unknown>): Uint8Array;
  /** External signing, step 1: this document with an empty signature (then `externalSignatureData`). */
  prepareExternalSignature(cert: Uint8Array, options?: SignOptions): Uint8Array;
  /** Signs at any PAdES level (`{ level: 'B-LTA', tsaUrl, … }`); the network part goes through `fetch`. */
  signOnline(p12: Uint8Array, password: string, options?: SignOnlineOptions): Promise<Uint8Array>;
  close(): void;
}
