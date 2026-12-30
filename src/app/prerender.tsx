import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import i18n, { i18nReady } from '@/i18n';
import { AppTree } from './AppTree';
import { routes } from './routes';
import { Button } from '@/ui/Button';

/**
 * Build time only (scripts/prerender.ts, DECISIONS 2026-12-29): the page at `url` as the browser's
 * first render draws it for a signed-out visitor in English, so /join can arrive drawn and the
 * browser adopt it in place (src/main.tsx) instead of drawing it once its code is in.
 */
export async function renderPage(url: string): Promise<string> {
  await i18nReady;
  // The saved-theme script shows this page only to a device whose first render is in English.
  if (i18n.language !== 'en') throw new Error(`drawn in ${i18n.language}, not English`);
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

/**
 * What sign-in drawn ahead shows if the app's code never arrives (src/app/theme-boot.js puts it under
 * the form): the form can't send a code without it, so it says so and offers a reload.
 */
export async function renderNotice(): Promise<string> {
  await i18nReady;
  return renderToStaticMarkup(
    <>
      <p id="join-not-loaded" className="join-notice" role="alert">
        {i18n.t('join.notLoaded')}
      </p>
      <Button variant="secondary" data-reload="">
        {i18n.t('ui.retry')}
      </Button>
    </>,
  );
}
