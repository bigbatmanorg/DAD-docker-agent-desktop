// HTTP transport for the API client: plain fetch() to dad-bridge. Runs unchanged in the webview
// and in Node 20+ (tests). Types copied from packages/platform-contract/src/index.ts (old project,
// MIT); the curl/shell transport of the old project is not ported.

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** http://127.0.0.1:<port> of dad-bridge and its token. */
export interface Endpoint { baseUrl: string; token: string }

export interface HttpRequest {
  method: HttpMethod;
  /** Absolute path + query, e.g. `/api/sessions`. Must start with '/'. */
  path: string;
  headers?: Record<string, string>;
  /** UTF-8 request body (JSON). */
  body?: string;
  /** Total timeout (ms) for bounded requests. Streams do not use it. */
  timeoutMs?: number;
  /** Maximum response body bytes; larger bodies fail with `too_large`. */
  maxBytes?: number;
  signal?: AbortSignal;
}

export interface HttpResponse {
  status: number;
  statusText: string;
  /** Lower-cased header names. */
  headers: Record<string, string>;
  body: Uint8Array;
}

export interface HttpStream {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  /** Raw body bytes in arrival order. Ends when the server closes or `cancel()` is called. */
  body: AsyncIterable<Uint8Array>;
  /** Closes the connection. Idempotent. */
  cancel(): Promise<void>;
  /** Resolves when the transport has ended; describes how. Always settles. */
  done: Promise<StreamEnd>;
}

export type StreamEnd =
  | { kind: 'eof' }
  | { kind: 'cancelled' }
  | { kind: 'transport-error'; code: number | null; message: string };

export class PlatformError extends Error {
  readonly code: PlatformErrorCode;
  readonly detail: Record<string, unknown>;
  constructor(code: PlatformErrorCode, message: string, detail: Record<string, unknown> = {}) {
    super(message);
    this.name = 'PlatformError';
    this.code = code;
    this.detail = detail;
  }
}

export type PlatformErrorCode =
  | 'unavailable'
  | 'connect_failed'
  | 'timeout'
  | 'cancelled'
  | 'too_large'
  | 'protocol'
  | 'permission_denied'
  | 'not_found'
  | 'invalid_argument'
  | 'process_failed'
  | 'io'
  | 'unsupported';

export interface Transport {
  request(req: HttpRequest): Promise<HttpResponse>;
  stream(req: HttpRequest): Promise<HttpStream>;
}

function headersOf(r: Response): Record<string, string> {
  const h: Record<string, string> = {};
  r.headers.forEach((v, k) => (h[k.toLowerCase()] = v));
  return h;
}

/** Links an outer signal to a new controller. Returns an unlink function. */
function link(signal: AbortSignal | undefined, ctl: AbortController): () => void {
  if (!signal) return () => {};
  if (signal.aborted) {
    ctl.abort();
    return () => {};
  }
  const on = () => ctl.abort();
  signal.addEventListener('abort', on, { once: true });
  return () => signal.removeEventListener('abort', on);
}

export function fetchTransport(endpoint: Endpoint): Transport {
  const init = (req: HttpRequest, signal: AbortSignal): RequestInit => ({
    method: req.method,
    headers: { ...(req.headers ?? {}), Authorization: `Bearer ${endpoint.token}` },
    ...(req.body !== undefined ? { body: req.body } : {}),
    signal,
  });

  return {
    async request(req) {
      const ctl = new AbortController();
      const unlink = link(req.signal, ctl);
      let timedOut = false;
      const timer = req.timeoutMs ? setTimeout(() => { timedOut = true; ctl.abort(); }, req.timeoutMs) : null;
      try {
        const res = await fetch(endpoint.baseUrl + req.path, init(req, ctl.signal));
        const reader = res.body?.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        if (reader) {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (req.maxBytes && size > req.maxBytes) {
              await reader.cancel().catch(() => {});
              throw new PlatformError('too_large', `response larger than ${req.maxBytes} bytes`);
            }
            chunks.push(value);
          }
        }
        const body = new Uint8Array(size);
        let off = 0;
        for (const c of chunks) {
          body.set(c, off);
          off += c.byteLength;
        }
        return { status: res.status, statusText: res.statusText, headers: headersOf(res), body };
      } catch (e) {
        if (e instanceof PlatformError) throw e;
        if (timedOut) throw new PlatformError('timeout', `${req.method} ${req.path} timed out after ${req.timeoutMs} ms`);
        if (req.signal?.aborted) throw new PlatformError('cancelled', `${req.method} ${req.path} was cancelled`);
        throw new PlatformError('connect_failed', `${req.method} ${req.path} failed: ${(e as Error)?.message ?? String(e)}`);
      } finally {
        if (timer) clearTimeout(timer);
        unlink();
      }
    },

    async stream(req) {
      const ctl = new AbortController();
      const unlink = link(req.signal, ctl);
      let cancelled = false;
      let res: Response;
      try {
        res = await fetch(endpoint.baseUrl + req.path, init(req, ctl.signal));
      } catch (e) {
        unlink();
        if (ctl.signal.aborted) throw new PlatformError('cancelled', `${req.method} ${req.path} was cancelled`);
        throw new PlatformError('connect_failed', `${req.method} ${req.path} failed: ${(e as Error)?.message ?? String(e)}`);
      }
      let settle!: (end: StreamEnd) => void;
      const done = new Promise<StreamEnd>((r) => (settle = r));
      const reader = res.body?.getReader();
      const cancel = async () => {
        if (cancelled) return;
        cancelled = true;
        ctl.abort();
        await reader?.cancel().catch(() => {});
        settle({ kind: 'cancelled' });
      };
      // An abort of the caller's signal is a cancel too.
      ctl.signal.addEventListener('abort', () => void cancel(), { once: true });
      const body = (async function* () {
        try {
          if (!reader) return;
          for (;;) {
            const { done: end, value } = await reader.read();
            if (end) break;
            yield value;
          }
          settle({ kind: 'eof' });
        } catch (e) {
          settle(cancelled || ctl.signal.aborted ? { kind: 'cancelled' } : { kind: 'transport-error', code: null, message: (e as Error)?.message ?? String(e) });
        } finally {
          unlink();
          // The consumer stopped early (break / return): close the connection.
          if (!cancelled) {
            void reader?.cancel().catch(() => {});
          }
          settle({ kind: cancelled ? 'cancelled' : 'eof' });
        }
      })();
      return { status: res.status, statusText: res.statusText, headers: headersOf(res), body, cancel, done };
    },
  };
}
