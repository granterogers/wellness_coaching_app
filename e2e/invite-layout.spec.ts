import { expect, test, type Route } from '@playwright/test';
import { coachSession, json, openSignedIn, routeCoach, type Factor } from './coach';
import { BACKEND } from './session';

// Layout details of the invite form that a screenshot would otherwise have to catch: the submit
// button keeps its width while the spinner shows, and the time-zone chevron sits inside the select,
// centred on it, like the inputs around it.

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];

test('the invite button keeps its width while sending, and the chevron sits in the select', async ({
  page,
}) => {
  await routeCoach(page, { factors: FACTORS });
  await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, []));
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`${BACKEND}/functions/v1/invite-client`, async (route: Route) => {
    await held;
    await json(200, {
      result: 'invited',
      client_id: 'c-ana',
      full_name: 'Ana Ruiz',
      locale: 'en',
      email: 'sent',
    })(route);
  });

  await openSignedIn(page, coachSession('aal2', FACTORS));
  await expect(page.getByRole('combobox', { name: 'Time zone' })).toBeVisible();
  // Both rects from one layout, after the fonts have swapped in.
  const { box, glyph } = await page.evaluate(async () => {
    await document.fonts.ready;
    const rect = (selector: string) => {
      const el = document.querySelector(selector);
      if (!el) throw new Error(`${selector} not rendered`);
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    return { box: rect('.field-select > select'), glyph: rect('.field-select-glyph') };
  });
  expect(glyph.x).toBeGreaterThan(box.x);
  expect(glyph.x + glyph.width).toBeLessThan(box.x + box.width);
  expect(Math.abs(glyph.y + glyph.height / 2 - (box.y + box.height / 2))).toBeLessThanOrEqual(1);

  await page.getByRole('textbox', { name: 'Name' }).fill('Ana Ruiz');
  await page.getByRole('textbox', { name: 'Email' }).fill('ana@example.com');
  const button = page.getByRole('button', { name: 'Invite' });
  // Layout size, not the bounding box: the press animation scales the button for a moment.
  const size = () => button.evaluate((el: HTMLElement) => [el.offsetWidth, el.offsetHeight]);
  const before = await size();
  await button.click();
  await expect(button).toHaveAttribute('aria-busy', 'true');
  // The label is transparent, not hidden, so it still names the button.
  await expect(button).toHaveAccessibleName('Invite');
  expect(await size()).toEqual(before);

  release();
  await expect(page.getByText('Invite sent to Ana Ruiz.')).toBeVisible();
});
