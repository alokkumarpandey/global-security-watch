// Collector. Usage:
//   npm run collect -- --fixture                       demo data from tests/fixtures, no network
//   npm run collect -- --live --state-url <url> [--init]   production (used by the publish workflow)
//   npm run collect -- --live [--init]                 live sources, state kept in ./data
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { applyEditorial } from '../src/lib/editorial.ts';
import {
  NewsItemSchema, SCHEMA_VERSION, editorial as editorialRules, site as siteConfig, sources as allSources,
  type Editorial, type NewsItem, type Site, type Source, type SourceHealth,
} from '../src/lib/schema.ts';
import { acceptHeader, adapters } from './lib/adapters/index.ts';
import { merge } from './lib/deduplicate.ts';
import { isTooOld, pruneNews, pruneSeen, toNewsItem } from './lib/policy.ts';
import { safeFetch, type FetchResult } from './lib/safe-fetch.ts';
import { emptyState, loadLocalState, loadRemoteState, writeState, type State } from './state.ts';

export const FIXTURE_NOW = new Date('2026-12-16T12:00:00Z');

export interface RunOptions {
  mode: 'live' | 'fixture';
  init: boolean;
  dataDir: string;
  stateUrl?: string;
  fixtureDir?: string;
  now?: Date;
  site?: Site;
  sources?: Source[];
  editorial?: Editorial;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

export interface RunSummary {
  ok: number; failed: number; skipped: number; notModified: number;
  new: number; updated: number; duplicate: number; rejected: number; tooOld: number; pruned: number;
  count: number; bytes: number;
}

export class CollectionError extends Error {}

type Outcome =
  | { kind: 'skipped' }
  | { kind: 'not-modified' }
  | { kind: 'ok'; items: NewsItem[]; rejected: number; etag?: string; lastModified?: string }
  | { kind: 'error'; code: string };

export function selectSources(list: Source[], mode: RunOptions['mode']): Source[] {
  return list.filter((s) => s.enabled && s.endpoint && s.reuseMode !== 'disabled' && (mode === 'fixture' || s.approval.approvedBy));
}

async function pool<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T);
    }
  }));
  return out;
}

