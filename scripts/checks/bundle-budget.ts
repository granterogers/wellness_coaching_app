import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { report } from './lib.ts';
import thresholds from '../../quality/thresholds.json' with { type: 'json' };

export interface ManifestChunk {
  file: string;
  src?: string;
  isEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
}
export type Manifest = Record<string, ManifestChunk>;

/** Chunks loaded eagerly by the entry: the entry plus its static imports, transitively. */
export function initialChunks(manifest: Manifest): ManifestChunk[] {
  const entryKey = Object.keys(manifest).find((k) => manifest[k]?.isEntry && k.endsWith('index.html'));
  if (!entryKey) throw new Error('No index.html entry in Vite manifest');
  const seen = new Set<string>();
  const visit = (key: string) => {
    if (seen.has(key) || !manifest[key]) return;
    seen.add(key);
    for (const dep of manifest[key].imports ?? []) visit(dep);
  };
  visit(entryKey);
  return [...seen].map((k) => manifest[k] as ManifestChunk);
}

export function checkBundle(
  manifest: Manifest,
  sizeOf: (file: string) => number,
  budgetKb: number,
): { problems: string[]; totalKb: number } {
  const chunks = initialChunks(manifest);
  const problems: string[] = [];
  for (const c of chunks) {
    if (c.src?.startsWith('src/coach/')) problems.push(`coach code in initial bundle: ${c.src}`);
  }
  const totalKb = chunks.filter((c) => c.file.endsWith('.js')).reduce((s, c) => s + sizeOf(c.file), 0) / 1024;
  if (totalKb > budgetKb) problems.push(`initial JS ${totalKb.toFixed(1)} KB gz > budget ${budgetKb} KB`);
  return { problems, totalKb };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = join(process.cwd(), 'dist');
  const manifest = JSON.parse(readFileSync(join(dist, '.vite/manifest.json'), 'utf8')) as Manifest;
  const { problems, totalKb } = checkBundle(
    manifest,
    (f) => gzipSync(readFileSync(join(dist, f))).length,
    thresholds.bundle.clientInitialJsGzipKb,
  );
  console.log(
    `initial client JS: ${totalKb.toFixed(1)} KB gzipped (budget ${thresholds.bundle.clientInitialJsGzipKb} KB)`,
  );
  report('bundle budget', problems);
}
