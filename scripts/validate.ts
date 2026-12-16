// Validates ./data before it is built or published. --production also refuses demo data.
import { parseArgs } from 'node:util';
import { editorial, site, sources } from '../src/lib/schema.ts';
import { loadLocalState } from './state.ts';

export async function validateData(dir: string, production: boolean): Promise<string[]> {
  const problems: string[] = [];
  const state = await loadLocalState(dir, false); // schema-validates every file, fails if missing
  const m = state.manifest;
  if (!m) return ['manifest missing'];
  if (production && m.mode !== 'live') problems.push(`manifest mode is "${m.mode}"; demo data must never be published`);
  if (m.count !== state.news.length) problems.push(`manifest count ${m.count} != ${state.news.length} items`);
  if (state.news.length > site.retention.maxRecords) problems.push('record cap exceeded');
  const ids = new Set<string>();
  const byId = new Map(sources.map((s) => [s.id, s]));
  for (const item of state.news) {
    if (ids.has(item.id)) problems.push(`duplicate id ${item.id}`);
    ids.add(item.id);
    const source = byId.get(item.sourceId);
    if (!source) problems.push(`${item.id}: unknown source ${item.sourceId}`);
    else if (!source.allowedHosts.includes(new URL(item.originalUrl).hostname)) problems.push(`${item.id}: link host not allowed for ${source.id}`);
    if (editorial.denyIds.includes(item.id) || editorial.denyUrls.includes(item.canonicalUrl)) problems.push(`${item.id}: removed story is present`);
    if (item.summary && item.summary.split(' ').length > 40 && !editorial.overrides[item.id]) problems.push(`${item.id}: summary over 40 words`);
  }
  return problems;
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { production: { type: 'boolean', default: false }, 'data-dir': { type: 'string', default: 'data' } } });
  try {
    const problems = await validateData(values['data-dir'], values.production);
    for (const p of problems) console.error(`invalid: ${p}`);
    if (problems.length) process.exit(1);
    console.log('data valid');
  } catch (e) {
    console.error(`validation failed: ${(e as Error).message}`);
    process.exit(1);
  }
}
