// node --test test/sync.test.mjs — the sync client's logic against a scripted server and a stub
// engine (the engine's own merge rules are tested in Rust: crates/nexpdf-annot/tests/sync.rs).
// Runs the generated sync.mjs and, when this Node.js can load TypeScript, the web SDK source.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

const modules = { 'sync.mjs': await import('../sync.mjs') };
try {
  modules['web/src/sync.ts'] = await import('../../web/src/sync.ts');
} catch {
  // Node.js without type stripping: the generated file is checked below instead.
}

test('sync.mjs is generated from the web SDK source', () => {
  execFileSync(process.execPath, ['--no-warnings', new URL('../build-sync.mjs', import.meta.url).pathname, '--check']);
});

const tick = () => new Promise((r) => setTimeout(r, 5));
async function until(cond, what) {
  for (let i = 0; i < 400; i++) {
    if (cond()) return;
    await tick();
  }
  assert.fail(`timed out waiting for ${what}`);
}

/** Records engine calls; `pending` are the local changes export returns. */
function stubEngine() {
  return {
    clientId: null,
    pending: [],
    clock: 0,
    applied: [],
    syncSetClientId(id) { this.clientId = id; return 1; },
    syncExportLocalJson(since) {
      const changes = this.pending.filter((c) => c.version.lamport > since);
      return JSON.stringify({ format: 'nexpdf-sync/1', client: this.clientId, clock: this.clock, changes });
    },
    syncApplyJson(json) {
      const set = JSON.parse(json);
      this.applied.push(set);
      for (const c of set.changes) this.clock = Math.max(this.clock, c.version.lamport);
      const conflicts = set.changes.filter((c) => c.data?.conflict).map((c) => ({ id: c.id, winner: 'remote', local: {}, remote: c.version }));
      return JSON.stringify({ ok: true, clock: this.clock, applied: set.changes.map((c) => c.id), ignored: [], conflicts, errors: [] });
    },
    edit(id) {
      this.clock += 1;
      this.pending.push({ id, type: 'annotation', version: { lamport: this.clock, client: this.clientId }, deleted: false, data: { page: 0 } });
    },
  };
}

