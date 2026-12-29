import { renderToString } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { i18nReady } from '@/i18n';
import { AppTree } from './AppTree';
import { routes } from './routes';

/**
 * Build time only (scripts/prerender.ts, DECISIONS 2026-12-29): the page at `url` as the browser's
 * first render draws it for a signed-out visitor in English, so /join can arrive drawn and the
 * browser adopt it in place (src/main.tsx) instead of drawing it once its code is in.
 */
export async function renderPage(url: string): Promise<string> {
  await i18nReady;
  const handler = createStaticHandler(routes);
  const context = await handler.query(new Request(url));
  if (context instanceof Response) throw new Error(`${url} answered ${String(context.status)}`);
  if (context.errors) throw new Error(`${url} failed: ${JSON.stringify(context.errors)}`);
  const router = createStaticRouter(handler.dataRoutes, context);
  return renderToString(
    <AppTree>
      <StaticRouterProvider router={router} context={context} hydrate={false} />
    </AppTree>,
  );
}
