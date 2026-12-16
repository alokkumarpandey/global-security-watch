import type { Source } from '../../../src/lib/schema.ts';
import { parseCisaKev } from './advisory.ts';
import { parseFeed } from './feed.ts';
import { parseGcpStatus, parseStatuspage } from './status.ts';
import type { RawItem } from './types.ts';

export type Adapter = (body: string, source: Source, now: Date) => RawItem[];

export const adapters: Record<Source['adapter'], Adapter> = {
  rss: parseFeed,
  atom: parseFeed,
  statuspage: parseStatuspage,
  'gcp-status': parseGcpStatus,
  'cisa-kev': parseCisaKev,
};

export const acceptHeader: Record<Source['adapter'], string> = {
  rss: 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8',
  atom: 'application/atom+xml, application/xml;q=0.9, text/xml;q=0.8',
  statuspage: 'application/json',
  'gcp-status': 'application/json',
  'cisa-kev': 'application/json',
};
