/**
 * Sign-in arrives drawn (DECISIONS 2026-12-29). After the app's build, this writes `join.html`: the
 * built shell with /join's first render already in `#root`, so a signed-out visitor sees sign-in
 * with the first paint instead of once ~170 KB of script has arrived and run (Lighthouse's mobile
 * LCP on /join: 3.6 s). The app then adopts the page in place (src/main.tsx, src/app/drawn.ts);
 * where the page isn't right for the device, the saved-theme script hides it before the first paint
 * (src/app/theme-boot.js) and the app draws the page itself, as before.
 *
 * Cloudflare Pages serves `join.html` at /join, as does `vite preview`. The service worker doesn't
 * precache it (vite.config.ts), so pages it controls keep the app shell.
 *
 * Run by the build (vite.config.ts) or by hand: `tsx scripts/prerender.ts [dist]`. The page is drawn
 * by src/app/prerender.tsx, built for Node here, in a child process that stands in for what the
 * first render reads of the browser (renderInChild), so nothing of the build's own process is touched.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DRAWN_PATH = '/join';
export const DRAWN_FILE = 'join.html';

const ROOT = '<div id="root"></div>';
const HTML = '<html lang="en">';
const HEAD_END = '</head>';

/**
 * Before the first paint, with the page itself rather than in app.css, so it holds even if the
 * styles don't load: where the saved-theme script says this device's first render draws the page
 * ("on"), no launch screen over it (sign-in has its own hero); anywhere else the page stays hidden
 * and the launch screen shows while the app draws the right one.
 */
export const DRAWN_STYLE =
  "<style>html[data-prerender='on'] #launch{display:none}" +
  "html:not([data-prerender='on']) #root[data-prerendered]{display:none}</style>";

/** What the page drawn ahead is made of (src/app/prerender.tsx). */
export interface Drawn {
  /** /join's first render, for `#root`. */
  markup: string;
  /** The line and reload button shown if the app's code never arrives (src/app/theme-boot.js). */
  notice: string;
}

/** The shell with the drawn page in `#root`, marked so the saved-theme script and the app know it. */
export function drawnPage(shell: string, { markup, notice }: Drawn): string {
  if (!shell.includes(ROOT)) throw new Error(`the shell has no empty ${ROOT}`);
  if (!shell.includes(HTML)) throw new Error(`the shell has no ${HTML}`);
  if (!shell.includes(HEAD_END)) throw new Error(`the shell has no ${HEAD_END}`);
  if (!markup.trim()) throw new Error('nothing was drawn');
  if (!notice.trim()) throw new Error('no notice for a page whose code never arrives');
  return shell
    .replace(HTML, '<html lang="en" data-prerender>')
    .replace(HEAD_END, () => `${DRAWN_STYLE}${HEAD_END}`)
    .replace(
      ROOT,
      () =>
        `<div id="root" data-prerendered>${markup}</div>` +
        `<template id="drawn-failed">${notice}</template>`,
    );
}

/** Builds src/app/prerender.tsx for Node into a temporary folder; returns the built file. */
async function buildRenderer(root: string, outDir: string): Promise<string> {
  const { build } = await import('vite');
  const { default: react } = await import('@vitejs/plugin-react');
  // Vite takes production from NODE_ENV when it is set (a test runner sets it to `test`), and the
  // page is drawn with React's production build.
  const before = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
    await buildFor(build, react, root, outDir);
  } finally {
    if (before === undefined) delete process.env['NODE_ENV'];
    else process.env['NODE_ENV'] = before;
  }
  return join(outDir, 'prerender.mjs');
}

async function buildFor(
  build: typeof import('vite').build,
  react: typeof import('@vitejs/plugin-react').default,
  root: string,
  outDir: string,
): Promise<void> {
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    mode: 'production',
    resolve: { alias: { '@': join(root, 'src') } },
    plugins: [react()],
    build: {
      ssr: 'src/app/prerender.tsx',
      outDir,
      emptyOutDir: true,
      target: 'node22',
      minify: false,
      rolldownOptions: { output: { entryFileNames: 'prerender.mjs' } },
    },
  });
}

/** A Storage kept in memory: empty, as on a device nobody has signed in on. */
class MemoryStorage {
  private items = new Map<string, string>();
  get length(): number {
    return this.items.size;
  }
  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
  clear(): void {
    this.items.clear();
  }
}

/**
 * What the first render reads of the device: English, and not an iPhone. Node's own `navigator`
 * says the build machine's language (LANG=es_ES.UTF-8 gives `es-ES`), which would draw the page
 * in Spanish for every visitor the saved-theme script shows it to.
 */
export const DRAWN_DEVICE = {
  language: 'en-GB',
  languages: ['en-GB'],
  userAgent: '',
  maxTouchPoints: 0,
} as const;

/**
 * In the child process: what the first render reads of the browser (the address, empty storage, an
 * English device that isn't an iPhone, no installed app), then the page as HTML on stdout.
 */
async function renderInChild(renderer: string): Promise<void> {
  const url = `http://localhost${DRAWN_PATH}`;
  const media = (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  });
  const globals: Record<string, unknown> = {
    window: globalThis,
    location: new URL(url),
    localStorage: new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
    matchMedia: media,
    navigator: { ...DRAWN_DEVICE, languages: [...DRAWN_DEVICE.languages] },
  };
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  const { renderPage, renderNotice } = (await import(pathToFileURL(renderer).href)) as {
    renderPage: (url: string) => Promise<string>;
    renderNotice: () => Promise<string>;
  };
  const drawn: Drawn = { markup: await renderPage(url), notice: await renderNotice() };
  process.stdout.write(JSON.stringify(drawn));
  // Timers the app's modules may have started don't matter to a page drawn once.
  process.exit(0);
}

/**
 * Draws /join: builds the renderer, runs it in a child process (with `env` over this process's own,
 * for tests), and returns what it drew.
 */
export async function drawJoin(root = process.cwd(), env: NodeJS.ProcessEnv = {}): Promise<Drawn> {
  // Inside the project, so the built file finds the app's dependencies (left external) as Node does.
  const cache = join(root, 'node_modules', '.cache');
  mkdirSync(cache, { recursive: true });
  const tmp = mkdtempSync(join(cache, 'grw-prerender-'));
  try {
    const renderer = await buildRenderer(root, tmp);
    const out = execFileSync(
      process.execPath,
      ['--import', 'tsx', fileURLToPath(import.meta.url), '--render', renderer],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ...env, NODE_ENV: 'production' },
        maxBuffer: 1 << 24,
      },
    );
    return JSON.parse(out) as Drawn;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Draws /join and writes `join.html` beside the built shell in `outDir`. */
export async function prerender(outDir: string, root = process.cwd()): Promise<void> {
  const drawn = await drawJoin(root);
  const shell = readFileSync(join(outDir, 'index.html'), 'utf8');
  writeFileSync(join(outDir, DRAWN_FILE), drawnPage(shell, drawn));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [flag, value] = process.argv.slice(2);
  if (flag === '--render' && value) await renderInChild(value);
  else await prerender(resolve(flag ?? 'dist'));
}
