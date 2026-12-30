/**
 * Cloudflare Pages `_headers` (brief §12), written into dist at build time by vite.config.ts, because
 * the Content Security Policy names the build's own Supabase origin (staging and production differ;
 * a `*.supabase.co` wildcard would let injected code send data to any Supabase project).
 *
 * - Scripts, stylesheets, fonts, workers and the manifest come from the app's own origin, plus one
 *   inline script allowed by its SHA-256: the saved theme, set before the first paint
 *   (src/app/theme-boot.js, inlined by vite.config.ts). No other inline script runs. Two libraries
 *   add inline <style> elements at run time, so those are allowed; style attributes are refused
 *   (e2e/headers.spec.ts runs the app under the real policy).
 * - Network: the app's origin and its Supabase project (REST, Auth, Storage, Functions over HTTPS;
 *   Realtime over WSS). Voice notes play from Supabase's signed URLs.
 * - Images: the app and `data:` (the coach's sign-in QR code). Media: the app (the guide film, from
 *   public/films) and Supabase. Nothing needs `blob:` (the export ZIP's blob URL is a download,
 *   which the policy doesn't govern); a recording preview would add it.
 * - Calendly is reached only by links that open a new tab (and by the server), so the policy needs no
 *   Calendly origin; nothing may frame the app, and the app frames nothing.
 * - Hashed assets are cached for a year; the service worker, the manifest, the app shell (`/`;
 *   Pages redirects `/index.html` there) and sign-in drawn ahead (`/join`, join.html: it names the
 *   build's hashed assets too; DECISIONS 2026-12-29) are revalidated on every load.
 * - The service worker serves the shell from its precache, headers and all, and updates only when
 *   index.html or sw.js changes. So index.html carries a hash of this file (`headersHash`): a change
 *   to the headers alone still reaches installed apps.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface HeaderOptions {
  /** VITE_SUPABASE_URL of the build. */
  supabaseUrl: string;
}

export function supabaseOrigins(supabaseUrl: string): { http: string; ws: string } {
  const url = new URL(supabaseUrl);
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new Error('VITE_SUPABASE_URL must be http(s)');
  if (url.protocol === 'http:' && url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
    throw new Error('VITE_SUPABASE_URL must be https outside local development');
  }
  return { http: url.origin, ws: `${url.protocol === 'https:' ? 'wss:' : 'ws:'}//${url.host}` };
}

/** The script that sets the saved theme before the first paint, inlined into index.html at build. */
export const themeBoot = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/app/theme-boot.js'),
  'utf8',
);

/** The CSP source that allows exactly that inline script, and no other. */
export function themeBootSource(): string {
  return `'sha256-${createHash('sha256').update(themeBoot).digest('base64')}'`;
}

export function contentSecurityPolicy({ supabaseUrl }: HeaderOptions): string {
  const { http, ws } = supabaseOrigins(supabaseUrl);
  const directives = [
    "default-src 'self'",
    // The app's own files, and one inline script by its hash: the saved theme, set before the first
    // paint without a request for it to wait on (a render-blocking file cost Lighthouse ~0.1 s).
    `script-src 'self' ${themeBootSource()}`,
    "style-src 'self'",
    // Two libraries add a <style> element at run time: vaul (the sheets' slide, a fixed stylesheet) and
    // the dialogs' scroll lock (react-remove-scroll-bar, whose padding is measured, so no hash can
    // name it). Inline <style> elements are allowed for that; style attributes and scripts are not.
    "style-src-elem 'self' 'unsafe-inline'",
    "style-src-attr 'none'",
    "font-src 'self'",
    // blob: a profile photo, downloaded with the reader's own session (or just made on the
    // device), shows from a Blob URL (DECISIONS 2026-12-29). Never the Supabase origin: no image
    // is ever shown straight from a link.
    "img-src 'self' data: blob:",
    // blob: a practice's recording, downloaded through a signed link and kept on the device, plays
    // from a Blob URL (DECISIONS 2026-12-26).
    `media-src 'self' blob: ${http}`,
    `connect-src 'self' ${http} ${ws}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ];
  // Local builds (e2e) talk to Supabase over http; a deployed build never does.
  if (http.startsWith('https:')) directives.push('upgrade-insecure-requests');
  return directives.join('; ');
}

export function headersFile(options: HeaderOptions): string {
  const rule = (path: string, headers: Record<string, string>) =>
    [path, ...Object.entries(headers).map(([k, v]) => `  ${k}: ${v}`)].join('\n');
  return (
    [
      rule('/*', {
        'Content-Security-Policy': contentSecurityPolicy(options),
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Permissions-Policy':
          'microphone=(self), camera=(), geolocation=(), payment=(), usb=(), display-capture=(), browsing-topics=()',
        'X-Frame-Options': 'DENY',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Strict-Transport-Security': 'max-age=31536000',
      }),
      rule('/assets/*', { 'Cache-Control': 'public, max-age=31536000, immutable' }),
      rule('/', { 'Cache-Control': 'no-cache' }),
      rule('/join', { 'Cache-Control': 'no-cache' }),
      rule('/sw.js', { 'Cache-Control': 'no-cache' }),
      rule('/manifest.webmanifest', { 'Cache-Control': 'no-cache' }),
      // The guide film and its poster (public/films): fixed names, replaced in place when the film
      // is re-rendered, so a day's cache at most (DECISIONS 2026-12-30).
      rule('/films/*', { 'Cache-Control': 'public, max-age=86400' }),
    ].join('\n') + '\n'
  );
}

/** A short hash of the headers file, for index.html: the service worker updates when it changes. */
export function headersHash(options: HeaderOptions): string {
  return createHash('sha256').update(headersFile(options)).digest('hex').slice(0, 16);
}

/** Parses a `_headers` file into path → headers (for tests). */
export function parseHeadersFile(text: string): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  let current: Map<string, string> | undefined;
  for (const line of text.split('\n')) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (!line.startsWith(' ')) {
      current = new Map();
      out.set(line.trim(), current);
      continue;
    }
    if (!current) throw new Error('a header before any path');
    const at = line.indexOf(':');
    current.set(line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim());
  }
  return out;
}
