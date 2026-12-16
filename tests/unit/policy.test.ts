import { describe, expect, it } from 'vitest';
import type { RawItem } from '../../scripts/lib/adapters/types.ts';
import { classify } from '../../scripts/lib/classify.ts';
import { merge } from '../../scripts/lib/deduplicate.ts';
import { pruneNews, pruneSeen, toNewsItem } from '../../scripts/lib/policy.ts';
import { applyEditorial, sortItems } from '../../src/lib/editorial.ts';
import { NewsItemSchema, site, sources, type Editorial, type NewsItem, type Source } from '../../src/lib/schema.ts';

const NOW = new Date('2026-12-16T12:00:00Z');
const RULES: Editorial = { excludeKeywords: ['webinar'], denyIds: [], denyUrls: [], overrides: {} };
const src = (id: string) => sources.find((s) => s.id === id) as Source;
const raw = (over: Partial<RawItem> = {}): RawItem => ({
  externalId: 'g1', title: 'Vendor fixes exploited zero-day', link: 'https://www.cisa.gov/news/x?utm_source=rss',
  publishedAt: '2026-12-15T10:00:00.000Z', blocks: ['Short.', 'The vendor fixed a flaw that attackers exploited in the wild. Users should update now.'], ...over,
});
const item = (over: Partial<RawItem> = {}, id = 'cisa-advisories') => toNewsItem(raw(over), src(id), RULES, NOW) as NewsItem;

describe('toNewsItem', () => {
  it('builds a valid item using only what the reuse mode allows', () => {
    const i = item();
    expect(NewsItemSchema.safeParse(i).success).toBe(true);
    expect(i).toMatchObject({ canonicalUrl: 'https://www.cisa.gov/news/x', verification: 'official-statement', category: 'vulnerability' });
    expect(i.summary).toBe('The vendor fixed a flaw that attackers exploited in the wild. Users should update now.');
  });

  it('never uses feed prose for factual-template sources', () => {
    const aws = toNewsItem(raw({ link: 'https://status.aws.amazon.com/' }), src('aws-status'), RULES, NOW) as NewsItem;
    expect(aws.summary).toBeUndefined();
    expect(aws.category).toBe('outage');
  });

  it('rejects off-site links, excluded topics, personal data, disabled sources and empty titles', () => {
    expect(toNewsItem(raw({ link: 'https://evil.example.net/' }), src('cisa-advisories'), RULES, NOW)).toBe('unsafe-link');
    expect(toNewsItem(raw({ link: 'javascript:alert(1)' }), src('cisa-advisories'), RULES, NOW)).toBe('unsafe-link');
    expect(toNewsItem(raw({ title: 'Join our Webinar' }), src('cisa-advisories'), RULES, NOW)).toBe('excluded');
    expect(toNewsItem(raw({ title: 'Leak of jane.doe@example.com' }), src('cisa-advisories'), RULES, NOW)).toBe('personal-data');
    expect(toNewsItem(raw({ title: '' }), src('cisa-advisories'), RULES, NOW)).toBe('no-title');
    expect(toNewsItem(raw(), src('the-hacker-news'), RULES, NOW)).toBe('disabled');
  });

  it('keeps an unknown date as null instead of inventing one', () => {
    expect(item({ publishedAt: null }).publishedAt).toBeNull();
  });
});

describe('classify', () => {
  const cisa = src('cisa-advisories');
  it('uses config order as precedence and whole words only', () => {
    expect(classify('LockBit ransomware hits hospital after data breach', cisa)).toBe('ransomware');
    expect(classify('Data breach exposes records', cisa)).toBe('data-breach');
    expect(classify('Patch now: CVE-2026-1234', cisa)).toBe('vulnerability');
    expect(classify('Rapture of the deep', cisa)).toBe('advisory'); // "apt" inside a word does not match
  });
  it('falls back to the source default and respects locked categories', () => {
    expect(classify('Quarterly update', cisa)).toBe('advisory');
    expect(classify('ransomware everywhere', src('github-status'))).toBe('outage');
  });
});

