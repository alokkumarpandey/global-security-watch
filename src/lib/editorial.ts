// Corrections and removals. Applied on every collection AND every build, so a removed story
// cannot come back from older state.
import type { Editorial, NewsItem } from './schema.ts';

export function applyEditorial(items: NewsItem[], rules: Editorial): NewsItem[] {
  const denyIds = new Set(rules.denyIds);
  const denyUrls = new Set(rules.denyUrls);
  return items.flatMap((item) => {
    if (denyIds.has(item.id) || denyUrls.has(item.canonicalUrl) || denyUrls.has(item.originalUrl)) return [];
    const o = rules.overrides[item.id];
    if (!o) return [item];
    const next: NewsItem = { ...item };
    if (o.title) next.title = o.title;
    if (o.category) next.category = o.category;
    if (o.summary === null) delete next.summary;
    else if (o.summary) next.summary = o.summary;
    return [next];
  });
}

export const effectiveDate = (i: NewsItem) => i.publishedAt ?? i.firstSeenAt;

/** Newest first; publisher date, then first-seen date, then id for a stable order. */
export function sortItems(items: NewsItem[]): NewsItem[] {
  return [...items].sort((a, b) => effectiveDate(b).localeCompare(effectiveDate(a)) || a.id.localeCompare(b.id));
}
