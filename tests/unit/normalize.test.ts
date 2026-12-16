import { describe, expect, it } from 'vitest';
import {
  canonicalUrl, cleanText, decodeEntities, excerpt, extractCves, htmlToBlocks, htmlToText, parseDate, safeHttpsUrl, stableId,
} from '../../scripts/lib/normalize.ts';

const NOW = new Date('2026-12-16T12:00:00Z');

describe('text', () => {
  it('decodes entities once, never twice', () => {
    expect(decodeEntities('&amp;lt;b&amp;gt; &#39;x&#x27; &copy; &bogus;')).toBe("&lt;b&gt; 'x' © &bogus;");
    expect(decodeEntities('&#0; &#xD800; &#1114112;')).toBe('  ');
  });

  it('strips control, zero-width and bidi-override characters', () => {
    expect(cleanText('a\u0000b​c‮d\n\t e\u0085')).toBe('a bcd e');
  });

  it('drops scripts, styles and tables, keeps paragraphs as blocks', () => {
    const html = '<p>One <b>two</b>.</p><script>alert(1)</script><style>x{}</style><table><tr><td>9.8</td></tr></table><h2>Head</h2><p>Three &amp; four.</p>';
    expect(htmlToBlocks(html)).toEqual(['One two .', 'Head', 'Three & four.']);
    expect(htmlToText('<img src=x onerror=alert(1)>hi')).toBe('hi');
  });

  it('turns encoded markup into inert text', () => {
    expect(htmlToText('&lt;script&gt;alert(1)&lt;/script&gt;')).toBe('<script>alert(1)</script>');
  });
});

describe('excerpt', () => {
  it('skips short leading blocks and keeps whole sentences up to 40 words', () => {
    const blocks = ['View CSAF', 'Summary', 'Product X before 4.2 is affected by a flaw. The vendor has released a fix. Users should update.'];
    expect(excerpt(blocks)).toBe('Product X before 4.2 is affected by a flaw. The vendor has released a fix. Users should update.');
  });

  it('never cuts a sentence: a first sentence over the limit gives no excerpt', () => {
    expect(excerpt([`${'word '.repeat(45).trim()}.`])).toBeUndefined();
  });

  it('stops before the sentence that would exceed the limit', () => {
    const first = 'This first sentence has exactly ten words in it now.';
    const out = excerpt([`${first} More ${'words '.repeat(34).trim()}.`]);
    expect(out).toBe(first);
  });

  it('gives nothing for text without sentence punctuation', () => {
    expect(excerpt(['Learn how SIM swap fraud works and why passkeys help'])).toBeUndefined();
    expect(excerpt([])).toBeUndefined();
  });
});

describe('dates', () => {
  it('handles RFC 822 two-digit years', () => {
    expect(parseDate('Tue, 15 Dec 26 12:00:00 +0000', NOW)).toBe('2026-12-15T12:00:00.000Z');
  });
  it('handles ISO, date-only, US time zones and Z', () => {
    expect(parseDate('2026-12-01', NOW)).toBe('2026-12-01T00:00:00.000Z');
    expect(parseDate('Tue, 15 Sep 2026 03:27:10 PDT', NOW)).toBe('2026-09-15T10:27:10.000Z');
    expect(parseDate('Wed, 16 Dec 2026 04:03:00 Z', NOW)).toBe('2026-12-16T04:03:00.000Z');
  });
  it('returns null instead of guessing', () => {
    for (const bad of ['', 'yesterday', '1990-01-01', '2027-06-01T00:00:00Z', undefined, 42]) expect(parseDate(bad, NOW)).toBeNull();
  });
});

describe('urls', () => {
  const hosts = ['www.example.org'];
  it('accepts only https on allowed hosts without credentials or ports', () => {
    expect(safeHttpsUrl('https://www.example.org/a', hosts)?.href).toBe('https://www.example.org/a');
    for (const bad of ['http://www.example.org/a', 'javascript:alert(1)', 'https://evil.example.net/', 'https://u:p@www.example.org/', 'https://www.example.org:8443/', 'https://www.example.org.evil.net/', 'not a url', null]) {
      expect(safeHttpsUrl(bad, hosts)).toBeNull();
    }
  });
  it('removes tracking parameters and fragments, keeps meaningful query values', () => {
    const u = new URL('https://www.example.org/x?id=5&utm_source=rss&fbclid=1&page=2#top');
    expect(canonicalUrl(u)).toBe('https://www.example.org/x?id=5&page=2');
  });
  it('makes stable 16-hex ids', () => {
    expect(stableId('a', 'b')).toMatch(/^[a-f0-9]{16}$/);
    expect(stableId('a', 'b')).toBe(stableId('a', 'b'));
    expect(stableId('a', 'b')).not.toBe(stableId('a', 'c'));
  });
  it('extracts CVE ids', () => {
    expect(extractCves('fix cve-2026-1234 and CVE-2026-1234567, not CVE-26-1')).toEqual(['CVE-2026-1234', 'CVE-2026-1234567']);
  });
});
