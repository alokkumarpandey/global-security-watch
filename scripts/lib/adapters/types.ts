import type { NewsItem } from '../../../src/lib/schema.ts';

/** What an adapter hands back: untrusted values already reduced to plain text. */
export interface RawItem {
  externalId?: string;
  title: string;
  link: string;
  publishedAt: string | null;
  updatedAt?: string;
  /** Plain-text paragraphs from the source, used only in permitted-feed-excerpt mode. */
  blocks?: string[];
  /** Our own wording built from structured fields, used only in factual-template mode. */
  templateSummary?: string;
  incidentStatus?: NewsItem['incidentStatus'];
  tags?: string[];
}

export class AdapterError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}
