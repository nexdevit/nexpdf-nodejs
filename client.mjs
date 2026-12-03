/**
 * @nexdevit/nexpdf-node — NexPDF Node.js Server & Conversion SDK
 * Supports native REST/batch worker or WASM/FFI integration.
 */

/** Throws an Error carrying `status` and the server's message when the response is not 2xx. */
async function check(res, what) {
  if (res.ok) return res;
  let detail = '';
  try {
    const text = await res.text();
    try {
      const body = JSON.parse(text);
      detail = (body && (body.error || body.message)) || text;
    } catch {
      detail = text;
    }
  } catch {
    // an unreadable body leaves only the status
  }
  const err = new Error(`${what} failed: HTTP ${res.status}${detail ? `: ${String(detail).slice(0, 500)}` : ''}`);
  err.status = res.status;
  err.body = detail;
  throw err;
}

export class NexPdfClient {
  constructor(serverUrl = 'http://127.0.0.1:7878') {
    this.serverUrl = serverUrl.replace(/\/$/, '');
  }

  async uploadPdf(buffer, filename = 'document.pdf') {
    const res = await fetch(`${this.serverUrl}/api/upload`, {
      method: 'POST',
      headers: { 'X-Filename': encodeURIComponent(filename) },
      body: buffer,
    });
    await check(res, 'upload');
    return res.json();
  }

  async fromHtml(html) {
    const res = await fetch(`${this.serverUrl}/api/generate/html`, {
      method: 'POST',
      body: html,
    });
    await check(res, 'fromHtml');
    return res.json();
  }

  async convertTo(format) {
    const res = await fetch(`${this.serverUrl}/api/export/${format}`);
    await check(res, 'convertTo');
    return Buffer.from(await res.arrayBuffer());
  }

  async renderPagePng(pageIndex = 0, dpi = 150) {
    const res = await fetch(`${this.serverUrl}/api/page/${pageIndex}/png?dpi=${dpi}`);
    await check(res, 'renderPagePng');
    return Buffer.from(await res.arrayBuffer());
  }
}
