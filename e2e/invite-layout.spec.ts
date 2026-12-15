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
  const select = page.getByRole('combobox', { name: 'Time zone' });
  const chevron = page.locator('.field-select-glyph');
  const box = await select.boundingBox();
  const glyph = await chevron.boundingBox();
  if (!box || !glyph) throw new Error('select or chevron not rendered');
  expect(glyph.x).toBeGreaterThan(box.x);
  expect(glyph.x + glyph.width).toBeLessThan(box.x + box.width);
  expect(Math.abs(glyph.y + glyph.height / 2 - (box.y + box.height / 2))).toBeLessThanOrEqual(1);

  await page.getByRole('textbox', { name: 'Name' }).fill('Ana Ruiz');
  await page.getByRole('textbox', { name: 'Email' }).fill('ana@example.com');
  const button = page.getByRole('button', { name: 'Invite' });
  const before = await button.boundingBox();
  await button.click();
  await expect(button).toHaveAttribute('aria-busy', 'true');
  const during = await button.boundingBox();
  expect(during?.width).toBe(before?.width);
  expect(during?.height).toBe(before?.height);

  release();
  await expect(page.getByText('Invite sent to Ana Ruiz.')).toBeVisible();
});
