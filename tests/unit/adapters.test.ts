import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCisaKev } from '../../scripts/lib/adapters/advisory.ts';
import { parseFeed } from '../../scripts/lib/adapters/feed.ts';
import { parseGcpStatus, parseStatuspage } from '../../scripts/lib/adapters/status.ts';
import { sources, type Source } from '../../src/lib/schema.ts';

const NOW = new Date('2026-12-16T12:00:00Z');
const src = (id: string) => sources.find((s) => s.id === id) as Source;
const fixture = (f: string) => readFileSync(`tests/fixtures/sources/${f}`, 'utf8');
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return 'no-error';
};

describe('RSS / Atom', () => {
  it('parses the CISA-style fixture with encoded HTML and two-digit years', () => {
    const items = parseFeed(fixture('cisa-advisories.xml'), src('cisa-advisories'), NOW);
    expect(items.length).toBe(22);
    expect(items[0]?.publishedAt).toBe('2026-12-16T06:00:00.000Z');
    expect(items[0]?.blocks?.join(' ')).not.toMatch(/<|alert\(1\)|9\.8/);
  });

  it('parses Atom with alternate links and summary', () => {
    const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>t</title>
      <entry><id>urn:1</id><title type="html">A &lt;b&gt;bold&lt;/b&gt; title</title>
      <link rel="self" href="https://x.example/self"/><link rel="alternate" href="https://www.example.org/post"/>
      <updated>2026-12-10T10:00:00Z</updated><summary>First sentence here for you. Second one.</summary></entry></feed>`;
    const [e] = parseFeed(atom, src('cisa-advisories'), NOW);
    expect(e).toMatchObject({ externalId: 'urn:1', title: 'A bold title', link: 'https://www.example.org/post', publishedAt: '2026-12-10T10:00:00.000Z' });
  });

  it('accepts an empty but valid feed (Azure with no incident)', () => {
    expect(parseFeed(fixture('azure-status.xml'), src('azure-status'), NOW)).toEqual([]);
  });

  it('refuses DTDs and entity declarations (XXE / billion laughs)', () => {
    const xxe = '<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><rss><channel><item><title>&x;</title></item></channel></rss>';
    expect(codeOf(() => parseFeed(xxe, src('cisa-advisories'), NOW))).toBe('dtd-refused');
  });

  it('is lenient with malformed XML but yields nothing unusable, and rejects non-feeds', () => {
    // A broken item has no link, so policy rejects it; a truncated feed still yields its complete items.
    expect(parseFeed('<rss><channel><item><title>x</item></rss>', src('cisa-advisories'), NOW)).toEqual([{ title: 'x', link: '', publishedAt: null, blocks: [] }]);
    expect(parseFeed('<rss><channel><item><title>ok</title><link>https://www.cisa.gov/a</link></item>', src('cisa-advisories'), NOW)[0]?.link).toBe('https://www.cisa.gov/a');
    for (const junk of ['<html><body>hi</body></html>', '<<<>>>', '', '{"json":true}']) expect(codeOf(() => parseFeed(junk, src('cisa-advisories'), NOW))).toBe('not-a-feed');
  });

  it('caps the number of items', () => {
    const many = `<rss><channel>${'<item><title>t</title><link>https://www.cisa.gov/a</link></item>'.repeat(500)}</channel></rss>`;
    expect(parseFeed(many, src('cisa-advisories'), NOW)).toHaveLength(200);
  });
});

describe('status pages', () => {
  it('builds factual summaries from structured fields only', () => {
    const items = parseStatuspage(fixture('github-status.json'), src('github-status'), NOW);
    expect(items[0]).toMatchObject({
      externalId: 'githubsample0',
      link: 'https://www.githubstatus.com/incidents/githubsample0',
      incidentStatus: 'resolved',
      templateSummary: 'GitHub reported this incident as resolved, with minor impact. Affected: Webhooks.',
    });
    expect(JSON.stringify(items)).not.toContain('must never be copied');
    expect(items[5]?.incidentStatus).toBe('resolved'); // postmortem
    expect(items[5]?.templateSummary).toContain('(maintenance)');
  });

  it('handles OpenAI (no components) and Google Cloud', () => {
    const o = parseStatuspage(fixture('openai-status.json'), src('openai-status'), NOW);
    expect(o[0]?.templateSummary).toBe('OpenAI reported this incident as resolved, with minor impact.');
    const g = parseGcpStatus(fixture('gcp-status.json'), src('gcp-status'), NOW);
    expect(g[0]).toMatchObject({ incidentStatus: 'unknown', templateSummary: 'Google Cloud lists this incident as ongoing. Affected: Compute Engine, Cloud Storage.' });
    expect(g[1]?.incidentStatus).toBe('resolved');
  });

  it('rejects unexpected JSON', () => {
    expect(codeOf(() => parseStatuspage('{"page":{}}', src('github-status'), NOW))).toBe('unexpected-shape');
    expect(codeOf(() => parseStatuspage('nope', src('github-status'), NOW))).toBe('parse-error');
    expect(codeOf(() => parseGcpStatus('{}', src('gcp-status'), NOW))).toBe('unexpected-shape');
  });
});

describe('CISA KEV', () => {
  it('maps catalogue entries and validates CVE ids', () => {
    const kev = JSON.parse(fixture('cisa-kev.json'));
    kev.vulnerabilities.push({ cveID: 'not-a-cve', vulnerabilityName: 'x', dateAdded: '2026-12-01' });
    const items = parseCisaKev(JSON.stringify(kev), src('cisa-kev'), NOW);
    expect(items).toHaveLength(12);
    expect(items[0]).toMatchObject({ externalId: 'CVE-2099-1001', publishedAt: '2026-12-16T00:00:00.000Z', tags: ['CVE-2099-1001', 'known-ransomware-use'] });
    expect(items[0]?.link).toBe('https://www.cisa.gov/known-exploited-vulnerabilities-catalog?search_api_fulltext=CVE-2099-1001');
  });
});
