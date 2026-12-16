// Conservative keyword classification. Category order in config/categories.json is the precedence.
import { categories, type Source } from '../../src/lib/schema.ts';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const rules = categories.categories
  .filter((c) => c.keywords.length)
  .map((c) => ({
    slug: c.slug,
    re: new RegExp(
      c.keywords
        .map((k) => {
          const kw = k.toLowerCase();
          // "cve-" is a prefix; everything else must be a whole word or phrase.
          return kw.endsWith('-') ? `(?<![a-z0-9])${escape(kw)}\\d` : `(?<![a-z0-9])${escape(kw)}(?![a-z0-9])`;
        })
        .join('|'),
    ),
  }));

export function classify(text: string, source: Source): string {
  if (source.lockCategory) return source.defaultCategory;
  const t = text.toLowerCase();
  return rules.find((r) => r.re.test(t))?.slug ?? source.defaultCategory ?? categories.fallback;
}
