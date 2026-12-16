// Outbound HTTP for the collector. Only https, only allow-listed hosts (redirects re-checked),
// bounded time, bounded bytes (counted after decompression), bounded retries.
// ponytail: no DNS-rebinding guard; hosts come from our own reviewed config, never from feed content.

export class FetchError extends Error {
  code: string;
  constructor(code: string, message = code) {
    super(message);
    this.code = code;
  }
}

export interface FetchOptions {
  allowedHosts: readonly string[];
  maxBytes: number;
  timeoutMs: number;
  maxRetries: number;
  maxRetryAfterSeconds: number;
  userAgent: string;
  accept?: string;
  etag?: string;
  lastModified?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export type FetchResult =
  | { status: 200; body: string; etag?: string; lastModified?: string }
  | { status: 304 };

const MAX_REDIRECTS = 3;
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function assertAllowed(url: URL, allowedHosts: readonly string[]): void {
  if (url.protocol !== 'https:') throw new FetchError('blocked-protocol');
  if (url.username || url.password || url.port) throw new FetchError('blocked-url');
  if (/^[\d.]+$/.test(url.hostname) || url.hostname.includes(':') || url.hostname.startsWith('[')) throw new FetchError('blocked-ip');
  if (!allowedHosts.includes(url.hostname)) throw new FetchError('blocked-host');
}

function retryAfterMs(h: string | null, now = Date.now()): number | null {
  if (!h) return null;
  if (/^\d+$/.test(h.trim())) return Number(h) * 1000;
  const t = Date.parse(h);
  return Number.isNaN(t) ? null : Math.max(0, t - now);
}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (declared > maxBytes) throw new FetchError('too-large');
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new FetchError('too-large');
    }
    chunks.push(value);
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(chunks));
}

class Retryable extends Error {
  code: string;
  waitMs: number | null;
  constructor(code: string, waitMs: number | null) {
    super(code);
    this.code = code;
    this.waitMs = waitMs;
  }
}

async function once(start: URL, o: FetchOptions): Promise<FetchResult> {
  const doFetch = o.fetchImpl ?? fetch;
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    assertAllowed(url, o.allowedHosts);
    const headers: Record<string, string> = { 'user-agent': o.userAgent, accept: o.accept ?? '*/*' };
    if (o.etag) headers['if-none-match'] = o.etag;
    if (o.lastModified) headers['if-modified-since'] = o.lastModified;
    let res: Response;
    try {
      res = await doFetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(o.timeoutMs) });
    } catch (e) {
      const name = (e as Error).name;
      throw new Retryable(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network', null);
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      await res.body?.cancel();
      if (!loc) throw new FetchError('bad-redirect');
      url = new URL(loc, url);
      continue;
    }
    if (res.status === 304) {
      await res.body?.cancel();
      return { status: 304 };
    }
    if (res.status === 429 || res.status >= 500) {
      await res.body?.cancel();
      throw new Retryable(`http-${res.status}`, retryAfterMs(res.headers.get('retry-after')));
    }
    if (res.status !== 200) {
      await res.body?.cancel();
      throw new FetchError(`http-${res.status}`);
    }
    const body = await readCapped(res, o.maxBytes);
    return {
      status: 200,
      body,
      etag: res.headers.get('etag')?.slice(0, 200) ?? undefined,
      lastModified: res.headers.get('last-modified')?.slice(0, 100) ?? undefined,
    };
  }
  throw new FetchError('too-many-redirects');
}

export async function safeFetch(rawUrl: string, o: FetchOptions): Promise<FetchResult> {
  const sleep = o.sleep ?? defaultSleep;
  const random = o.random ?? Math.random;
  const url = new URL(rawUrl);
  for (let attempt = 0; ; attempt++) {
    try {
      return await once(url, o);
    } catch (e) {
      if (!(e instanceof Retryable)) throw e;
      if (e.waitMs !== null && e.waitMs > o.maxRetryAfterSeconds * 1000) throw new FetchError('rate-limited');
      if (attempt >= o.maxRetries) throw new FetchError(e.code);
      const backoff = 1000 * 2 ** attempt + Math.floor(random() * 1000);
      await sleep(Math.max(e.waitMs ?? 0, backoff));
    }
  }
}
