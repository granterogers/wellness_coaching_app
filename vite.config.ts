import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import type { Plugin } from 'vite';
import { resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { headersFile, headersHash, themeBoot } from './scripts/headers.ts';
import { DRAWN_FILE, prerender } from './scripts/prerender.ts';

/** Writes dist/.vite/chunk-modules.json (chunk file → source modules) for the bundle check. */
function chunkModules(): Plugin {
  return {
    name: 'gr-chunk-modules',
    apply: 'build',
    generateBundle(_options, bundle) {
      const root = process.cwd();
      const map: Record<string, string[]> = {};
      for (const [file, out] of Object.entries(bundle)) {
        if (out.type === 'chunk') map[file] = out.moduleIds.map((id) => id.replace(`${root}/`, ''));
      }
      this.emitFile({ type: 'asset', fileName: '.vite/chunk-modules.json', source: JSON.stringify(map) });
    },
  };
}

/** Writes dist/_headers for Cloudflare Pages, with the build's Supabase origin in the CSP. */
function pagesHeaders(): Plugin {
  let supabaseUrl = '';
  return {
    name: 'gr-pages-headers',
    apply: 'build',
    configResolved(config) {
      supabaseUrl = String(config.env.VITE_SUPABASE_URL ?? '');
    },
    // The shell carries the headers' hash, so a change to them alone changes index.html, and with it
    // the service worker's precache (installed apps serve the shell, headers and all, from there).
    transformIndexHtml() {
      if (!supabaseUrl) return [];
      return [
        {
          tag: 'meta',
          attrs: { name: 'gr-headers', content: headersHash({ supabaseUrl }) },
          injectTo: 'head',
        },
      ];
    },
    generateBundle() {
      if (!supabaseUrl) this.error('VITE_SUPABASE_URL is not set: the CSP needs it');
      this.emitFile({ type: 'asset', fileName: '_headers', source: headersFile({ supabaseUrl }) });
    },
  };
}

/** Inlines the saved-theme script into <head>, so the first paint needn't wait for a request. */
function themeBootInline(): Plugin {
  return {
    name: 'gr-theme-boot',
    transformIndexHtml() {
      return [{ tag: 'script', children: themeBoot, injectTo: 'head' }];
    },
  };
}

/**
 * Writes dist/join.html, sign-in drawn ahead (scripts/prerender.ts, DECISIONS 2026-12-29), once the
 * app is written and before the service worker's precache is listed (which leaves it out).
 */
function prerenderJoin(): Plugin {
  let outDir = '';
  let ssr = false;
  return {
    name: 'gr-prerender-join',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      ssr = Boolean(config.build.ssr);
    },
    closeBundle: {
      order: 'pre',
      async handler() {
        if (!ssr) await prerender(outDir);
      },
    },
  };
}

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    sourcemap: false,
    target: 'es2022',
    manifest: true,
    rolldownOptions: {
      output: {
        // The coach's video encoder (DECISIONS 2026-12-29) under a name of its own, so the service
        // worker can leave it out of every device's precache (below).
        chunkFileNames: (chunk) =>
          chunk.moduleIds.some((id) => id.includes('/node_modules/mediabunny/'))
            ? 'assets/mediabunny-[hash].js'
            : 'assets/[name]-[hash].js',
      },
    },
  },
  plugins: [
    react(),
    chunkModules(),
    pagesHeaders(),
    themeBootInline(),
    prerenderJoin(),
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      manifest: false,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,woff2,svg,png,webmanifest}'],
        // Pages the service worker controls keep the app shell for /join (scripts/prerender.ts);
        // about 200 KB compressed that only the coach's editor loads, when a clip is chosen online;
        // and the guide film and its poster (public/films, about 9 MB), streamed from the network.
        globIgnores: [DRAWN_FILE, '**/assets/mediabunny-*.js', 'films/**'],
      },
      devOptions: { enabled: false },
    }),
  ],
});
