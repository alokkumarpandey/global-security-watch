// Whole collection runs against a mocked network. No test here touches the real internet.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCollection, type RunOptions } from '../../scripts/collect.ts';
import { loadRemoteState } from '../../scripts/state.ts';
import { validateData } from '../../scripts/validate.ts';
import { sources, type Editorial, type NewsItem, type Source } from '../../src/lib/schema.ts';

const fx = (f: string) => readFileSync(`tests/fixtures/sources/${f}`, 'utf8');
const T0 = new Date('2026-12-16T12:00:00Z');
const later = (min: number) => new Date(T0.getTime() + min * 60_000);
const approve = (id: string): Source => ({ ...(sources.find((s) => s.id === id) as Source), approval: { approvedBy: 'test', approvedAt: '2026-12-16', notes: '' } });
const SOURCES = [approve('github-status'), approve('cisa-advisories')];
const RULES: Editorial = { excludeKeywords: ['webinar'], denyIds: [], denyUrls: [], overrides: {} };

type Handler = (url: URL) => Response | Promise<Response>;
function net(routes: Record<string, Handler>) {
  const hits: string[] = [];
  const impl = (async (input: URL) => {
    const url = new URL(input);
    hits.push(url.hostname);
    const h = routes[url.hostname];
    if (!h) throw new Error(`unexpected host ${url.hostname}`);
    return h(url);
  }) as unknown as typeof fetch;
  return { impl, hits };
}
const ok = (body: string, headers: Record<string, string> = {}) => () => new Response(body, { status: 200, headers });
const status = (code: number) => () => new Response(null, { status: code });
const healthyRoutes = { 'www.githubstatus.com': ok(fx('github-status.json'), { etag: '"gh1"' }), 'www.cisa.gov': ok(fx('cisa-advisories.xml')) };

