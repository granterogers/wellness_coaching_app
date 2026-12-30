import { describe, expect, it } from 'vitest';
import {
  contentSecurityPolicy,
  headersFile,
  headersHash,
  parseHeadersFile,
  supabaseOrigins,
  themeBootSource,
} from './headers';

const PROD = 'https://abcdefghijklmnop.supabase.co';

describe('the Pages headers', () => {
  it("names the build's own Supabase project, never a wildcard", () => {
    const csp = contentSecurityPolicy({ supabaseUrl: `${PROD}/` });
    expect(csp).toContain(`connect-src 'self' ${PROD} wss://abcdefghijklmnop.supabase.co;`);
    expect(csp).toContain(`media-src 'self' blob: ${PROD};`);
    expect(csp).toContain("img-src 'self' data: blob:;");
    // blob: only for media (a practice's recording kept on the device, DECISIONS 2026-12-26) and
    // images (a profile photo fetched with the reader's session, DECISIONS 2026-12-29).
    expect(csp.split('; ').filter((d) => d.includes('blob:'))).toEqual([
      "img-src 'self' data: blob:",
      `media-src 'self' blob: ${PROD}`,
    ]);
    expect(csp).not.toContain('*');
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('keeps scripts to the app, and allows inline style elements only', () => {
    const directives = contentSecurityPolicy({ supabaseUrl: PROD }).split('; ');
    // The app's files, and the saved-theme script inlined into the shell, by its hash only.
    expect(directives).toContain(`script-src 'self' ${themeBootSource()}`);
    expect(themeBootSource()).toMatch(/^'sha256-[A-Za-z0-9+/]{43}='$/);
    expect(directives).toContain("style-src-attr 'none'");
    expect(directives.filter((d) => d.includes('unsafe'))).toEqual(["style-src-elem 'self' 'unsafe-inline'"]);
    expect(directives).toContain("frame-ancestors 'none'");
    expect(directives).toContain("object-src 'none'");
  });

  it('allows plain http only for local Supabase, and nothing but http(s)', () => {
    expect(supabaseOrigins('http://127.0.0.1:54321')).toEqual({
      http: 'http://127.0.0.1:54321',
      ws: 'ws://127.0.0.1:54321',
    });
    expect(contentSecurityPolicy({ supabaseUrl: 'http://localhost:54321' })).not.toContain(
      'upgrade-insecure',
    );
    expect(() => supabaseOrigins('http://abcdefghijklmnop.supabase.co')).toThrow(/https/);
    expect(() => supabaseOrigins('ftp://example.test')).toThrow();
    expect(() => supabaseOrigins('not a url')).toThrow();
  });

  it('writes a file Pages reads: the page headers on every path, caching per path', () => {
    const rules = parseHeadersFile(headersFile({ supabaseUrl: PROD }));
    expect([...rules.keys()]).toEqual([
      '/*',
      '/assets/*',
      '/',
      '/join',
      '/sw.js',
      '/manifest.webmanifest',
      '/films/*',
    ]);
    const all = rules.get('/*');
    expect(all?.get('content-security-policy')).toBe(contentSecurityPolicy({ supabaseUrl: PROD }));
    expect(all?.get('permissions-policy')).toMatch(/^microphone=\(self\), camera=\(\)/);
    expect(all?.get('referrer-policy')).toBe('no-referrer');
    expect(all?.get('x-content-type-options')).toBe('nosniff');
    // Cache-Control on /* would be joined with each path's own value, so only the paths carry it.
    expect(all?.has('cache-control')).toBe(false);
    expect(rules.get('/assets/*')?.get('cache-control')).toBe('public, max-age=31536000, immutable');
    for (const path of ['/', '/join', '/sw.js', '/manifest.webmanifest']) {
      expect(rules.get(path)?.get('cache-control')).toBe('no-cache');
    }
  });

  it('caches the guide film for a day at most: it is replaced in place when re-rendered', () => {
    const rules = parseHeadersFile(headersFile({ supabaseUrl: PROD }));
    expect(rules.get('/films/*')?.get('cache-control')).toBe('public, max-age=86400');
    // The film plays from the app's own origin, which the policy's media-src allows.
    expect(contentSecurityPolicy({ supabaseUrl: PROD })).toMatch(/media-src 'self' /);
    // It carries no Cache-Control of its own on /*, so the film's rule is the only one that applies.
    expect(rules.get('/*')?.has('cache-control')).toBe(false);
  });

  it("changes the shell's hash whenever the headers change", () => {
    const a = headersHash({ supabaseUrl: PROD });
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(headersHash({ supabaseUrl: PROD })).toBe(a);
    expect(headersHash({ supabaseUrl: 'https://qrstuvwxyzabcdef.supabase.co' })).not.toBe(a);
  });

  it('refuses a header line before any path', () => {
    expect(() => parseHeadersFile('  X-A: b\n')).toThrow();
  });
});