describe('merge', () => {
  it('is idempotent and keeps firstSeenAt when an incident is updated', () => {
    const a = item();
    const first = merge([], [a], {});
    expect(first.stats).toEqual({ new: 1, updated: 0, duplicate: 0 });
    const again = merge(first.items, [a], first.seen);
    expect(again.stats).toEqual({ new: 0, updated: 0, duplicate: 1 });
    expect(again.items).toEqual(first.items);

    const later = { ...a, title: 'Updated title', firstSeenAt: '2026-12-17T00:00:00.000Z' };
    const upd = merge(first.items, [later], first.seen);
    expect(upd.stats.updated).toBe(1);
    expect(upd.items[0]).toMatchObject({ title: 'Updated title', firstSeenAt: a.firstSeenAt });
  });

  it('does not re-import items that were seen and later pruned', () => {
    const a = item();
    expect(merge([], [a], { [a.id]: a.firstSeenAt }).items).toHaveLength(0);
  });

  it('shows the same page from two sources once, crediting both; never merges similar headlines', () => {
    const a = item();
    const b = toNewsItem(raw({ externalId: undefined, link: 'https://www.cisa.gov/news/x' }), { ...src('ncsc-uk'), allowedHosts: ['www.cisa.gov'] }, RULES, NOW) as NewsItem;
    const r = merge([a], [b], {});
    expect(r.items).toHaveLength(1);
    expect(r.items[0]?.relatedSources).toEqual([{ sourceName: 'UK NCSC', originalUrl: 'https://www.cisa.gov/news/x' }]);
    const c = item({ externalId: 'g2', link: 'https://www.cisa.gov/news/y' });
    expect(merge([a], [c], {}).items).toHaveLength(2);
  });
});

describe('editorial', () => {
  it('removes denied stories and applies overrides', () => {
    const a = item();
    const b = item({ externalId: 'g2', link: 'https://www.cisa.gov/news/y' });
    const out = applyEditorial([a, b], { ...RULES, denyIds: [a.id], overrides: { [b.id]: { title: 'Corrected', summary: null } } });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ title: 'Corrected' });
    expect(out[0]?.summary).toBeUndefined();
    expect(applyEditorial([a], { ...RULES, denyUrls: [a.canonicalUrl] })).toHaveLength(0);
  });

  it('sorts by publisher date, then first seen, then id', () => {
    const a = { ...item(), publishedAt: null, firstSeenAt: '2026-12-16T11:00:00.000Z' };
    const b = { ...item({ externalId: 'z' }), publishedAt: '2026-12-16T10:00:00.000Z' };
    expect(sortItems([b, a]).map((i) => i.id)).toEqual([a.id, b.id]);
  });
});

describe('retention', () => {
  const at = (iso: string, n: number) => ({ ...item({ externalId: `x${n}` }), publishedAt: iso });

  it('drops stories older than the window, including at the boundary', () => {
    const inside = at('2026-09-17T12:00:01.000Z', 1);
    const outside = at('2026-09-17T11:59:59.000Z', 2);
    expect(pruneNews([inside, outside], site, NOW).map((i) => i.id)).toEqual([inside.id]);
  });

  it('prunes a synthetic 12,000-item set to the record cap, oldest first', () => {
    const many = Array.from({ length: 12_000 }, (_, n) => at(new Date(NOW.getTime() - n * 60_000).toISOString(), n));
    const kept = pruneNews(many, site, NOW);
    expect(kept).toHaveLength(site.retention.maxRecords);
    expect(kept.at(-1)?.publishedAt).toBe(many[site.retention.maxRecords - 1]?.publishedAt);
  });

  it('enforces the byte cap', () => {
    const many = Array.from({ length: 200 }, (_, n) => at(new Date(NOW.getTime() - n * 60_000).toISOString(), n));
    const one = Buffer.byteLength(JSON.stringify(many[0])) + 1;
    const kept = pruneNews(many, { ...site, retention: { ...site.retention, maxStateBytes: one * 50 } }, NOW);
    expect(kept.length).toBeLessThan(50);
    expect(Buffer.byteLength(JSON.stringify(kept))).toBeLessThanOrEqual(one * 50);
  });

  it('bounds seen ids by age and count', () => {
    const seen = Object.fromEntries(Array.from({ length: 30 }, (_, n) => [n.toString(16).padStart(16, '0'), new Date(NOW.getTime() - n * 10 * 86_400_000).toISOString()]));
    expect(Object.keys(pruneSeen(seen, site, NOW))).toHaveLength(13); // 0..120 days
    expect(Object.keys(pruneSeen(seen, { ...site, retention: { ...site.retention, maxSeen: 5 } }, NOW))).toHaveLength(5);
  });
});