/** A scripted server: streams are controllable, pushes and presence are recorded. */
function fakeServer() {
  const enc = new TextEncoder();
  const s = { streams: [], pushes: [], presence: [], failPush: false, streamStatus: 200 };
  s.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/api/sync/stream')) {
      if (s.streamStatus !== 200) return new Response('no', { status: s.streamStatus });
      let ctl;
      const body = new ReadableStream({ start(c) { ctl = c; } });
      const st = {
        query: Object.fromEntries(u.searchParams),
        headers: init.headers,
        send: (ev, data) => ctl.enqueue(enc.encode(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`)),
        raw: (text) => ctl.enqueue(enc.encode(text)),
        end: () => ctl.close(),
      };
      s.streams.push(st);
      init.signal?.addEventListener('abort', () => { try { ctl.error(new Error('aborted')); } catch {} });
      return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }
    if (u.pathname.endsWith('/api/sync/push')) {
      const set = JSON.parse(init.body);
      s.pushes.push({ set, headers: init.headers });
      if (s.failPush) return new Response(JSON.stringify({ ok: false, error: 'boom' }), { status: 500 });
      return Response.json({ ok: true, seq: 10 + s.pushes.length, applied: set.changes.map((c) => c.id), ignored: [], conflicts: [], errors: [] });
    }
    if (u.pathname.endsWith('/api/sync/presence')) {
      s.presence.push(JSON.parse(init.body));
      return Response.json({ ok: true });
    }
    return new Response('not found', { status: 404 });
  };
  return s;
}

for (const [name, mod] of Object.entries(modules)) {
  const { NexPdfSync, SseParser } = mod;

  test(`${name}: SSE parser handles split chunks, CRLF, comments and multi-line data`, () => {
    const got = [];
    const p = new SseParser((e, d) => got.push([e, d]));
    p.push('event: chan');
    p.push('ges\r');
    p.push('\ndata: {"a":');
    p.push('1}\r\n\r\n: ping\n\ndata: line1\ndata: line2\n\n');
    p.push('event:x\ndata:y\n');
    assert.deepEqual(got, [['changes', '{"a":1}'], ['message', 'line1\nline2']]);
    p.push('\n');
    assert.deepEqual(got.at(-1), ['x', 'y']);
  });

  test(`${name}: applies other people's changes, skips its own echoes, tracks seq and presence`, async () => {
    const server = fakeServer();
    const engine = stubEngine();
    const sync = new NexPdfSync({ raw: engine }, { url: 'http://h/s/abc/', clientId: 'me', name: 'Me', token: 'nxt_1', fetch: server.fetch, WebSocket: null, flushInterval: 0 });
    assert.equal(engine.clientId, 'me');
    const remote = [];
    const peers = [];
    const conflicts = [];
    sync.on('remote', (r) => remote.push(r));
    sync.on('presence', (p) => peers.push(p));
    sync.on('conflict', (c) => conflicts.push(c));
    const connected = sync.connect();
    await until(() => server.streams.length === 1, 'stream');
    const st = server.streams[0];
    assert.deepEqual(st.query, { since: '0', client: 'me', name: 'Me' });
    assert.equal(st.headers.Authorization, 'Bearer nxt_1');
    st.send('hello', { seq: 3, clock: 2, client: 'me' });
    await connected;
    assert.equal(sync.status, 'online');

    const ch = (id, client, lamport, extra = {}) => ({ id, type: 'annotation', version: { lamport, client }, deleted: false, data: { page: 0, ...extra } });
    st.send('changes', { format: 'nexpdf-sync/1', client: 'bob', seq: 5, changes: [ch('a1', 'bob', 4), ch('a2', 'me', 3)] });
    await until(() => remote.length === 1, 'remote');
    assert.deepEqual(engine.applied[0].changes.map((c) => c.id), ['a1'], 'own changes are not re-applied');
    assert.equal(sync.seq, 5);
    st.send('changes', { client: 'me', seq: 6, changes: [ch('a3', 'me', 5)] });
    await until(() => sync.seq === 6, 'seq 6');
    assert.equal(engine.applied.length, 1, 'an echo of our own push applies nothing');
    st.send('changes', { client: 'carol', seq: 7, changes: [ch('a4', 'carol', 9, { conflict: true })] });
    await until(() => conflicts.length === 1, 'conflict');

    st.send('presence', { peers: [{ client: 'me', name: 'Me' }, { client: 'bob', name: 'Bob', page: 2, cursor: { x: 1, y: 2 } }] });
    await until(() => peers.length === 1, 'presence');
    assert.deepEqual(sync.peers.map((p) => p.client), ['bob']);
    await sync.setPresence({ page: 4, cursor: { x: 5, y: 6 } });
    assert.deepEqual(server.presence[0], { client: 'me', name: 'Me', color: '', page: 4, cursor: { x: 5, y: 6 } });
    sync.close();
    assert.equal(sync.status, 'closed');
  });

  test(`${name}: flush pushes only new local changes and retries after a failure`, async () => {
    const server = fakeServer();
    const engine = stubEngine();
    const sync = new NexPdfSync(engine, { url: 'http://h', clientId: 'me', fetch: server.fetch, WebSocket: null, flushInterval: 0 });
    assert.equal(await sync.flush(), null, 'nothing to push');
    assert.equal(server.pushes.length, 0);

    engine.edit('x1');
    engine.edit('x2');
    const r = await sync.flush();
    assert.deepEqual(r.applied, ['x1', 'x2']);
    assert.equal(server.pushes[0].headers['X-Client'], 'me');
    assert.equal(server.pushes[0].headers['Content-Type'], 'application/json');
    assert.equal(sync.pushedClock, 2);
    assert.equal(await sync.flush(), null, 'already pushed');

    engine.edit('x3');
    server.failPush = true;
    await assert.rejects(sync.flush(), /HTTP 500/);
    assert.equal(sync.pushedClock, 2, 'a failed push is not counted');
    server.failPush = false;
    const again = await sync.flush();
    assert.deepEqual(again.applied, ['x3']);
    assert.equal(sync.pushedClock, 3);
  });

  test(`${name}: reconnects after the stream ends, resuming from the last seq`, async () => {
    const server = fakeServer();
    const sync = new NexPdfSync(stubEngine(), { url: 'http://h', clientId: 'me', fetch: server.fetch, WebSocket: null, flushInterval: 0, reconnectDelay: 5 });
    const statuses = [];
    sync.on('status', (s) => statuses.push(s));
    const connected = sync.connect();
    await until(() => server.streams.length === 1, 'stream');
    server.streams[0].send('hello', { seq: 0 });
    await connected;
    server.streams[0].send('changes', { client: 'bob', seq: 8, changes: [] });
    await until(() => sync.seq === 8, 'seq');
    server.streams[0].end();
    await until(() => server.streams.length === 2, 'reconnect');
    assert.equal(server.streams[1].query.since, '8');
    server.streams[1].send('hello', { seq: 8 });
    await until(() => sync.status === 'online', 'online again');
    assert.deepEqual(statuses, ['connecting', 'online', 'offline', 'connecting', 'online']);
    sync.close();
  });

  test(`${name}: a rejected token is not retried`, async () => {
    const server = fakeServer();
    server.streamStatus = 401;
    const sync = new NexPdfSync(stubEngine(), { url: 'http://h', clientId: 'me', fetch: server.fetch, WebSocket: null, flushInterval: 0, reconnectDelay: 5 });
    await assert.rejects(sync.connect(), /HTTP 401/);
    assert.equal(sync.status, 'closed');
  });
}

/** A scripted WebSocket class: sockets are recorded and driven by the test. */
function fakeSockets() {
  const made = [];
  class FakeSocket {
    constructor(url, protocols) {
      this.url = url;
      this.protocols = protocols;
      this.readyState = 0;
      this.sent = [];
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      made.push(this);
    }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() { this.drop(); }
    // test side
    accept() { this.readyState = 1; this.onopen?.({}); }
    emit(event, data) { this.onmessage?.({ data: JSON.stringify({ event, data }) }); }
    drop() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({}); }
  }
  return { made, FakeSocket };
}

