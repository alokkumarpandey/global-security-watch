import { describe, expect, it } from 'vitest';
import { safeFetch, type FetchOptions } from '../../scripts/lib/safe-fetch.ts';

type Reply = { status: number; body?: string; headers?: Record<string, string> } | Error;

function mockFetch(replies: Reply[]) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const impl = (async (url: URL, init: RequestInit) => {
    calls.push({ url: url.href, headers: init.headers as Record<string, string> });
    const r = replies.shift();
    if (!r) throw new Error('no more replies');
    if (r instanceof Error) throw r;
    return new Response(r.status === 304 ? null : (r.body ?? ''), { status: r.status, headers: r.headers });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const opts = (impl: typeof fetch, over: Partial<FetchOptions> = {}): FetchOptions => ({
  allowedHosts: ['feeds.example.org', 'cdn.example.org'], maxBytes: 1000, timeoutMs: 1000, maxRetries: 2,
  maxRetryAfterSeconds: 60, userAgent: 'test', fetchImpl: impl, sleep: async () => {}, random: () => 0, ...over,
});
const code = (p: Promise<unknown>) => p.then(() => 'no-error', (e: { code?: string }) => e.code);
const URL1 = 'https://feeds.example.org/rss';

describe('safeFetch', () => {
  it('returns the body and validators, and sends conditional headers', async () => {
    const m = mockFetch([{ status: 200, body: 'ok', headers: { etag: '"v1"', 'last-modified': 'Tue, 15 Dec 2026 10:00:00 GMT' } }]);
    const r = await safeFetch(URL1, opts(m.impl, { etag: '"v0"' }));
    expect(r).toEqual({ status: 200, body: 'ok', etag: '"v1"', lastModified: 'Tue, 15 Dec 2026 10:00:00 GMT' });
    expect(m.calls[0]?.headers['if-none-match']).toBe('"v0"');
  });

  it('treats 304 as success without a body', async () => {
    expect(await safeFetch(URL1, opts(mockFetch([{ status: 304 }]).impl))).toEqual({ status: 304 });
  });

  it('refuses http, other hosts and IP literals before any request', async () => {
    const m = mockFetch([]);
    expect(await code(safeFetch('http://feeds.example.org/rss', opts(m.impl)))).toBe('blocked-protocol');
    expect(await code(safeFetch('https://evil.example.net/', opts(m.impl)))).toBe('blocked-host');
    expect(await code(safeFetch('https://169.254.169.254/latest', opts(m.impl, { allowedHosts: ['169.254.169.254'] })))).toBe('blocked-ip');
    expect(m.calls).toHaveLength(0);
  });

  it('follows redirects only to allowed https hosts', async () => {
    const ok = mockFetch([{ status: 301, headers: { location: 'https://cdn.example.org/rss' } }, { status: 200, body: 'x' }]);
    expect(await safeFetch(URL1, opts(ok.impl))).toMatchObject({ status: 200, body: 'x' });
    const bad = mockFetch([{ status: 302, headers: { location: 'http://127.0.0.1/admin' } }]);
    expect(await code(safeFetch(URL1, opts(bad.impl)))).toBe('blocked-protocol');
    const loop = mockFetch(Array.from({ length: 5 }, () => ({ status: 302, headers: { location: URL1 } })));
    expect(await code(safeFetch(URL1, opts(loop.impl)))).toBe('too-many-redirects');
  });

  it('caps response size, declared or streamed', async () => {
    expect(await code(safeFetch(URL1, opts(mockFetch([{ status: 200, body: 'x'.repeat(2000) }]).impl)))).toBe('too-large');
    expect(await code(safeFetch(URL1, opts(mockFetch([{ status: 200, body: 'x', headers: { 'content-length': '999999' } }]).impl)))).toBe('too-large');
  });

  it('retries transient errors at most twice, never permanent 4xx', async () => {
    const flaky = mockFetch([{ status: 503 }, new Error('reset'), { status: 200, body: 'ok' }]);
    expect(await safeFetch(URL1, opts(flaky.impl))).toMatchObject({ body: 'ok' });
    const down = mockFetch([{ status: 500 }, { status: 500 }, { status: 500 }, { status: 200 }]);
    expect(await code(safeFetch(URL1, opts(down.impl)))).toBe('http-500');
    expect(down.calls).toHaveLength(3);
    const gone = mockFetch([{ status: 404 }]);
    expect(await code(safeFetch(URL1, opts(gone.impl)))).toBe('http-404');
    expect(gone.calls).toHaveLength(1);
  });

  it('honours Retry-After on 429 and gives up when it is too long', async () => {
    const waits: number[] = [];
    const m = mockFetch([{ status: 429, headers: { 'retry-after': '5' } }, { status: 200, body: 'ok' }]);
    await safeFetch(URL1, opts(m.impl, { sleep: async (ms) => void waits.push(ms) }));
    expect(waits).toEqual([5000]);
    const slow = mockFetch([{ status: 429, headers: { 'retry-after': '3600' } }]);
    expect(await code(safeFetch(URL1, opts(slow.impl)))).toBe('rate-limited');
  });

  it('reports timeouts', async () => {
    const t = Object.assign(new Error('t'), { name: 'TimeoutError' });
    expect(await code(safeFetch(URL1, opts(mockFetch([t, t, t]).impl)))).toBe('timeout');
  });
});
