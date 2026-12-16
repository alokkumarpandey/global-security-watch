import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { categoryLabel, news } from '../lib/data.ts';
import { site } from '../lib/schema.ts';

export function GET(context: APIContext) {
  return rss({
    title: site.name,
    description: site.description,
    site: new URL(import.meta.env.BASE_URL, context.site).href,
    items: news.slice(0, 50).map((n) => ({
      title: n.title,
      link: n.originalUrl,
      description: `${n.summary ? `${n.summary} ` : ''}Source: ${n.sourceName}.`,
      pubDate: new Date(n.publishedAt ?? n.firstSeenAt),
      categories: [categoryLabel[n.category] ?? n.category],
      customData: `<guid isPermaLink="false">${n.id}</guid>`,
    })),
  });
}
