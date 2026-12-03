// node --test test/sync.e2e.mjs — the sync client's transports against a running NexPDF WebViewer
// server (scripts/sync-e2e.sh node sets NEXPDF_SYNC_E2E_URL): Node's own WebSocket, the SSE
// fallback, and the server's per-record merge. The engine is a stub; the real engine's clients
// are covered by the Swift and Android end-to-end tests.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NexPdfSync } from '../sync.mjs';

const url = process.env.NEXPDF_SYNC_E2E_URL;

const until = async (cond, what) => {
  for (let i = 0; i < 500; i++) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`timed out waiting for ${what}`);
};

/** Holds the records it was given; `edit` makes a new local version of one. */
function engine() {
  return {
    clientId: null,
    clock: 0,
    pending: [],
    received: [],
    syncSetClientId(id) { this.clientId = id; return 1; },
    syncExportLocalJson(since) {
      return JSON.stringify({ format: 'nexpdf-sync/2', client: this.clientId, clock: this.clock, changes: this.pending.filter((c) => c.version.lamport > since) });
    },
    syncApplyJson(json) {
      const set = JSON.parse(json);
      for (const c of set.changes) {
        this.clock = Math.max(this.clock, c.version.lamport);
        this.received.push(c);
      }
      return JSON.stringify({ ok: true, clock: this.clock, applied: set.changes.map((c) => c.id), ignored: [], conflicts: [], errors: [] });
    },
    edit(id, data) {
      this.clock += 1;
      this.pending.push({ id, type: 'bookmark', version: { lamport: this.clock, client: this.clientId }, deleted: false, data });
    },
  };
}

test('WebSocket and SSE clients exchange changes through a real server', { skip: !url && 'set NEXPDF_SYNC_E2E_URL' }, async () => {
  const ea = engine();
  const eb = engine();
  const a = new NexPdfSync(ea, { url, clientId: 'node-a', name: 'A', flushInterval: 0 });
  const b = new NexPdfSync(eb, { url, clientId: 'node-b', name: 'B', flushInterval: 0, transport: 'sse' });
  await a.connect();
  await b.connect();
  assert.equal(a.transport, 'websocket');
  assert.equal(b.transport, 'sse');

  ea.edit('node-bm-1', { title: 'From A', parent: null, order: 0, dict: {} });
  const r = await a.flush();
  assert.deepEqual(r.applied, ['node-bm-1']);
  await until(() => eb.received.some((c) => c.id === 'node-bm-1' && c.data.title === 'From A'), 'B gets the bookmark');

  // B renames it (pushed over POST); A gets the merged record over its socket.
  const prev = eb.received.find((c) => c.id === 'node-bm-1');
  eb.clock += 1;
  eb.pending.push({ ...prev, version: { lamport: eb.clock, client: 'node-b' }, props: undefined, data: { ...prev.data, title: 'Renamed by B' } });
  await b.flush();
  await until(() => ea.received.some((c) => c.id === 'node-bm-1' && c.data.title === 'Renamed by B'), 'A gets the rename');

  await a.setPresence({ page: 0, cursor: { x: 1, y: 2 } });
  await until(() => b.peers.some((p) => p.client === 'node-a' && p.cursor?.y === 2), 'B sees A');
  a.close();
  b.close();
});
