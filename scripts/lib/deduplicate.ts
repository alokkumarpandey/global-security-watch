// Idempotent merge of freshly collected items into the previous snapshot.
import type { NewsItem, Seen } from '../../src/lib/schema.ts';

export interface MergeStats { new: number; updated: number; duplicate: number }

const CHANGEABLE = ['title', 'summary', 'category', 'incidentStatus', 'updatedAt', 'publishedAt', 'tags'] as const;
const changed = (a: NewsItem, b: NewsItem) => CHANGEABLE.some((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));

export function merge(previous: NewsItem[], incoming: NewsItem[], seen: Seen): { items: NewsItem[]; seen: Seen; stats: MergeStats } {
  const byId = new Map(previous.map((i) => [i.id, i]));
  const byUrl = new Map(previous.map((i) => [i.canonicalUrl, i.id]));
  const nextSeen: Seen = { ...seen };
  const stats: MergeStats = { new: 0, updated: 0, duplicate: 0 };

  for (const item of incoming) {
    const existing = byId.get(item.id);
    if (existing) {
      // Same story again (or a status update): keep first-seen time, take the newest facts.
      if (changed(existing, item)) {
        const updated: NewsItem = { ...item, firstSeenAt: existing.firstSeenAt };
        if (existing.relatedSources) updated.relatedSources = existing.relatedSources;
        byId.set(item.id, updated);
        stats.updated++;
      } else stats.duplicate++;
      continue;
    }
    if (nextSeen[item.id]) {
      // Seen before and since pruned or removed: never re-import.
      stats.duplicate++;
      continue;
    }
    const sameUrlId = byUrl.get(item.canonicalUrl);
    const sameUrl = sameUrlId ? byId.get(sameUrlId) : undefined;
    if (sameUrl && sameUrl.sourceId !== item.sourceId) {
      // Another approved source links the very same page: attribute both, show it once.
      const related = sameUrl.relatedSources ?? [];
      if (!related.some((r) => r.originalUrl === item.originalUrl) && related.length < 10) {
        byId.set(sameUrl.id, { ...sameUrl, relatedSources: [...related, { sourceName: item.sourceName, originalUrl: item.originalUrl }] });
      }
      nextSeen[item.id] = item.firstSeenAt;
      stats.duplicate++;
      continue;
    }
    byId.set(item.id, item);
    byUrl.set(item.canonicalUrl, item.id);
    nextSeen[item.id] = item.firstSeenAt;
    stats.new++;
  }
  for (const i of byId.values()) nextSeen[i.id] ??= i.firstSeenAt;
  return { items: [...byId.values()], seen: nextSeen, stats };
}