const tmp = () => mkdtempSync(join(tmpdir(), 'gsw-'));
const read = (dir: string, f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const run = (dir: string, over: Partial<RunOptions>) =>
  runCollection({ mode: 'live', init: false, dataDir: dir, now: T0, sources: SOURCES, editorial: RULES, sleep: async () => {}, log: () => {}, ...over });

describe('collection runs', () => {
  it('refuses to start without state unless explicitly initialised', async () => {
    const dir = tmp();
    await expect(run(dir, { fetchImpl: net(healthyRoutes).impl })).rejects.toThrow(/--init/);
    const s = await run(dir, { init: true, fetchImpl: net(healthyRoutes).impl });
    expect(s).toMatchObject({ ok: 2, failed: 0, new: 26, rejected: 2 });
    expect(read(dir, 'manifest.json')).toMatchObject({ mode: 'live', count: 26, lastSuccessfulCollection: T0.toISOString() });
    expect(await validateData(dir, true)).toEqual([]);
  });

  it('is idempotent across runs and uses conditional requests', async () => {
    const dir = tmp();
    await run(dir, { init: true, fetchImpl: net(healthyRoutes).impl });
    const before = read(dir, 'news.json');
    let sentEtag: string | null = null;
    const second = await run(dir, {
      now: later(31),
      fetchImpl: (async (u: URL, init: RequestInit) => {
        if (new URL(u).hostname === 'www.githubstatus.com') {
          sentEtag = (init.headers as Record<string, string>)['if-none-match'] ?? null;
          return new Response(null, { status: 304 });
        }
        return new Response(fx('cisa-advisories.xml'));
      }) as unknown as typeof fetch,
    });
    expect(sentEtag).toBe('"gh1"');
    expect(second).toMatchObject({ new: 0, notModified: 1, ok: 2 });
    expect(read(dir, 'news.json')).toEqual(before);
    expect(read(dir, 'manifest.json').lastSuccessfulCollection).toBe(later(31).toISOString());
  });

  it('respects each source cadence', async () => {
    const dir = tmp();
    await run(dir, { init: true, fetchImpl: net(healthyRoutes).impl });
    const n = net(healthyRoutes);
    const s = await run(dir, { now: later(10), fetchImpl: n.impl });
    expect(s.skipped).toBe(2);
    expect(n.hits).toHaveLength(0);
    expect(read(dir, 'manifest.json').lastSuccessfulCollection).toBe(T0.toISOString());
  });

  it('keeps a failing source’s stories on partial failure and records the error', async () => {
    const dir = tmp();
    await run(dir, { init: true, fetchImpl: net(healthyRoutes).impl });
    const s = await run(dir, { now: later(31), fetchImpl: net({ ...healthyRoutes, 'www.githubstatus.com': status(503) }).impl });
    expect(s).toMatchObject({ ok: 1, failed: 1 });
    const news: NewsItem[] = read(dir, 'news.json');
    expect(news.filter((i) => i.sourceId === 'github-status')).toHaveLength(6);
    expect(read(dir, 'source-health.json')['github-status']).toMatchObject({ lastStatus: 'error', errorCode: 'http-503', consecutiveFailures: 1 });
  });

  it('writes nothing when every source fails', async () => {
    const dir = tmp();
    await run(dir, { init: true, fetchImpl: net(healthyRoutes).impl });
    const before = readFileSync(join(dir, 'manifest.json'), 'utf8');
    const down = net({ 'www.githubstatus.com': status(500), 'www.cisa.gov': () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); } });
    await expect(run(dir, { now: later(31), fetchImpl: down.impl })).rejects.toThrow(/all 2 sources failed/);
    expect(readFileSync(join(dir, 'manifest.json'), 'utf8')).toBe(before);
  });

  it('fails closed on corrupt state', async () => {
    const dir = tmp();
    await run(dir, { init: true, fetchImpl: net(healthyRoutes).impl });
    writeFileSync(join(dir, 'news.json'), '[{"id":"nope"}]');
    await expect(run(dir, { now: later(31), init: true, fetchImpl: net(healthyRoutes).impl })).rejects.toThrow(/news.json failed validation/);
  });

  it('never mixes demo data into a live run, and production validation refuses demo data', async () => {
    const dir = tmp();
    await runCollection({ mode: 'fixture', init: false, dataDir: dir, log: () => {} });
    expect(read(dir, 'manifest.json').mode).toBe('fixture');
    expect(await validateData(dir, true)).toEqual(['manifest mode is "fixture"; demo data must never be published']);
    await expect(run(dir, { fetchImpl: net(healthyRoutes).impl })).rejects.toThrow(/demo data/);
  });

  it('collects nothing from unapproved sources', async () => {
    const unapproved = SOURCES.map((s) => ({ ...s, approval: { ...s.approval, approvedBy: null } }));
    await expect(run(tmp(), { init: true, sources: unapproved, fetchImpl: net(healthyRoutes).impl })).rejects.toThrow(/no approved sources/);
  });

  it('keeps removed stories out on every later run', async () => {
    const dir = tmp();
    await run(dir, { init: true, fetchImpl: net(healthyRoutes).impl });
    const victim: NewsItem = read(dir, 'news.json')[0];
    await run(dir, { now: later(31), editorial: { ...RULES, denyIds: [victim.id] }, fetchImpl: net(healthyRoutes).impl });
    await run(dir, { now: later(62), editorial: { ...RULES, denyIds: [victim.id] }, fetchImpl: net(healthyRoutes).impl });
    expect(read(dir, 'news.json').some((i: NewsItem) => i.id === victim.id)).toBe(false);
  });

  it('updates an incident in place when its status changes', async () => {
    const dir = tmp();
    await run(dir, { init: true, fetchImpl: net(healthyRoutes).impl });
    const gh = JSON.parse(fx('github-status.json'));
    gh.incidents[3].status = 'resolved';
    gh.incidents[3].updated_at = later(30).toISOString();
    const s = await run(dir, { now: later(31), fetchImpl: net({ ...healthyRoutes, 'www.githubstatus.com': ok(JSON.stringify(gh)) }).impl });
    expect(s).toMatchObject({ new: 0, updated: 1 });
    const item = (read(dir, 'news.json') as NewsItem[]).find((i) => i.externalId === 'githubsample3');
    expect(item).toMatchObject({ incidentStatus: 'resolved', firstSeenAt: T0.toISOString() });
  });
});

describe('remote state (the live site is the state store)', () => {
  it('bootstraps only with --init when the site has no data yet', async () => {
    const empty = net({ 'owner.github.io': status(404) });
    await expect(loadRemoteState('https://owner.github.io/repo/data', false, empty.impl)).rejects.toThrow(/--init/);
    expect((await loadRemoteState('https://owner.github.io/repo/data', true, empty.impl)).news).toEqual([]);
  });

  it('reads state back from the published files, bypassing the CDN cache', async () => {
    const dir = tmp();
    await run(dir, { init: true, fetchImpl: net(healthyRoutes).impl });
    const seen: string[] = [];
    const site = net({ 'owner.github.io': (u) => {
      seen.push(u.pathname + u.search);
      return new Response(readFileSync(join(dir, u.pathname.split('/').pop() as string)));
    } });
    const state = await loadRemoteState('https://owner.github.io/repo/data/', false, site.impl);
    expect(state.news).toHaveLength(26);
    expect(seen.every((p) => p.startsWith('/repo/data/') && /\?v=/.test(p))).toBe(true);
  });

  it('fails when the site is reachable but the state is broken', async () => {
    const broken = net({ 'owner.github.io': (u) => (u.pathname.endsWith('manifest.json') ? new Response('{"schemaVersion":99}') : new Response('[]')) });
    await expect(loadRemoteState('https://owner.github.io/repo/data', true, broken.impl)).rejects.toThrow(/manifest.json failed validation/);
  });
});
