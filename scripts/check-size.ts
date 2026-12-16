// Measures the real built site. Warns over the target, fails over the hard cap (the publish
// workflow then prunes, rebuilds and measures again; still over -> no deploy).
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { site } from '../src/lib/schema.ts';

export async function dirBytes(dir: string): Promise<{ total: number; files: number }> {
  let total = 0;
  let files = 0;
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) {
      total += (await stat(join(entry.parentPath, entry.name))).size;
      files++;
    }
  }
  return { total, files };
}

if (import.meta.main) {
  const { total, files } = await dirBytes('dist');
  const mib = (n: number) => `${(n / 1048576).toFixed(2)} MiB`;
  console.log(`site size=${mib(total)} files=${files} target=${mib(site.siteSize.warnBytes)} cap=${mib(site.siteSize.maxBytes)}`);
  if (total > site.siteSize.maxBytes) {
    console.error('site is over the hard cap; do not deploy');
    process.exit(1);
  }
  if (total > site.siteSize.warnBytes) console.warn('warning: site is over the size target');
}
