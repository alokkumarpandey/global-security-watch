// Official status pages. Summaries are our own wording built only from structured fields
// (status, impact, components); provider prose is never copied and severity is never inferred.
import type { NewsItem, Source } from '../../../src/lib/schema.ts';
import { clampTitle, cleanText, parseDate } from '../normalize.ts';
import { AdapterError, type RawItem } from './types.ts';

const MAX_ITEMS = 100;
type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x): x is Obj => !!x && typeof x === 'object') : []);

function json(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new AdapterError('parse-error');
  }
}

const provider = (s: Source) => s.name.replace(/\s+(Status|Health Dashboard)$/i, '');
const listNames = (names: string[]) => {
  const unique = [...new Set(names.map(cleanText).filter(Boolean))];
  if (!unique.length) return '';
  const shown = unique.slice(0, 4).join(', ');
  return unique.length > 4 ? `${shown} and ${unique.length - 4} more` : shown;
};

const STATUSPAGE: Record<string, NewsItem['incidentStatus']> = {
  investigating: 'investigating', identified: 'identified', monitoring: 'monitoring', resolved: 'resolved', postmortem: 'resolved',
};
const IMPACT = new Set(['minor', 'major', 'critical', 'maintenance']);

function incidentUrl(source: Source, id: string) {
  return source.incidentUrlTemplate ? source.incidentUrlTemplate.replace('{id}', encodeURIComponent(id)) : source.homepage;
}

/** Atlassian Statuspage v2 `incidents.json` (GitHub, Cloudflare; OpenAI serves the same shape). */
export function parseStatuspage(body: string, source: Source, now: Date): RawItem[] {
  const incidents = (json(body) as Obj | null)?.incidents;
  if (!Array.isArray(incidents)) throw new AdapterError('unexpected-shape');
  return arr(incidents).slice(0, MAX_ITEMS).flatMap((inc): RawItem[] => {
    const id = str(inc.id);
    const title = clampTitle(cleanText(str(inc.name)));
    if (!id || !title) return [];
    const status = STATUSPAGE[str(inc.status)] ?? 'unknown';
    const impact = str(inc.impact);
    const components = listNames(arr(inc.components).map((c) => str(c.name)));
    let summary = `${provider(source)} ${status === 'unknown' ? 'posted this incident' : `reported this incident as ${status}`}`;
    if (IMPACT.has(impact)) summary += impact === 'maintenance' ? ' (maintenance)' : `, with ${impact} impact`;
    summary += components ? `. Affected: ${components}.` : '.';
    return [{
      externalId: id,
      title,
      link: incidentUrl(source, id),
      publishedAt: parseDate(str(inc.started_at) || str(inc.created_at), now),
      updatedAt: parseDate(str(inc.updated_at), now) ?? undefined,
      incidentStatus: status,
      templateSummary: summary,
    }];
  });
}

/** Google Cloud `incidents.json`. */
export function parseGcpStatus(body: string, source: Source, now: Date): RawItem[] {
  const list = json(body);
  if (!Array.isArray(list)) throw new AdapterError('unexpected-shape');
  return arr(list).slice(0, MAX_ITEMS).flatMap((inc): RawItem[] => {
    const id = str(inc.id);
    const title = clampTitle(cleanText(str(inc.external_desc)));
    if (!id || !title) return [];
    const ended = parseDate(str(inc.end), now);
    const products = listNames(arr(inc.affected_products).map((p) => str(p.title)));
    return [{
      externalId: id,
      title,
      link: incidentUrl(source, id),
      publishedAt: parseDate(str(inc.begin) || str(inc.created), now),
      updatedAt: parseDate(str(inc.modified), now) ?? undefined,
      incidentStatus: ended ? 'resolved' : 'unknown',
      templateSummary: `${provider(source)} lists this incident as ${ended ? 'resolved' : 'ongoing'}${products ? `. Affected: ${products}.` : '.'}`,
    }];
  });
}
