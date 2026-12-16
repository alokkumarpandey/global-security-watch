// Reuse rules, exclusions and retention.
import { effectiveDate, sortItems } from '../../src/lib/editorial.ts';
import type { Editorial, NewsItem, Seen, Site, Source } from '../../src/lib/schema.ts';
import type { RawItem } from './adapters/types.ts';
import { classify } from './classify.ts';
import { canonicalUrl, clampTitle, excerpt, extractCves, safeHttpsUrl, stableId } from './normalize.ts';

const VERIFICATION: Record<Source['sourceType'], NewsItem['verification']> = {
  government: 'official-statement',
  vendor: 'official-statement',
  'official-status': 'official-statement',
  publisher: 'publisher-reported',
};

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/;

export type Rejection = 'no-title' | 'excluded' | 'personal-data' | 'unsafe-link' | 'disabled';

/** Only the fields the source's reuse mode allows are kept. */
function summaryFor(raw: RawItem, source: Source): string | undefined {
  switch (source.reuseMode) {
    case 'permitted-feed-excerpt': return excerpt(raw.blocks ?? []);
    case 'factual-template': return raw.templateSummary;
    default: return undefined;
  }
}

export function toNewsItem(raw: RawItem, source: Source, rules: Editorial, now: Date): NewsItem | Rejection {
  if (source.reuseMode === 'disabled') return 'disabled';
  const title = clampTitle(raw.title);
  if (!title) return 'no-title';
  const lower = title.toLowerCase();
  if (rules.excludeKeywords.some((k) => lower.includes(k.toLowerCase()))) return 'excluded';
  if (EMAIL.test(title)) return 'personal-data';
  const url = safeHttpsUrl(raw.link, source.allowedHosts);
  if (!url) return 'unsafe-link';

  const canonical = canonicalUrl(url);
  const summary = summaryFor(raw, source);
  const nowIso = now.toISOString();
  const tags = [...new Set([...(raw.tags ?? []), ...extractCves(`${title} ${summary ?? ''}`)])].slice(0, 10);
  const item: NewsItem = {
    id: stableId(source.id, raw.externalId ?? canonical),
    sourceId: source.id,
    sourceName: source.name,
    title,
    originalUrl: url.href,
    canonicalUrl: canonical,
    publishedAt: raw.publishedAt,
    collectedAt: nowIso,
    firstSeenAt: nowIso,
    category: classify(`${title} ${summary ?? ''}`, source),
    tags,
    verification: VERIFICATION[source.sourceType],
  };
  if (raw.externalId) item.externalId = raw.externalId.slice(0, 300);
  if (summary) item.summary = summary;
  if (raw.updatedAt) item.updatedAt = raw.updatedAt;
  if (raw.incidentStatus) item.incidentStatus = raw.incidentStatus;
  return item;
}

const daysAgo = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

export const isTooOld = (item: NewsItem, site: Site, now: Date) => effectiveDate(item) < daysAgo(now, site.retention.newsDays);

/**
 * Retention: drop by age, then oldest-first to the record cap, then to the byte cap.
 * Retention follows the publication date, so a long-running incident's updates cannot keep it forever.
 */
export function pruneNews(items: NewsItem[], site: Site, now: Date, maxRecords = site.retention.maxRecords): NewsItem[] {
  const kept = sortItems(items.filter((i) => !isTooOld(i, site, now))).slice(0, maxRecords);
  let bytes = 2 + kept.reduce((n, i) => n + Buffer.byteLength(JSON.stringify(i)) + 1, 0);
  while (kept.length && bytes > site.retention.maxStateBytes) {
    bytes -= Buffer.byteLength(JSON.stringify(kept.pop())) + 1;
  }
  return kept;
}

export function pruneSeen(seen: Seen, site: Site, now: Date): Seen {
  const cutoff = daysAgo(now, site.retention.seenDays);
  return Object.fromEntries(
    Object.entries(seen)
      .filter(([, at]) => at >= cutoff)
      .sort((a, b) => b[1].localeCompare(a[1]))
      .slice(0, site.retention.maxSeen),
  );
}
