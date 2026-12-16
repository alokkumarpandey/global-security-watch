// Build-time data access. Reads ./data written by the collector; corrections are applied again here.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyEditorial, sortItems } from './editorial.ts';
import { categories, editorial, ManifestSchema, NewsItemSchema, SourceHealthSchema, sources, type NewsItem } from './schema.ts';
import { z } from 'zod';

const dir = process.env.DATA_DIR || 'data';

function read<T>(file: string, schema: z.ZodType<T>): T {
  let text: string;
  try {
    text = readFileSync(join(dir, file), 'utf8');
  } catch {
    throw new Error(`${join(dir, file)} not found. Run "npm run collect -- --fixture" for demo data first.`);
  }
  return schema.parse(JSON.parse(text));
}

export const manifest = read('manifest.json', ManifestSchema);
export const health = read('source-health.json', SourceHealthSchema);
export const news: NewsItem[] = sortItems(applyEditorial(read('news.json', z.array(NewsItemSchema)), editorial));
export const seenRaw = readFileSync(join(dir, 'seen.json'), 'utf8');

export const categoryLabel = Object.fromEntries(categories.categories.map((c) => [c.slug, c.label]));
export const sourceById = new Map(sources.map((s) => [s.id, s]));

/** Categories in config order, with counts (empty ones included so URLs stay stable). */
export const categoryCounts = categories.categories.map((c) => ({ ...c, count: news.filter((n) => n.category === c.slug).length }));