export async function runCollection(o: RunOptions): Promise<RunSummary> {
  const site = o.site ?? siteConfig;
  const rules = o.editorial ?? editorialRules;
  const now = o.now ?? (o.mode === 'fixture' ? FIXTURE_NOW : new Date());
  const log = o.log ?? ((l: string) => console.log(l));
  const nowIso = now.toISOString();

  // 1. Previous state (fixture runs always start clean so demo data never mixes with real data).
  const state: State = o.mode === 'fixture'
    ? emptyState()
    : o.stateUrl ? await loadRemoteState(o.stateUrl, o.init, o.fetchImpl) : await loadLocalState(o.dataDir, o.init);
  if (o.mode === 'live' && state.manifest?.mode === 'fixture') throw new CollectionError('previous state is demo data; refusing to merge into a live run');

  const selected = selectSources(o.sources ?? allSources, o.mode);
  if (!selected.length) {
    throw new CollectionError(o.mode === 'live'
      ? 'no approved sources: set approval.approvedBy in config/sources.json for each source you approve'
      : 'no enabled sources');
  }

  // 2-4. Fetch, parse and normalise each source in isolation.
  const outcomes = await pool(selected, site.collection.concurrency, async (source): Promise<Outcome> => {
    const prev = state.health[source.id];
    const minGap = (source.minFetchIntervalMinutes - site.collection.cadenceSlackMinutes) * 60_000;
    if (o.mode === 'live' && prev?.lastCheckedAt && prev.lastStatus !== 'error' && now.getTime() - Date.parse(prev.lastCheckedAt) < minGap) {
      return { kind: 'skipped' };
    }
    try {
      let res: FetchResult;
      if (o.mode === 'fixture') {
        const ext = source.adapter === 'rss' || source.adapter === 'atom' ? 'xml' : 'json';
        res = { status: 200, body: await readFile(join(o.fixtureDir ?? 'tests/fixtures/sources', `${source.id}.${ext}`), 'utf8') };
      } else {
        res = await safeFetch(source.endpoint as string, {
          allowedHosts: source.allowedHosts,
          maxBytes: source.maxBytes ?? site.collection.defaultMaxBytes,
          timeoutMs: site.collection.timeoutMs,
          maxRetries: site.collection.maxRetries,
          maxRetryAfterSeconds: site.collection.maxRetryAfterSeconds,
          userAgent: site.userAgent,
          accept: acceptHeader[source.adapter],
          etag: prev?.etag,
          lastModified: prev?.lastModified,
          fetchImpl: o.fetchImpl,
          sleep: o.sleep,
        });
      }
      if (res.status === 304) return { kind: 'not-modified' };
      const raws = adapters[source.adapter](res.body, source, now);
      const items: NewsItem[] = [];
      let rejected = 0;
      for (const raw of raws) {
        const item = toNewsItem(raw, source, rules, now);
        if (typeof item === 'string' || !NewsItemSchema.safeParse(item).success) rejected++;
        else items.push(item);
      }
      return { kind: 'ok', items, rejected, etag: res.etag, lastModified: res.lastModified };
    } catch (e) {
      const code = (e as { code?: unknown }).code;
      return { kind: 'error', code: typeof code === 'string' ? code.slice(0, 60) : 'unexpected-error' };
    }
  });

  // Source health: latest stats only, no payloads.
  const health: SourceHealth = {};
  const summary: RunSummary = { ok: 0, failed: 0, skipped: 0, notModified: 0, new: 0, updated: 0, duplicate: 0, rejected: 0, tooOld: 0, pruned: 0, count: 0, bytes: 0 };
  const incoming: NewsItem[] = [];
  selected.forEach((source, i) => {
    const out = outcomes[i] as Outcome;
    const prev = state.health[source.id];
    const base = { lastCheckedAt: prev?.lastCheckedAt ?? null, lastSuccessAt: prev?.lastSuccessAt ?? null, itemCount: prev?.itemCount ?? 0, consecutiveFailures: prev?.consecutiveFailures ?? 0, etag: prev?.etag, lastModified: prev?.lastModified };
    if (out.kind === 'skipped') {
      summary.skipped++;
      health[source.id] = { ...base, lastStatus: prev?.lastStatus ?? 'skipped', ...(prev?.errorCode ? { errorCode: prev.errorCode } : {}) };
    } else if (out.kind === 'error') {
      summary.failed++;
      health[source.id] = { ...base, lastCheckedAt: nowIso, lastStatus: 'error', errorCode: out.code, consecutiveFailures: base.consecutiveFailures + 1 };
      log(`source=${source.id} status=error code=${out.code}`);
    } else if (out.kind === 'not-modified') {
      summary.notModified++;
      summary.ok++;
      health[source.id] = { ...base, lastCheckedAt: nowIso, lastSuccessAt: nowIso, lastStatus: 'not-modified', consecutiveFailures: 0 };
      log(`source=${source.id} status=not-modified`);
    } else {
      summary.ok++;
      const fresh = out.items.filter((it) => !isTooOld(it, site, now));
      summary.tooOld += out.items.length - fresh.length;
      summary.rejected += out.rejected;
      incoming.push(...fresh);
      health[source.id] = {
        ...base, lastCheckedAt: nowIso, lastSuccessAt: nowIso, lastStatus: 'ok', itemCount: fresh.length, consecutiveFailures: 0,
        etag: out.etag, lastModified: out.lastModified,
      };
      log(`source=${source.id} status=ok items=${out.items.length} kept=${fresh.length} rejected=${out.rejected}`);
    }
    for (const k of ['etag', 'lastModified', 'errorCode'] as const) if (health[source.id]?.[k] === undefined) delete health[source.id]?.[k];
  });

  // 8. Never publish an empty or falsely fresh snapshot when every source failed.
  const attempted = selected.length - summary.skipped;
  if (attempted > 0 && summary.ok === 0) throw new CollectionError(`all ${attempted} sources failed; keeping the deployed site unchanged`);

  // 5-7. Merge, apply corrections, retain, validate, write.
  const merged = merge(state.news, incoming, state.seen);
  Object.assign(summary, { new: merged.stats.new, updated: merged.stats.updated, duplicate: merged.stats.duplicate });
  const edited = applyEditorial(merged.items, rules);
  const news = pruneNews(edited, site, now);
  summary.pruned = merged.items.length - news.length;
  for (const item of news) NewsItemSchema.parse(item);

  const refreshed = attempted > 0;
  const bytes = await writeState(o.dataDir, {
    manifest: {
      schemaVersion: SCHEMA_VERSION,
      mode: o.mode,
      generatedAt: nowIso,
      lastSuccessfulCollection: refreshed ? nowIso : state.manifest?.lastSuccessfulCollection ?? null,
      count: news.length,
      sourcesOk: summary.ok,
      sourcesFailed: summary.failed,
    },
    news,
    seen: pruneSeen(merged.seen, site, now),
    health,
  });
  summary.count = news.length;
  summary.bytes = bytes;
  log(`collection mode=${o.mode} ok=${summary.ok} failed=${summary.failed} skipped=${summary.skipped} not-modified=${summary.notModified} new=${summary.new} updated=${summary.updated} duplicate=${summary.duplicate} rejected=${summary.rejected} too-old=${summary.tooOld} pruned=${summary.pruned} count=${summary.count} bytes=${summary.bytes}`);
  return summary;
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      fixture: { type: 'boolean', default: false },
      live: { type: 'boolean', default: false },
      init: { type: 'boolean', default: false },
      'state-url': { type: 'string' },
      'data-dir': { type: 'string', default: 'data' },
    },
  });
  if (values.fixture === values.live) {
    console.error('choose exactly one of --fixture or --live');
    process.exit(2);
  }
  try {
    await runCollection({ mode: values.live ? 'live' : 'fixture', init: values.init, dataDir: values['data-dir'], stateUrl: values['state-url'] });
  } catch (e) {
    console.error(`collection failed: ${(e as Error).message}`);
    process.exit(1);
  }
}
