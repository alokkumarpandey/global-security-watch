// Runtime schemas shared by the collector (scripts/) and the website build (src/).
import { z } from 'zod';
import siteJson from '../../config/site.json' with { type: 'json' };
import categoriesJson from '../../config/categories.json' with { type: 'json' };
import sourcesJson from '../../config/sources.json' with { type: 'json' };
import editorialJson from '../../config/editorial-rules.json' with { type: 'json' };

export const SCHEMA_VERSION = 1;

const slug = z.string().regex(/^[a-z0-9-]+$/);
const host = z.string().regex(/^[a-z0-9.-]+$/);

export const CategoriesSchema = z.object({
  fallback: slug,
  categories: z.array(z.object({ slug, label: z.string().min(1), keywords: z.array(z.string().min(2)) })).min(1),
});

export const ADAPTERS = ['rss', 'atom', 'statuspage', 'gcp-status', 'cisa-kev'] as const;
export const SOURCE_TYPES = ['government', 'vendor', 'official-status', 'publisher'] as const;
export const REUSE_MODES = ['disabled', 'permitted-metadata', 'permitted-feed-excerpt', 'factual-template'] as const;

export const SourceSchema = z.object({
  id: slug,
  name: z.string().min(1),
  homepage: z.url({ protocol: /^https$/ }),
  endpoint: z.url({ protocol: /^https$/ }).nullable(),
  adapter: z.enum(ADAPTERS),
  allowedHosts: z.array(host).min(1),
  incidentUrlTemplate: z.string().startsWith('https://').includes('{id}').optional(),
  enabled: z.boolean(),
  sourceType: z.enum(SOURCE_TYPES),
  reuseMode: z.enum(REUSE_MODES),
  termsUrl: z.url().nullable(),
  reviewedAt: z.string().nullable(),
  maxBytes: z.number().int().positive().optional(),
  minFetchIntervalMinutes: z.number().int().min(5),
  defaultCategory: slug,
  lockCategory: z.boolean(),
  approval: z.object({ approvedBy: z.string().min(1).nullable(), approvedAt: z.string().nullable(), notes: z.string() }),
});
export type Source = z.infer<typeof SourceSchema>;

export const SiteSchema = z.object({
  name: z.string().min(1),
  tagline: z.string(),
  description: z.string(),
  language: z.string(),
  correctionsUrl: z.string(),
  repositoryUrl: z.string(),
  colors: z.object({ brand: z.string(), accent: z.string(), accentDark: z.string() }),
  pageSize: z.number().int().min(5).max(100),
  staleAfterMinutes: z.number().int().positive(),
  refreshDescription: z.string().min(1),
  userAgent: z.string().min(5),
  collection: z.object({
    concurrency: z.number().int().min(1).max(5),
    timeoutMs: z.number().int().positive(),
    maxRetries: z.number().int().min(0).max(2),
    maxRetryAfterSeconds: z.number().int().min(0),
    defaultMaxBytes: z.number().int().positive(),
    cadenceSlackMinutes: z.number().int().min(0),
  }),
  retention: z.object({
    newsDays: z.number().int().positive(),
    maxRecords: z.number().int().positive(),
    maxStateBytes: z.number().int().positive(),
    seenDays: z.number().int().positive(),
    maxSeen: z.number().int().positive(),
  }),
  siteSize: z.object({ warnBytes: z.number().int().positive(), maxBytes: z.number().int().positive() }),
});
export type Site = z.infer<typeof SiteSchema>;

export const EditorialSchema = z.object({
  excludeKeywords: z.array(z.string().min(2)),
  denyIds: z.array(z.string()),
  denyUrls: z.array(z.string()),
  overrides: z.record(z.string(), z.object({
    title: z.string().min(1).max(300).optional(),
    summary: z.string().max(400).nullable().optional(),
    category: slug.optional(),
    note: z.string().optional(),
  })),
});
export type Editorial = z.infer<typeof EditorialSchema>;

export const VERIFICATION = ['official-statement', 'publisher-reported', 'unconfirmed'] as const;
export const INCIDENT_STATUS = ['investigating', 'identified', 'monitoring', 'resolved', 'unknown'] as const;

const isoDate = z.iso.datetime({ offset: false });
const httpsUrl = z.url({ protocol: /^https$/ }).max(2048);

export function newsItemSchema(categorySlugs: readonly string[]) {
  return z.strictObject({
    id: z.string().regex(/^[a-f0-9]{16}$/),
    sourceId: slug,
    sourceName: z.string().min(1).max(120),
    externalId: z.string().max(300).optional(),
    title: z.string().min(1).max(300),
    summary: z.string().max(400).optional(),
    originalUrl: httpsUrl,
    canonicalUrl: httpsUrl,
    publishedAt: isoDate.nullable(),
    updatedAt: isoDate.optional(),
    collectedAt: isoDate,
    firstSeenAt: isoDate,
    category: z.string().refine((c) => categorySlugs.includes(c), 'unknown category'),
    tags: z.array(z.string().max(60)).max(10),
    verification: z.enum(VERIFICATION),
    incidentStatus: z.enum(INCIDENT_STATUS).optional(),
    incidentGroupId: z.string().max(100).optional(),
    relatedSources: z.array(z.object({ sourceName: z.string().max(120), originalUrl: httpsUrl })).max(10).optional(),
  });
}
export type NewsItem = z.infer<ReturnType<typeof newsItemSchema>>;

export const SourceHealthSchema = z.record(slug, z.object({
  lastCheckedAt: isoDate.nullable(),
  lastSuccessAt: isoDate.nullable(),
  lastStatus: z.enum(['ok', 'not-modified', 'error', 'skipped']),
  errorCode: z.string().max(60).optional(),
  itemCount: z.number().int().min(0),
  consecutiveFailures: z.number().int().min(0),
  etag: z.string().max(200).optional(),
  lastModified: z.string().max(100).optional(),
}));
export type SourceHealth = z.infer<typeof SourceHealthSchema>;

export const ManifestSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  mode: z.enum(['live', 'fixture']),
  generatedAt: isoDate,
  lastSuccessfulCollection: isoDate.nullable(),
  count: z.number().int().min(0),
  sourcesOk: z.number().int().min(0),
  sourcesFailed: z.number().int().min(0),
});
export type Manifest = z.infer<typeof ManifestSchema>;

export const SeenSchema = z.record(z.string().regex(/^[a-f0-9]{16}$/), isoDate);
export type Seen = z.infer<typeof SeenSchema>;

// Parsed once; any config error stops both the collector and the build.
export const site = SiteSchema.parse(siteJson);
export const categories = CategoriesSchema.parse(categoriesJson);
export const sources = z.object({ sources: z.array(SourceSchema) }).parse(sourcesJson).sources;
export const editorial = EditorialSchema.parse(editorialJson);
export const categorySlugs = categories.categories.map((c) => c.slug);
export const NewsItemSchema = newsItemSchema(categorySlugs);

for (const s of sources) {
  if (!categorySlugs.includes(s.defaultCategory)) throw new Error(`source ${s.id}: unknown defaultCategory ${s.defaultCategory}`);
  if (s.endpoint && !s.allowedHosts.includes(new URL(s.endpoint).hostname)) throw new Error(`source ${s.id}: endpoint host not in allowedHosts`);
}
if (new Set(sources.map((s) => s.id)).size !== sources.length) throw new Error('duplicate source id');
if (!categorySlugs.includes(categories.fallback)) throw new Error('fallback category missing');
