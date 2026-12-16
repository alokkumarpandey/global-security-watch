// Collection state = the four JSON files the site itself publishes under /data/.
// In production the previous state is read back from the live site (no data branch, no write token).
// Missing or corrupt state fails closed unless the run was started with --init.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  ManifestSchema, NewsItemSchema, SeenSchema, SourceHealthSchema, site,
  type Manifest, type NewsItem, type Seen, type SourceHealth,
} from '../src/lib/schema.ts';
import { FetchError, safeFetch } from './lib/safe-fetch.ts';

export interface State { manifest: Manifest | null; news: NewsItem[]; seen: Seen; health: SourceHealth }

export const STATE_FILES = { manifest: 'manifest.json', news: 'news.json', seen: 'seen.json', health: 'source-health.json' } as const;
const schemas = { manifest: ManifestSchema, news: z.array(NewsItemSchema), seen: SeenSchema, health: SourceHealthSchema };

export const emptyState = (): State => ({ manifest: null, news: [], seen: {}, health: {} });

export class StateError extends Error {}

function parse<K extends keyof typeof schemas>(key: K, text: string): z.infer<(typeof schemas)[K]> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new StateError(`${STATE_FILES[key]} is not valid JSON`);
  }
  const r = schemas[key].safeParse(json);
  if (!r.success) throw new StateError(`${STATE_FILES[key]} failed validation: ${r.error.issues[0]?.path.join('.')} ${r.error.issues[0]?.message}`);
  return r.data as z.infer<(typeof schemas)[K]>;
}

async function readAll(get: (file: string) => Promise<string | null>, init: boolean): Promise<State> {
  const manifestText = await get(STATE_FILES.manifest);
  if (manifestText === null) {
    if (init) return emptyState();
    throw new StateError('previous state not found; run once with --init to bootstrap (this never happens implicitly)');
  }
  const texts = await Promise.all([get(STATE_FILES.news), get(STATE_FILES.seen), get(STATE_FILES.health)]);
  if (texts.some((t) => t === null)) throw new StateError('previous state is incomplete');
  const [news, seen, health] = texts as [string, string, string];
  return {
    manifest: parse('manifest', manifestText),
    news: parse('news', news),
    seen: parse('seen', seen),
    health: parse('health', health),
  };
}

export function loadLocalState(dir: string, init: boolean): Promise<State> {
  return readAll(async (f) => {
    try {
      return await readFile(join(dir, f), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }, init);
}

export function loadRemoteState(baseUrl: string, init: boolean, fetchImpl?: typeof fetch): Promise<State> {
  const base = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  const bust = Date.now().toString(36); // skip the Pages CDN cache
  return readAll(async (f) => {
    try {
      const r = await safeFetch(new URL(`${f}?v=${bust}`, base).href, {
        allowedHosts: [base.hostname], maxBytes: site.retention.maxStateBytes * 2, timeoutMs: 30_000,
        maxRetries: 2, maxRetryAfterSeconds: 60, userAgent: site.userAgent, accept: 'application/json', fetchImpl,
      });
      if (r.status !== 200) throw new StateError(`unexpected ${r.status} for ${f}`);
      return r.body;
    } catch (e) {
      if (e instanceof FetchError && e.code === 'http-404') return null;
      throw e instanceof StateError ? e : new StateError(`could not load ${f}: ${(e as Error).message}`);
    }
  }, init);
}

/** Each file is written to a temp name and renamed, so a crash never leaves half a file. */
export async function writeState(dir: string, state: State & { manifest: Manifest }): Promise<number> {
  await mkdir(dir, { recursive: true });
  let bytes = 0;
  for (const [key, file] of Object.entries(STATE_FILES) as [keyof State, string][]) {
    const text = JSON.stringify(state[key]);
    bytes += Buffer.byteLength(text);
    await writeFile(join(dir, `${file}.tmp`), text);
    await rename(join(dir, `${file}.tmp`), join(dir, file));
  }
  return bytes;
}
