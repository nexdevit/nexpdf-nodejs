/**
 * @nexdevit/nexpdf-node — NexPDF Node.js Server & Conversion SDK
 * Supports native REST/batch worker or WASM/FFI integration.
 */
export class NexPdfClient {
  constructor(serverUrl = 'http://127.0.0.1:7878') {
    this.serverUrl = serverUrl.replace(/\/$/, '');
  }

  async uploadPdf(buffer, filename = 'document.pdf') {
    const res = await fetch(`${this.serverUrl}/api/upload`, {
      method: 'POST',
      headers: { 'X-Filename': filename },
      body: buffer,
    });
    return res.json();
  }

  async fromHtml(html) {
    const res = await fetch(`${this.serverUrl}/api/generate/html`, {
      method: 'POST',
      body: html,
    });
    return res.json();
  }

  async convertTo(format) {
    const res = await fetch(`${this.serverUrl}/api/export/${format}`);
    return Buffer.from(await res.arrayBuffer());
  }

  async renderPagePng(pageIndex = 0, dpi = 150) {
    const res = await fetch(`${this.serverUrl}/api/page/${pageIndex}/png?dpi=${dpi}`);
    return Buffer.from(await res.arrayBuffer());
  }
}