for (const [name, mod] of Object.entries(modules)) {
  const { NexPdfSync } = mod;

  test(`${name}: prefers a WebSocket: token as subprotocol, pushes and presence over the socket`, async () => {
    const server = fakeServer();
    const { made, FakeSocket } = fakeSockets();
    const engine = stubEngine();
    const sync = new NexPdfSync(engine, { url: 'https://h/s/abc', clientId: 'me', name: 'Me', token: 'nxt_1', fetch: server.fetch, WebSocket: FakeSocket, flushInterval: 0 });
    const remote = [];
    sync.on('remote', (r) => remote.push(r));
    const connected = sync.connect();
    assert.equal(made.length, 1);
    const ws = made[0];
    assert.equal(ws.url, 'wss://h/s/abc/api/sync/ws?since=0&client=me&name=Me');
    assert.deepEqual(ws.protocols, ['nexpdf-sync', 'bearer.nxt_1']);
    ws.accept();
    ws.emit('hello', { seq: 2, transport: 'websocket' });
    await connected;
    assert.equal(sync.transport, 'websocket');
    ws.emit('changes', { client: 'bob', seq: 4, changes: [{ id: 'b1', type: 'page', version: { lamport: 3, client: 'bob' }, deleted: false, data: {}, props: { rotate: [3, 'bob'] } }] });
    await until(() => remote.length === 1, 'remote');
    assert.equal(sync.seq, 4);

    engine.edit('x1');
    const pushing = sync.flush();
    await until(() => ws.sent.length === 1, 'push sent');
    const msg = ws.sent[0];
    assert.equal(msg.type, 'push');
    assert.deepEqual(msg.changes.changes.map((c) => c.id), ['x1']);
    ws.emit('pushed', { id: msg.id, status: 200, ok: true, seq: 5, applied: ['x1'], ignored: [], conflicts: [], errors: [] });
    assert.deepEqual((await pushing).applied, ['x1']);
    assert.equal(server.pushes.length, 0, 'not over HTTP');
    assert.equal(sync.pushedClock, 4);

    // A refused push (read-only token) is an error and is not counted.
    engine.edit('x2');
    const refused = sync.flush();
    await until(() => ws.sent.length === 2, 'second push');
    ws.emit('pushed', { id: ws.sent[1].id, status: 403, ok: false, error: 'read-only access' });
    await assert.rejects(refused, /HTTP 403 read-only/);
    assert.equal(sync.pushedClock, 4);

    await sync.setPresence({ page: 3 });
    assert.deepEqual(ws.sent[2], { type: 'presence', client: 'me', name: 'Me', color: '', page: 3, cursor: null });
    assert.equal(server.presence.length, 0);

    // A pending push fails when the socket drops.
    const lost = sync.flush();
    await until(() => ws.sent.length === 4, 'third push');
    ws.drop();
    await assert.rejects(lost, /closed/);
    sync.close();
  });

  test(`${name}: falls back to SSE when the socket cannot be opened`, async () => {
    const server = fakeServer();
    const { made, FakeSocket } = fakeSockets();
    const sync = new NexPdfSync(stubEngine(), { url: 'http://h', clientId: 'me', fetch: server.fetch, WebSocket: FakeSocket, flushInterval: 0, reconnectDelay: 5 });
    const connected = sync.connect();
    made[0].drop(); // e.g. a proxy without upgrades
    await until(() => server.streams.length === 1, 'SSE stream');
    server.streams[0].send('hello', { seq: 0 });
    await connected;
    assert.equal(sync.transport, 'sse');
    // Later reconnects stay on SSE.
    server.streams[0].end();
    await until(() => server.streams.length === 2, 'reconnect');
    assert.equal(made.length, 1);
    sync.close();
  });

  test(`${name}: a socket that was online reconnects as a socket`, async () => {
    const { made, FakeSocket } = fakeSockets();
    const sync = new NexPdfSync(stubEngine(), { url: 'http://h', clientId: 'me', fetch: fakeServer().fetch, WebSocket: FakeSocket, flushInterval: 0, reconnectDelay: 5 });
    const connected = sync.connect();
    made[0].accept();
    made[0].emit('hello', { seq: 0 });
    await connected;
    made[0].emit('changes', { client: 'bob', seq: 9, changes: [] });
    await until(() => sync.seq === 9, 'seq');
    made[0].drop();
    await until(() => made.length === 2, 'socket reconnect');
    assert.match(made[1].url, /since=9/);
    sync.close();
  });
}

