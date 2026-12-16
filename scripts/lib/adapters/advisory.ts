// CISA Known Exploited Vulnerabilities catalogue (US government data).
import type { Source } from '../../../src/lib/schema.ts';
import { clampTitle, cleanText, parseDate } from '../normalize.ts';
import { AdapterError, type RawItem } from './types.ts';

type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export function parseCisaKev(body: string, _source: Source, now: Date): RawItem[] {
  let doc: unknown;
  try {
    doc = JSON.parse(body);
  } catch {
    throw new AdapterError('parse-error');
  }
  const vulns = (doc as Obj | null)?.vulnerabilities;
  if (!Array.isArray(vulns)) throw new AdapterError('unexpected-shape');
  return vulns.flatMap((v: Obj): RawItem[] => {
    const cve = str(v.cveID).toUpperCase();
    const name = cleanText(str(v.vulnerabilityName));
    if (!/^CVE-\d{4}-\d{4,7}$/.test(cve) || !name) return [];
    const description = cleanText(str(v.shortDescription));
    return [{
      externalId: cve,
      title: clampTitle(`${cve}: ${name}`),
      link: `https://www.cisa.gov/known-exploited-vulnerabilities-catalog?search_api_fulltext=${encodeURIComponent(cve)}`,
      publishedAt: parseDate(str(v.dateAdded), now),
      blocks: description ? [description] : [],
      tags: str(v.knownRansomwareCampaignUse) === 'Known' ? [cve, 'known-ransomware-use'] : [cve],
    }];
  });
}
