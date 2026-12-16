// RSS 2.0 and Atom 1.0. DTDs and entity declarations are refused before parsing.
import { XMLParser } from 'fast-xml-parser';
import type { Source } from '../../../src/lib/schema.ts';
import { cleanText, htmlToBlocks, htmlToText, parseDate } from '../normalize.ts';
import { AdapterError, type RawItem } from './types.ts';

const MAX_ITEMS = 200;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  processEntities: true,
  htmlEntities: false,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => ['item', 'entry', 'link'].includes(name),
});

type Node = Record<string, unknown>;
const obj = (v: unknown): Node => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Node) : {});
const txt = (v: unknown): string => {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) return txt(v[0]);
  const t = obj(v)['#text'];
  return typeof t === 'string' ? t : '';
};

export function parseFeed(body: string, _source: Source, now: Date): RawItem[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(body)) throw new AdapterError('dtd-refused');
  let doc: Node;
  try {
    doc = obj(parser.parse(body));
  } catch {
    throw new AdapterError('parse-error');
  }

  const rssItems = obj(obj(doc.rss).channel).item;
  const atomEntries = obj(doc.feed).entry;
  if (Array.isArray(rssItems)) return rssItems.slice(0, MAX_ITEMS).map((i) => rssItem(obj(i), now));
  if (Array.isArray(atomEntries)) return atomEntries.slice(0, MAX_ITEMS).map((e) => atomEntry(obj(e), now));
  if (doc.rss || doc.feed) return []; // valid feed with no items (Azure when there is no incident)
  throw new AdapterError('not-a-feed');
}

function rssItem(i: Node, now: Date): RawItem {
  const description = txt(i.description);
  return {
    externalId: cleanText(txt(i.guid)) || undefined,
    title: htmlToText(txt(i.title)),
    link: txt(i.link),
    publishedAt: parseDate(txt(i.pubDate) || txt(i['dc:date']), now),
    blocks: description ? htmlToBlocks(description) : [],
  };
}

function atomEntry(e: Node, now: Date): RawItem {
  const links = Array.isArray(e.link) ? e.link.map(obj) : [];
  const link = links.find((l) => !l['@rel'] || l['@rel'] === 'alternate') ?? links[0];
  const summary = txt(e.summary) || txt(e.content);
  return {
    externalId: cleanText(txt(e.id)) || undefined,
    title: htmlToText(txt(e.title)),
    link: typeof link?.['@href'] === 'string' ? link['@href'] : '',
    publishedAt: parseDate(txt(e.published) || txt(e.updated), now),
    updatedAt: parseDate(txt(e.updated), now) ?? undefined,
    blocks: summary ? htmlToBlocks(summary) : [],
  };
}
