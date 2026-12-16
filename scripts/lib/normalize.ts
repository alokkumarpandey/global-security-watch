// Text, date and URL normalisation. Everything from a feed is untrusted: we only ever turn it
// into plain text, and Astro / textContent escape it again on output.
import { createHash } from 'node:crypto';

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', copy: '©', reg: '®', trade: '™', bull: '•',
};

/** Single pass, so "&amp;lt;" becomes "&lt;" and is never decoded twice. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '';
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

/** NFC, no control / zero-width / bidi-override characters, single spaces. */
export function cleanText(s: string): string {
  return s
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/[​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const DROP_BLOCKS = /<(script|style|table|figure|noscript|iframe|svg|template|pre|code)\b[\s\S]*?<\/\1\s*>/gi;
const BLOCK_TAGS = /<\/?(p|div|h[1-6]|li|ul|ol|br|tr|section|article|header|footer|blockquote|hr)\b[^>]*>/gi;

/** HTML fragment -> plain-text blocks (paragraphs). Never executes or keeps markup. */
export function htmlToBlocks(html: string): string[] {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(DROP_BLOCKS, '\n')
    .replace(BLOCK_TAGS, '\n')
    .replace(/<[^>]*>/g, ' ')
    .split('\n')
    .map((b) => cleanText(decodeEntities(b)))
    .filter(Boolean);
}

export const htmlToText = (html: string): string => htmlToBlocks(html).join(' ');

const words = (s: string) => s.split(' ').filter(Boolean).length;

/**
 * Short factual excerpt: whole sentences from the first real paragraph, at most `maxWords`.
 * Returns undefined rather than cutting a sentence mid-way (we never truncate arbitrary prose).
 */
export function excerpt(blocks: string[], maxWords = 40): string | undefined {
  const first = blocks.find((b) => words(b) >= 5);
  if (!first) return undefined;
  let out = '';
  for (const sentence of first.split(/(?<=[.!?])\s+(?=["'“(]?[A-Z0-9])/)) {
    const next = out ? `${out} ${sentence}` : sentence;
    if (words(next) > maxWords) break;
    out = next;
  }
  return out && /[.!?]["')”]?$/.test(out) ? out : undefined;
}

/** Shorten a headline at a word boundary (titles only; summaries are never cut). */
export function clampTitle(s: string, max = 300): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2))}…`;
}

/**
 * Parse a feed date to ISO UTC, or null. Handles RFC 822 two-digit years ("15 Dec 26"),
 * and refuses implausible values instead of guessing.
 */
export function parseDate(input: unknown, now: Date): string | null {
  if (typeof input !== 'string' || !input.trim()) return null;
  let s = input.trim();
  s = s.replace(/^((?:[A-Za-z]{3},\s*)?\d{1,2}\s+[A-Za-z]{3}\s+)(\d{2})(\s)/, (_m, a: string, yy: string, sp: string) => `${a}${Number(yy) < 70 ? '20' : '19'}${yy}${sp}`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += 'T00:00:00Z';
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  if (t < Date.UTC(1995, 0, 1) || t > now.getTime() + 24 * 3600_000) return null;
  return new Date(t).toISOString();
}

const TRACKING = /^(utm_[a-z_]+|fbclid|gclid|dclid|msclkid|yclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok)$/i;

/** https URL on an allowed host, or null. */
export function safeHttpsUrl(raw: unknown, allowedHosts: readonly string[]): URL | null {
  if (typeof raw !== 'string') return null;
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (!allowedHosts.includes(u.hostname)) return null;
  return u;
}

/** Drop known tracking parameters and the fragment; keep every meaningful query value. */
export function canonicalUrl(u: URL): string {
  const c = new URL(u.href);
  c.hash = '';
  for (const k of [...c.searchParams.keys()]) if (TRACKING.test(k)) c.searchParams.delete(k);
  return c.href;
}

export const stableId = (sourceId: string, key: string) =>
  createHash('sha256').update(`${sourceId}\n${key}`).digest('hex').slice(0, 16);

export const extractCves = (s: string) => [...new Set(s.toUpperCase().match(/CVE-\d{4}-\d{4,7}/g) ?? [])].slice(0, 5);
