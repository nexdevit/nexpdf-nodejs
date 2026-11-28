import type { WasmDocument } from './wasm/nexpdf.js';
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

export interface OcrOptions { engine?: 'auto' | 'builtin' | 'tesseract'; languages?: string; dpi?: number; pages?: number[]; force?: boolean }
export interface OcrReport { engine: string; pages: number; skipped: number; words: number; confidence: number; text: string[] }
export interface Measurement { kind: 'distance' | 'perimeter' | 'area'; points: Array<[number, number]>; unit?: string; per_point?: number; label?: string; color?: string }
export interface BackgroundOptions { color?: string | null; fit?: 'cover' | 'stretch' | 'center'; scale?: number; opacity?: number; pages?: number[] }

export class PdfDocument {
  readonly raw: WasmDocument;
  static open(source: Source, options?: { password?: string }): Promise<PdfDocument>;
  static fromBytes(bytes: Uint8Array, options?: { password?: string }): PdfDocument;
  static fromHtml(html: string): PdfDocument;
  readonly pageCount: number;
  pageSize(page: number): { width: number; height: number };
  text(page: number): string;
  markdown(): string;
  search(query: string): Array<Record<string, unknown>>;
  metadata(): Record<string, unknown>;
  outlines(): Array<Record<string, unknown>>;
  security(): Record<string, unknown>;
  toBytes(): Uint8Array;
  save(path: string): Promise<string>;
  render(page: number, options?: { dpi?: number }): Uint8Array;
  toDocx(): Uint8Array;
  toXlsx(): Uint8Array;
  toPptx(): Uint8Array;
  toHtml(): string;
  toReflowHtml(options?: { pages?: number[]; images?: boolean; full_page?: boolean; title?: string }): string;
  annotations(page: number): Array<Record<string, unknown>>;
  addAnnotation(a: { page?: number; kind: string; color?: string; opacity?: number; contents?: string; rect: Rect }): number;
  addImageStamp(s: { page?: number; rect: Rect; rgba: Uint8Array; width: number; height: number; opacity?: number }): number;
  addMeasurement(page: number, m: Measurement): { num: number; gen: number; value: number; text: string };
  measurements(): Array<Measurement & { page: number; num: number; gen: number; value: number; text: string; scale: string | null }>;
  setBackground(options?: BackgroundOptions, image?: { rgb: Uint8Array; width: number; height: number }): number;
  removeBackground(pages?: number[]): number;
  formFields(): Array<Record<string, unknown>>;
  fillField(name: string, value: string | number | boolean): number;
  fillForm(values: Record<string, unknown> | string): number;
  flattenForms(): number;
  ocr(options?: OcrOptions): OcrReport;
  optimize(): Record<string, number>;
  merge(other: PdfDocument | WasmDocument): number;
  extractPages(indices: number[]): PdfDocument;
  rotatePage(page: number, degrees: number): number;
  deletePage(page: number): number;
  addWatermark(text: string): number;
  redact(page: number, rect: Rect, options?: { fillWhite?: boolean }): number;
  encrypt(userPassword: string, ownerPassword: string, permissions?: number): number;
  signTest(o?: { signer?: string; reason?: string; location?: string }): Uint8Array;
  sign(p12: Uint8Array, password: string, options?: Record<string, unknown>): Uint8Array;
  close(): void;
}
