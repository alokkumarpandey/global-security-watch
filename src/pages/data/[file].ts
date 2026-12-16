// Publishes the collector state. The next collection run reads these files back from the live site,
// and the home page filters load news.json.
import type { APIContext } from 'astro';
import { health, manifest, news, seenRaw } from '../../lib/data.ts';

const files: Record<string, () => string> = {
  'news.json': () => JSON.stringify(news),
  'manifest.json': () => JSON.stringify({ ...manifest, count: news.length }),
  'source-health.json': () => JSON.stringify(health),
  'seen.json': () => seenRaw,
};

export const getStaticPaths = () => Object.keys(files).map((file) => ({ params: { file } }));

export function GET({ params }: APIContext) {
  const make = files[params.file as string];
  if (!make) return new Response('not found', { status: 404 });
  return new Response(make(), { headers: { 'content-type': 'application/json' } });
}
