import { readFileSync } from 'node:fs';
import { expect, type Page, type Route } from '@playwright/test';
import { BACKEND, blockBackend } from './session';

// Today with guided practices (DECISIONS 2026-12-26), shared by guides.spec.ts and headers.spec.ts:
// Box breathing (a breath pacer, day), Yoga Nidra (the coach's recording, night) and Easy walk (no
// guide). Every call is routed.

const ZONE = 'Europe/London';
const COACH = '00000000-0000-4000-8000-0000000000c1';
const NIDRA_FILE = `${COACH}/00000000-0000-4000-8000-0000000000a1.mp3`;

const item = (id: string, over: Record<string, unknown>) => ({
  item_id: id,
  programme_id: 'p1',
  practice_id: `pr-${id}`,
  type: 'breathwork',
  title_en: 'Box breathing',
  title_es: 'Respiración cuadrada',
  instructions_en: 'Breathe in for four, hold for four.',
  instructions_es: 'Inhala en cuatro, sostén en cuatro.',
  duration_min: 2,
  media_url: null,
  time_of_day: 'morning',
  sort_order: 1,
  cadence: 'daily',
  status: null,
  rest_day: false,
  ...over,
});

export const ITEMS = [
  item('box', {}),
  item('nidra', {
    type: 'meditation',
    title_en: 'Yoga Nidra',
    title_es: 'Yoga Nidra',
    instructions_en: 'Lie down and listen.',
    instructions_es: 'Túmbate y escucha.',
    duration_min: 20,
    time_of_day: 'evening',
    sort_order: 2,
  }),
  item('walk', {
    type: 'mobility',
    title_en: 'Easy walk',
    title_es: 'Paseo tranquilo',
    instructions_en: 'Walk at an easy pace.',
    instructions_es: 'Camina a un ritmo tranquilo.',
    duration_min: 15,
    sort_order: 3,
  }),
];

export const GUIDES = [
  {
    id: 'pr-box',
    illustration: 'box-breathing',
    daypart: 'day',
    timer: 'breath',
    breath_pattern: [4, 4, 4, 4],
    benefits_en: 'Slow, even breathing can steady the heart rate.',
    benefits_es: 'Respirar lento y parejo puede calmar el ritmo cardiaco.',
    research: [{ title: 'Slow breathing and the heart', url: 'https://example.test/study' }],
    audio_path: null,
  },
  {
    id: 'pr-nidra',
    illustration: 'lying-rest',
    daypart: 'night',
    timer: null,
    breath_pattern: null,
    benefits_en: '',
    benefits_es: '',
    research: [],
    audio_path: NIDRA_FILE,
  },
  {
    id: 'pr-walk',
    illustration: null,
    daypart: null,
    timer: null,
    breath_pattern: null,
    benefits_en: '',
    benefits_es: '',
    research: [],
    audio_path: null,
  },
];

const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** A short silent MP3, so a real browser can play the recording from the device. */
const SILENCE = readFileSync(new URL('./fixtures/silence.mp3', import.meta.url));

/** Routes Today with three practices and their guides; counts what the recording costs. */
export async function routeGuided(page: Page, { guides = true }: { guides?: boolean } = {}) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date());
  const asked = { signs: 0, downloads: 0, ticks: 0 };
  await blockBackend(page);
  await page.route(`${BACKEND}/rest/v1/profiles*`, json(200, { full_name: 'Ana López', timezone: ZONE }));
  await page.route(`${BACKEND}/rest/v1/programmes*`, json(200, [{ starts_on: today, ends_on: today }]));
  await page.route(`${BACKEND}/rest/v1/rpc/todays_items`, json(200, ITEMS));
  if (guides) await page.route(`${BACKEND}/rest/v1/practices*`, json(200, GUIDES));
  await page.route(`${BACKEND}/rest/v1/rpc/record_completion`, async (route) => {
    asked.ticks += 1;
    await json(200, {})(route);
  });
  await page.route(`${BACKEND}/rest/v1/completions*`, json(200, { id: 1 }));
  await page.route(`${BACKEND}/rest/v1/feedback*`, json(200, {}));
  await page.route(`${BACKEND}/functions/v1/practice-audio-url`, async (route) => {
    asked.signs += 1;
    expect(route.request().postDataJSON()).toEqual({ practice_id: 'pr-nidra' });
    await json(200, {
      path: `/storage/v1/object/sign/practice-audio/${NIDRA_FILE}?token=t`,
      expires_in: 600,
    })(route);
  });
  await page.route(`${BACKEND}/storage/v1/object/sign/practice-audio/**`, async (route) => {
    asked.downloads += 1;
    await route.fulfill({ status: 200, contentType: 'audio/mpeg', body: SILENCE });
  });
  return asked;
}
