// Types of sync.mjs (same API as @nexdevit/nexpdf-web/sync, sdks/web/src/sync.ts).

export interface SyncEngine {
  syncSetClientId(clientId: string): unknown;
  syncExportLocalJson(sinceVersion: number): string;
  syncApplyJson(changesJson: string): string;
}
export interface SyncVersion { lamport: number; client: string }
export interface SyncChange {
  id: string;
  type: 'annotation' | 'comment' | 'field' | 'bookmark' | 'page' | 'object';
  version: SyncVersion;
  deleted: boolean;
  hash?: string;
  data: Record<string, unknown>;
  props?: Record<string, [number, string]>;
  del?: [number, string];
}
export interface SyncChangeSet { format?: string; client?: string; clock?: number; seq?: number; reset?: boolean; changes: SyncChange[] }
export interface SyncApplyReport {
  ok: boolean;
  clock: number;
  applied: string[];
  ignored: string[];
  conflicts: { id: string; winner: 'local' | 'remote'; local: SyncVersion; remote: SyncVersion }[];
  errors: { id: string; error: string }[];
}
export interface SyncPushResult {
  ok: boolean;
  status?: number;
  seq: number;
  applied: string[];
  ignored: string[];
  conflicts: { id: string; current: SyncVersion }[];
  errors: { id: string; error: string }[];
}
export interface SyncPeer { client: string; name: string; color: string; page: number; cursor: { x: number; y: number } | null; user: string }
export type SyncStatus = 'connecting' | 'online' | 'offline' | 'closed';
export type SyncTransport = 'auto' | 'websocket' | 'sse';
export interface SyncSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
export type SyncSocketConstructor = new (url: string, protocols?: string[]) => SyncSocket;
export interface SyncOptions {
  url: string;
  clientId?: string;
  name?: string;
  color?: string;
  token?: string;
  since?: number;
  flushInterval?: number;
  reconnectDelay?: number;
  /** ms before a push, presence update or document download fails (default 120000; 0 = no limit). */
  requestTimeout?: number;
  /** ms of silence after which the SSE stream is re-opened (default 45000; 0 = off). */
  idleTimeout?: number;
  fetch?: typeof fetch;
  transport?: SyncTransport;
  WebSocket?: SyncSocketConstructor | null;
  credentials?: RequestCredentials;
}
interface Handlers {
  remote: (report: SyncApplyReport, changes: SyncChangeSet) => void;
  pushed: (result: SyncPushResult) => void;
  conflict: (conflicts: SyncApplyReport['conflicts'] | SyncPushResult['conflicts']) => void;
  presence: (peers: SyncPeer[]) => void;
  status: (status: SyncStatus) => void;
  reload: (seq: number) => void;
  error: (error: unknown) => void;
}

export class SseParser {
  constructor(onEvent: (event: string, data: string) => void);
  push(chunk: string): void;
}

export class NexPdfSync {
  constructor(doc: SyncEngine | { raw: SyncEngine }, options: SyncOptions);
  readonly clientId: string;
  seq: number;
  pushedClock: number;
  peers: SyncPeer[];
  status: SyncStatus;
  transport: 'websocket' | 'sse' | null;
  on<K extends keyof Handlers>(event: K, handler: Handlers[K]): () => void;
  connect(): Promise<void>;
  handleEvent(event: string, data: unknown): Promise<void> | void;
  applyRemote(set: SyncChangeSet): Promise<void>;
  flush(): Promise<SyncPushResult | null>;
  setPresence(p: { page?: number; cursor?: { x: number; y: number } | null }): Promise<void>;
  downloadDocument(): Promise<Uint8Array>;
  attach(doc: SyncEngine | { raw: SyncEngine }): void;
  close(): void;
}