// BIND-05 / BIND-06: failures surface, dead connections are left, and old connections stay quiet.
for (const [name, mod] of Object.entries(modules)) {
  const { NexPdfSync } = mod;
  const ch = (id, client, lamport) => ({ id, type: 'annotation', version: { lamport, client }, deleted: false, data: { page: 0 } });

  test(`${name}: a batch the engine refuses raises error and is fetched again from the last good seq`, async () => {
    const server = fakeServer();
    const engine = stubEngine();
    const realApply = engine.syncApplyJson.bind(engine);
    let refuse = true;
    engine.syncApplyJson = (json) => {
      if (refuse) throw new Error('module not licensed');
      return realApply(json);
    };
    const sync = new NexPdfSync(engine, { url: 'http://h', clientId: 'me', fetch: server.fetch, WebSocket: null, flushInterval: 0, reconnectDelay: 5 });
    const errors = [];
    sync.on('error', (e) => errors.push(e));
    const connected = sync.connect();
    await until(() => server.streams.length === 1, 'stream');
    server.streams[0].send('hello', { seq: 4 });
    await connected;
    server.streams[0].send('changes', { client: 'bob', seq: 5, changes: [ch('a1', 'bob', 4)] });
    await until(() => errors.length === 1, 'error event');
    assert.match(errors[0].message, /applying remote changes failed.*module not licensed/);
    assert.equal(sync.seq, 0, 'seq did not advance past the batch that failed');
    await until(() => server.streams.length === 2, 'reconnect');
    assert.equal(server.streams[1].query.since, '0');
    refuse = false;
    server.streams[1].send('hello', { seq: 5 });
    server.streams[1].send('changes', { client: 'bob', seq: 5, changes: [ch('a1', 'bob', 4)] });
    await until(() => sync.seq === 5, 'applied after the retry');
    sync.close();
  });

  test(`${name}: close() then connect() leaves one live connection and applies once`, async () => {
    const { made, FakeSocket } = fakeSockets();
    const engine = stubEngine();
    const sync = new NexPdfSync(engine, { url: 'http://h', clientId: 'me', fetch: fakeServer().fetch, WebSocket: FakeSocket, flushInterval: 0, reconnectDelay: 5 });
    const remote = [];
    sync.on('remote', (r) => remote.push(r));
    const first = sync.connect();
    assert.equal(sync.connect(), first, 'connect() while connecting is the same connection');
    made[0].accept();
    made[0].emit('hello', { seq: 0 });
    await first;
    sync.close();
    const second = sync.connect();
    made[1].accept();
    made[1].emit('hello', { seq: 0 });
    await second;
    // The old socket speaks and closes late: neither is heard.
    made[0].onmessage?.({ data: JSON.stringify({ event: 'changes', data: { client: 'bob', seq: 3, changes: [ch('x', 'bob', 2)] } }) });
    made[0].onclose?.({});
    made[1].emit('changes', { client: 'bob', seq: 4, changes: [ch('y', 'bob', 3)] });
    await until(() => remote.length === 1, 'remote');
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(made.length, 2, 'no third socket from the old close');
    assert.deepEqual(engine.applied.map((s) => s.changes[0].id), ['y']);
    assert.equal(sync.seq, 4);
    sync.close();
  });

  test(`${name}: an unanswered socket push times out, drops the socket and the queue moves on`, async () => {
    const { made, FakeSocket } = fakeSockets();
    const engine = stubEngine();
    const sync = new NexPdfSync(engine, { url: 'http://h', clientId: 'me', fetch: fakeServer().fetch, WebSocket: FakeSocket, flushInterval: 0, reconnectDelay: 5, requestTimeout: 40 });
    const errors = [];
    sync.on('error', (e) => errors.push(e));
    const connected = sync.connect();
    made[0].accept();
    made[0].emit('hello', { seq: 0 });
    await connected;
    engine.edit('a1');
    await assert.rejects(sync.flush(), /no answer within/);
    assert.equal(sync.pushedClock, 0, 'the change is still pending');
    await until(() => made.length === 2, 'reconnect after the dead socket');
    made[1].accept();
    made[1].emit('hello', { seq: 0 });
    made[1].emit('changes', { client: 'bob', seq: 2, changes: [ch('b1', 'bob', 5)] });
    await until(() => sync.seq === 2, 'a remote apply is not stuck behind the lost push');
    sync.close();
  });

  test(`${name}: a push over HTTP that never answers is aborted`, async () => {
    const hang = (url, init = {}) => new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    const engine = stubEngine();
    const sync = new NexPdfSync(engine, { url: 'http://h', clientId: 'me', fetch: hang, WebSocket: null, flushInterval: 0, requestTimeout: 30 });
    engine.edit('a1');
    await assert.rejects(sync.flush(), /sync push: no answer within/);
    await assert.rejects(sync.downloadDocument(), /sync document: no answer within/);
    await assert.rejects(sync.setPresence({ page: 1 }), /sync presence: no answer within/);
  });

  test(`${name}: flushes waiting behind a slow push share one slot`, async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    let pushes = 0;
    const fetchSlow = async (url, init = {}) => {
      pushes++;
      await gate;
      return Response.json({ ok: true, seq: 1, applied: [], ignored: [], conflicts: [], errors: [] });
    };
    const engine = stubEngine();
    const sync = new NexPdfSync(engine, { url: 'http://h', clientId: 'me', fetch: fetchSlow, WebSocket: null, flushInterval: 0 });
    engine.edit('a1');
    const running = sync.flush();
    await until(() => pushes === 1, 'first push in flight');
    const queued = [sync.flush(), sync.flush(), sync.flush()];
    assert.equal(queued[0], queued[1]);
    assert.equal(queued[1], queued[2], 'one queued flush, however many callers');
    release();
    await running;
    await Promise.all(queued);
    assert.equal(pushes, 1, 'the queued flush found nothing new to push');
  });

  test(`${name}: a silent SSE stream is dropped and re-opened`, async () => {
    const server = fakeServer();
    const sync = new NexPdfSync(stubEngine(), { url: 'http://h', clientId: 'me', fetch: server.fetch, WebSocket: null, flushInterval: 0, reconnectDelay: 5, idleTimeout: 60 });
    const errors = [];
    sync.on('error', (e) => errors.push(e));
    const connected = sync.connect();
    await until(() => server.streams.length === 1, 'stream');
    server.streams[0].send('hello', { seq: 0 });
    await connected;
    await until(() => server.streams.length === 2, 'reconnect after the silence');
    assert.match(errors[0].message, /nothing received/);
    // A ping comment counts as a sign of life.
    server.streams[1].send('hello', { seq: 0 });
    for (let i = 0; i < 6; i++) {
      server.streams[1].raw(': ping\n\n');
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(server.streams.length, 2, 'pings keep the stream open');
    sync.close();
  });
}
