# @nexpdf/node

> This repository holds the open-source (MIT) bindings of **NexPDF**, a commercial PDF SDK.
> The NexPDF engine it calls is proprietary and distributed separately as binaries; viewing works
> without a key, and every other feature needs a NexPDF license key. Synced from the NexPDF source
> tree at commit `75cef4a`.


The NexPDF SDK in-process for Node.js 18+ (also Deno and Bun) through WebAssembly. There is no native addon and no server. The same build runs on Linux, macOS, Windows and serverless.

```js
import { readFile } from 'node:fs/promises';
import { activateLicense, PdfDocument, verifySignatures } from '@nexpdf/node';

activateLicense(await readFile('license.xml', 'utf8'), 'my-service');   // platform "web", app id
const doc = await PdfDocument.open('scan.pdf');      // or .docx / .xlsx / .pptx, converted
const ocr = doc.ocr({ languages: 'por+eng' });       // built-in OCR engine
await writeFile('report.xlsx', doc.toXlsx());
await doc.save('searchable.pdf');
```

`doc.raw` exposes every function of the C SDK (`WasmDocument`, generated from `nexpdf.h`) with the same JSON options.

The Tesseract OCR engine and the TSA, OCSP and CRL network calls are not available under WebAssembly. Use the built-in OCR engine, or the C SDK / web viewer server for those.

- `npm run build` builds `wasm/` with wasm-pack.
- `npm test` runs `test/smoke.mjs`. Set `NEXPDF_LICENSE` to run the licensed paths.
- `@nexpdf/node/client` keeps the HTTP client for a remote NexPDF web viewer server.
