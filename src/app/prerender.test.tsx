import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { renderPage } from './prerender';
import { routes } from './routes';
import { AppTree } from './AppTree';
import { routerReady } from './drawn';

// Sign-in drawn ahead (DECISIONS 2026-12-29) is adopted in place by the browser (src/main.tsx). That
// works only while the build's drawing and the browser's first render agree, element for element and
// id for id; if they ever part, React throws the drawing away (and the sign-in hero's entrance
// starts again), so this holds them together.

describe('sign-in drawn ahead', () => {
  let root: Root | undefined;
  beforeEach(() => {
    window.matchMedia = vi.fn(() => ({ matches: false }) as MediaQueryList);
    history.replaceState(null, '', '/join');
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    document.body.innerHTML = '';
  });

  it('is drawn as the email step, in English, with nothing of the app’s own state in it', async () => {
    const markup = await renderPage('http://localhost/join');
    const page = document.createElement('div');
    page.innerHTML = markup;
    expect(page.querySelector('main.screen.join h1')).toHaveTextContent('Welcome');
    expect(page.querySelector('input[type="email"]')).toHaveValue('');
    expect(page.querySelector('button[type="submit"]')).toHaveTextContent('Send me a code');
    expect(page.querySelector('.hero')).not.toBeNull();
    // No hydration data or script of any kind: the CSP allows none inline but the theme's.
    expect(markup).not.toContain('<script');
  });

  it('is adopted by the browser’s first render as it stands: nothing redrawn, nothing reported', async () => {
    const markup = await renderPage('http://localhost/join');
    const container = document.createElement('div');
    container.id = 'root';
    container.innerHTML = markup;
    document.body.append(container);
    const heading = container.querySelector('h1');
    const field = container.querySelector('input');
    const router = createBrowserRouter(routes);
    await routerReady(router);
    const problems: unknown[] = [];
    // React reports a part that differs as an error, or (attributes, ids) only as a warning on the
    // console, which it then leaves wrong: both count.
    const errors = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      problems.push(args.map(String).join(' '));
    });
    await act(async () => {
      root = hydrateRoot(
        container,
        <AppTree>
          <RouterProvider router={router} />
        </AppTree>,
        {
          onRecoverableError: (error) => problems.push(error),
          onUncaughtError: (error) => problems.push(error),
        },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    errors.mockRestore();
    expect(problems).toEqual([]);
    expect(container.querySelector('h1')).toBe(heading);
    expect(container.querySelector('input')).toBe(field);
    expect(field?.getAttribute('aria-describedby')).toBe(container.querySelector('.field-hint')?.id);
    router.dispose();
  });
});
