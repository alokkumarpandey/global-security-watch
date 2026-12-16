// Re-applies corrections and retention to ./data. --max-records N shrinks further (used when the built
// site is over the hard size cap).
import { parseArgs } from 'node:util';
import { applyEditorial } from '../src/lib/editorial.ts';
import { editorial, site } from '../src/lib/schema.ts';
import { pruneNews, pruneSeen } from './lib/policy.ts';
import { loadLocalState, writeState } from './state.ts';

if (import.meta.main) {
  const { values } = parseArgs({ options: { 'max-records': { type: 'string' }, 'data-dir': { type: 'string', default: 'data' } } });
  const state = await loadLocalState(values['data-dir'], false);
  if (!state.manifest) throw new Error('no manifest');
  const now = new Date(state.manifest.generatedAt);
  const max = values['max-records'] ? Number(values['max-records']) : site.retention.maxRecords;
  if (!Number.isInteger(max) || max < 1) throw new Error('--max-records must be a positive integer');
  const before = state.news.length;
  const news = pruneNews(applyEditorial(state.news, editorial), site, now, max);
  const bytes = await writeState(values['data-dir'], { ...state, manifest: { ...state.manifest, count: news.length }, news, seen: pruneSeen(state.seen, site, now) });
  console.log(`prune before=${before} after=${news.length} bytes=${bytes}`);
}
