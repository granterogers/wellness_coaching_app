/**
 * Demo data for the client's film: Ana, a fictional client two weeks into a programme, answered
 * from routes so nothing reaches a real back end. Writes change the demo's own state, so a tick
 * stays lit and a theme change sticks, as they would against the real one.
 */
import type { Page, Route } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AUTH_STORAGE_KEY, BACKEND, blockBackend, fakeSession, TEST_USER_ID } from '../../../e2e/session';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const FILES = join(ROOT, 'artifacts', 'video', 'demo');

/** A colour from the app's own tokens (src/styles/tokens.css, light theme), as `#rrggbb`. */
function token(name: string): string {
  const tokens = readFileSync(join(ROOT, 'src/styles/tokens.css'), 'utf8');
  const hex = new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(tokens)?.[1];
  if (!hex) throw new Error(`tokens.css has no --${name}.`);
  return hex;
}

/**
 * The coach's demo video of cat–cow, a stand-in: the practice's own line drawing (src/ui/
 * illustrations.ts) arching and dipping on the breath, on its oat tint. H.264 + AAC (silent) in MP4,
 * as the coach's computer makes them; drawn by librsvg in ffmpeg, so nothing is filmed.
 */
function demoVideo(): string {
  const file = join(FILES, 'cat-cow.mp4');
  if (existsSync(file)) return file;
  const frames = join(FILES, 'cat-cow-frames');
  rmSync(frames, { recursive: true, force: true });
  mkdirSync(frames, { recursive: true });
  const [ink, oat, warm] = [token('color-ink'), token('tint-3'), token('color-warm')];
  const FPS = 15;
  const SECONDS = 12;
  const r = (n: number) => n.toFixed(2);
  for (let i = 0; i < FPS * SECONDS; i++) {
    // One slow round every four seconds: cat (back rounded up, head down), then cow (back down, head up).
    const s = Math.sin((i / FPS / 4) * 2 * Math.PI);
    const back = 52 - 10 * s; // the back's highest (or lowest) control point
    const headY = 53 + 7 * s;
    const headX = 19 + s;
    // The neck, from the head's edge to the shoulders.
    const toShoulder = Math.atan2(52 - headY, 26 - headX);
    const neckX = headX + 5 * Math.cos(toShoulder);
    const neckY = headY + 5 * Math.sin(toShoulder);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="-12 33 120 67.5">
<defs><radialGradient id="g" cx="50%" cy="30%" r="70%"><stop offset="0" stop-color="${warm}" stop-opacity="0.22"/><stop offset="1" stop-color="${warm}" stop-opacity="0"/></radialGradient></defs>
<rect x="-12" y="33" width="120" height="67.5" fill="${oat}"/><rect x="-12" y="33" width="120" height="67.5" fill="url(#g)"/>
<g fill="none" stroke="${ink}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
<circle cx="${r(headX)}" cy="${r(headY)}" r="5"/>
<path d="M${r(neckX)} ${r(neckY)}L26 52"/>
<path d="M26 52C34 ${r(back)} 58 ${r(back)} 66 52"/>
<path d="M28 54l-2 22M66 52v24h16"/>
<path d="M12 76h76"/>
</g></svg>`;
    writeFileSync(join(frames, `${String(i).padStart(4, '0')}.svg`), svg);
  }
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-y', '-framerate', String(FPS), '-i', join(frames, '%04d.svg')],
    ...['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-shortest'],
    ...['-c:v', 'libx264', '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-crf', '18', '-tune', 'animation'],
    ...['-c:a', 'aac', '-b:a', '48k', '-movflags', '+faststart', '-map_metadata', '-1', file],
  ]);
  rmSync(frames, { recursive: true, force: true });
  return file;
}

/**
 * The picture Ana picks for her photo: a stand-in, no one's face (a sunrise over hills, in the app's
 * tints). A JPEG, as a phone's library offers; the app makes it a small square on the device.
 */
function demoPhoto(): string {
  const file = join(FILES, 'photo.jpg');
  if (existsSync(file)) return file;
  mkdirSync(FILES, { recursive: true });
  const svgFile = join(FILES, 'photo.svg');
  const [sky, sun, far, near, dusk] = [
    token('tint-2'),
    token('color-warm'),
    token('tint-1'),
    token('tint-6'),
    token('tint-7'),
  ];
  writeFileSync(
    svgFile,
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 90 90">
<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${dusk}"/><stop offset="0.7" stop-color="${sky}"/></linearGradient>
<radialGradient id="l" cx="50%" cy="55%" r="45%"><stop offset="0" stop-color="${sun}" stop-opacity="0.55"/><stop offset="1" stop-color="${sun}" stop-opacity="0"/></radialGradient></defs>
<rect width="90" height="90" fill="url(#s)"/><circle cx="52" cy="50" r="32" fill="url(#l)"/><circle cx="52" cy="52" r="11" fill="${sun}"/>
<path d="M0 58C18 46 34 48 50 56S78 60 90 52V90H0z" fill="${far}"/>
<path d="M0 70C20 60 40 62 56 70S80 76 90 68V90H0z" fill="${near}"/>
</svg>`,
  );
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', svgFile, '-q:v', '3', file]);
  return file;
}

/** The demo's photo and video, made once on this machine (artifacts/, never committed). */
export function demoFiles(): { photo: string; video: string } {
  return { photo: demoPhoto(), video: demoVideo() };
}

/** A Friday morning in London: Week's reflection opens on Fridays. */
export const NOW = new Date('2026-12-18T08:40:00Z');
const TODAY = '2026-12-18';
const MONDAY = '2026-12-14';

const plus = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const json =
  (body: unknown, status = 200) =>
  (route: Route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

type Practice = {
  id: string;
  type: string;
  en: string;
  es: string;
  howEn: string;
  howEs: string;
  min: number;
  when: 'morning' | 'afternoon' | 'evening';
};
const PRACTICES: Practice[] = [
  {
    id: 'breath',
    type: 'breathwork',
    en: 'Box breathing',
    es: 'Respiración cuadrada',
    howEn: 'Sit tall. Breathe in for four, hold for four, out for four, hold for four.',
    howEs: 'Siéntate erguido. Inhala en cuatro, sostén en cuatro, exhala en cuatro, sostén en cuatro.',
    min: 5,
    when: 'morning',
  },
  {
    id: 'yoga',
    type: 'yoga',
    en: 'Sun salutation',
    es: 'Saludo al sol',
    howEn: 'Five slow rounds, one breath for each movement.',
    howEs: 'Cinco rondas lentas, una respiración por movimiento.',
    min: 15,
    when: 'morning',
  },
  {
    id: 'mobility',
    type: 'mobility',
    en: 'Hip and spine mobility',
    es: 'Movilidad de cadera y columna',
    howEn: 'Cat–cow, hip circles and a gentle twist each side.',
    howEs: 'Gato–vaca, círculos de cadera y una torsión suave a cada lado.',
    min: 10,
    when: 'afternoon',
  },
  {
    id: 'scan',
    type: 'meditation',
    en: 'Body scan before sleep',
    es: 'Escaneo corporal antes de dormir',
    howEn: 'Lying down, move your attention slowly from your feet to the crown of your head.',
    howEs: 'Tumbado, lleva la atención despacio desde los pies hasta la coronilla.',
    min: 12,
    when: 'evening',
  },
];

type Supplement = {
  id: string;
  en: string;
  es: string;
  amountEn: string;
  amountEs: string;
  when: string;
  noteEn: string;
  noteEs: string;
};
const SUPPLEMENTS: Supplement[] = [
  {
    id: 'vitd',
    en: 'Vitamin D3',
    es: 'Vitamina D3',
    amountEn: '1000 IU',
    amountEs: '1000 UI',
    when: 'with_food',
    noteEn: 'With breakfast, through the winter.',
    noteEs: 'Con el desayuno, durante el invierno.',
  },
  {
    id: 'mag',
    en: 'Magnesium glycinate',
    es: 'Glicinato de magnesio',
    amountEn: '200 mg',
    amountEs: '200 mg',
    when: 'before_bed',
    noteEn: 'About an hour before bed, with water.',
    noteEs: 'Alrededor de una hora antes de dormir, con agua.',
  },
];

/** The coach's folder in the practice-video bucket (a fictional id). */
const VIDEO_PATH = '9c0a1d2e-3f40-4a51-8b62-7c83d94ea5f6/0d1e2f30-4a5b-4c6d-8e7f-901a2b3c4d5e.mp4';

/**
 * Each practice's guide (DECISIONS 2026-12-26): its drawing, day or night, its timer, and why it
 * helps with the research (box breathing's words and studies are the starter set's).
 */
const GUIDES = [
  {
    id: 'pr-breath',
    illustration: 'box-breathing',
    daypart: 'day',
    timer: 'breath',
    breath_pattern: [4, 4, 4, 4],
    benefits_en:
      'Box breathing gives a busy mind something steady to follow. Small studies suggest it may ease stress and anxiety in the moment.',
    benefits_es:
      'La respiración cuadrada le da a una mente inquieta algo estable que seguir. Algunos estudios pequeños sugieren que puede aliviar el estrés y la ansiedad en el momento.',
    research: [
      {
        title: 'Brief structured respiration practices enhance mood and reduce physiological arousal',
        url: 'https://pubmed.ncbi.nlm.nih.gov/36630953/',
      },
      {
        title:
          'Systematic Review of Randomised Controlled Trials Evaluating Box Breathing for Stress, Autonomic, and Clinical Outcomes',
        url: 'https://pubmed.ncbi.nlm.nih.gov/42768274/',
      },
    ],
    audio_path: null,
  },
  { id: 'pr-yoga', illustration: 'standing-reach', daypart: 'day', timer: 'countdown' },
  // The coach's demo video (DECISIONS 2026-12-29): Watch how on the sheet.
  { id: 'pr-mobility', illustration: 'cat-cow', daypart: null, timer: 'countdown', video_path: VIDEO_PATH },
  { id: 'pr-scan', illustration: 'lying-rest', daypart: 'night', timer: 'countdown' },
].map((g) => ({
  breath_pattern: null,
  benefits_en: '',
  benefits_es: '',
  research: [],
  audio_path: null,
  video_path: null,
  ...g,
}));

const SESSION_LENGTH = 50 * 60_000;
const session = (id: string, startsAt: string, over: Record<string, unknown> = {}) => ({
  id,
  starts_at: startsAt,
  ends_at: new Date(Date.parse(startsAt) + SESSION_LENGTH).toISOString(),
  status: 'scheduled',
  source: 'calendly',
  meeting_url: null,
  rescheduled_from: null,
  ...over,
});
const SESSIONS = [
  session('11111111-1111-4111-8111-111111111111', '2026-12-18T10:00:00Z', {
    meeting_url: 'https://meet.example.com/ana',
  }),
  session('33333333-3333-4333-8333-333333333333', '2027-01-05T15:30:00Z', { source: 'manual' }),
  session('44444444-4444-4444-8444-444444444444', '2026-12-10T10:00:00Z', { status: 'completed' }),
  session('55555555-5555-4555-8555-555555555555', '2026-12-03T10:00:00Z', { status: 'completed' }),
];

export type ClientDemo = { signedIn: boolean; onboarded: boolean };

/** The picture Ana chooses for her photo in Me. */
export function photoFile(): string {
  return demoFiles().photo;
}

const INSTALLED_KEY = 'film-installed';
const OFFER_KEY = 'film-install-offer';

/**
 * The app opened afresh from the Home Screen, for `Director.storage` (and a fresh window: see
 * `Director.newWindow`): installed, with today's fact not yet seen.
 */
export function installed(): Record<string, string | null> {
  return { [INSTALLED_KEY]: '1', [OFFER_KEY]: null, 'grw-quote-day': null };
}

/**
 * A phone browser that offers to install the app (Chrome on Android), for `Director.storage`:
 * onboarding's install step shows its Install button, and a tap is accepted.
 */
export function offersInstall(): Record<string, string | null> {
  return { [INSTALLED_KEY]: null, [OFFER_KEY]: '1' };
}

/** Routes every back-end call the client screens make. Call before the stage loads. */
export async function setupClient(page: Page, lang: string): Promise<void> {
  const done = new Map<string, string>(); // item id -> status, today
  const profile: Record<string, unknown> = {
    full_name: 'Ana López',
    locale: lang,
    timezone: 'Europe/London',
    reminder_time: '08:00:00',
    role: 'client',
    avatar_path: null,
  };
  const files = demoFiles();
  const photos = new Map<string, Buffer>();
  const settings: Record<string, unknown> = {
    reminders_enabled: true,
    theme: 'system',
    streak_mode: 'daily',
    weekly_target: 5,
    pause_days: 2,
  };
  let consents: {
    kind: string;
    granted: boolean;
    policy_version: string;
    granted_at: string | null;
    withdrawn_at: string | null;
  }[] = [];
  let screened = false;
  let resting = false;
  const voiceNotes: string[] = [];

  await blockBackend(page);
  await page.clock.install({ time: NOW });
  // The installed app (display-mode: standalone) once the film says so (`installed`): its first open
  // of the day shows the fact of the day.
  // A string, not a function: tsx would wrap a function's inner functions in a helper the page
  // doesn't have.
  await page.addInitScript({
    content: `(() => {
      const real = window.matchMedia.bind(window);
      const standalone = { matches: true, media: '(display-mode: standalone)', onchange: null,
        addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
        dispatchEvent() { return false; } };
      window.matchMedia = function (q) {
        return q === standalone.media && localStorage.getItem(${JSON.stringify(INSTALLED_KEY)}) === '1'
          ? standalone
          : real(q);
      };
    })();`,
  });
  // The browser's install offer (`offersInstall`), as Chrome sends it soon after the page loads; the
  // tap on Install is accepted (the browser's own dialog isn't part of the page, so it isn't filmed).
  await page.addInitScript({
    content: `(() => {
      if (localStorage.getItem(${JSON.stringify(OFFER_KEY)}) !== '1') return;
      addEventListener('load', () => setTimeout(() => {
        const offer = new Event('beforeinstallprompt', { cancelable: true });
        offer.prompt = () => Promise.resolve();
        offer.userChoice = Promise.resolve({ outcome: 'accepted' });
        dispatchEvent(offer);
      }, 300));
    })();`,
  });

  await page.route(`${BACKEND}/auth/v1/otp*`, json({}));
  await page.route(`${BACKEND}/auth/v1/verify*`, json(fakeSession()));
  await page.route(`${BACKEND}/auth/v1/user*`, json(fakeSession().user));
  await page.route(`${BACKEND}/auth/v1/logout*`, (r) => r.fulfill({ status: 204 }));
  await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (r) => r.fulfill({ status: 204 }));

  await page.route(`${BACKEND}/rest/v1/profiles*`, (route) => {
    const req = route.request();
    if (req.method() === 'PATCH') {
      Object.assign(profile, req.postDataJSON());
      return json([{ id: TEST_USER_ID }])(route);
    }
    return json(profile)(route);
  });
  await page.route(`${BACKEND}/rest/v1/client_settings*`, (route) => {
    const req = route.request();
    if (req.method() !== 'GET') {
      Object.assign(settings, req.postDataJSON());
      return json([{ client_id: TEST_USER_ID }])(route);
    }
    return json(settings)(route);
  });
  await page.route(`${BACKEND}/rest/v1/current_consents*`, (route) => json(consents)(route));
  await page.route(`${BACKEND}/rest/v1/consents*`, (route) => {
    const row = route.request().postDataJSON() as { kind: string; granted: boolean; policy_version: string };
    consents = [
      ...consents.filter((c) => c.kind !== row.kind),
      {
        ...row,
        granted_at: row.granted ? NOW.toISOString() : null,
        withdrawn_at: row.granted ? null : NOW.toISOString(),
      },
    ];
    return route.fulfill({ status: 201 });
  });
  await page.route(`${BACKEND}/rest/v1/screenings*`, (route) => {
    if (route.request().method() === 'POST') {
      screened = true;
      return route.fulfill({ status: 201 });
    }
    return json(screened ? [{ id: 1 }] : [])(route);
  });
  await page.route(
    `${BACKEND}/rest/v1/programmes*`,
    json([{ starts_on: plus(TODAY, -13), ends_on: plus(TODAY, 76) }]),
  );
  await page.route(`${BACKEND}/rest/v1/coach_clients*`, (route) => {
    const select = new URL(route.request().url()).searchParams.get('select') ?? '';
    if (select.includes('started_on')) return json({ started_on: plus(TODAY, -13) })(route);
    return json([{ status: 'active' }])(route);
  });

  const today = () =>
    PRACTICES.map((p, i) => ({
      item_id: p.id,
      programme_id: 'p1',
      practice_id: `pr-${p.id}`,
      type: p.type,
      title_en: p.en,
      title_es: p.es,
      instructions_en: p.howEn,
      instructions_es: p.howEs,
      duration_min: p.min,
      media_url: null,
      time_of_day: p.when,
      sort_order: i + 1,
      cadence: 'daily',
      status: done.get(p.id) ?? null,
      rest_day: resting,
    }));
  await page.route(`${BACKEND}/rest/v1/rpc/todays_items`, (route) => json(today())(route));
  await page.route(`${BACKEND}/rest/v1/practices*`, json(GUIDES));
  await page.route(`${BACKEND}/rest/v1/rpc/record_completion`, (route) => {
    const body = route.request().postDataJSON() as { item: string; status: string };
    done.set(body.item, body.status);
    return json({})(route);
  });
  await page.route(`${BACKEND}/rest/v1/completions*`, (route) => {
    const req = route.request();
    if (req.method() === 'DELETE') {
      const item = new URL(req.url()).searchParams.get('programme_item_id')?.replace(/^eq\./, '');
      if (item) done.delete(item);
      return route.fulfill({ status: 204 });
    }
    const select = new URL(req.url()).searchParams.get('select') ?? '';
    if (select === 'id') return json({ id: 1 })(route);
    return json([{ scheduled_for: plus(TODAY, -1) }])(route);
  });
  await page.route(`${BACKEND}/rest/v1/feedback*`, (route) => route.fulfill({ status: 201 }));
  await page.route(`${BACKEND}/rest/v1/rest_days*`, (route) => {
    const method = route.request().method();
    if (method === 'GET') return json(resting ? [{ local_date: TODAY }] : [])(route);
    resting = method === 'POST';
    return route.fulfill({ status: method === 'POST' ? 201 : 204 });
  });
  // A voice or video note: the row, then the file (the stand-in microphone records a short silence,
  // the stand-in camera a soft blur).
  await page.route(`${BACKEND}/rest/v1/voice_notes*`, (route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      const id = new URL(req.url()).searchParams.get('client_generated_id')?.replace('eq.', '');
      // No id: the videos sent lately, which the caps count (none yet).
      if (id === undefined) return json([])(route);
      return json(voiceNotes.includes(id) ? { created_at: NOW.toISOString() } : null)(route);
    }
    const row = req.postDataJSON() as { client_generated_id: string };
    voiceNotes.push(row.client_generated_id);
    return route.fulfill({ status: 201 });
  });
  await page.route(`${BACKEND}/storage/v1/object/**`, (route) => json({ Key: 'notes/x', Id: 'x' })(route));
  // Her photo: the upload, then `set_my_photo` names it (the app shows it from the device, and
  // downloads it only on another).
  await page.route(`${BACKEND}/storage/v1/object/profile-photos/**`, (route) => {
    const req = route.request();
    const path = decodeURIComponent(
      new URL(req.url()).pathname.replace('/storage/v1/object/profile-photos/', ''),
    );
    if (req.method() === 'POST') {
      photos.set(path, req.postDataBuffer() ?? Buffer.alloc(0));
      return json({ Key: `profile-photos/${path}`, Id: 'x' })(route);
    }
    const photo = photos.get(path);
    if (!photo)
      return json({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 400)(route);
    return route.fulfill({ status: 200, contentType: 'image/jpeg', body: photo });
  });
  await page.route(`${BACKEND}/rest/v1/rpc/set_my_photo`, (route) => {
    const { path } = route.request().postDataJSON() as { path: string | null };
    const before = profile.avatar_path ?? null;
    profile.avatar_path = path;
    return json(before)(route);
  });
  // The demo video: signed by practice-audio-url, then downloaded once (a moment's wait, so the row
  // shows it coming) and kept on the device.
  await page.route(`${BACKEND}/functions/v1/practice-audio-url`, (route) =>
    json({ path: `/storage/v1/object/sign/practice-video/${VIDEO_PATH}?token=film`, expires_in: 600 })(route),
  );
  await page.route(`${BACKEND}/storage/v1/object/sign/practice-video/**`, async (route) => {
    await new Promise((done) => setTimeout(done, 700));
    await route.fulfill({ status: 200, contentType: 'video/mp4', body: readFileSync(files.video) });
  });
  await page.route(`${BACKEND}/rest/v1/reflections*`, (route) =>
    route.request().method() === 'GET' ? json([])(route) : json([{ id: 1 }])(route),
  );

  await page.route(`${BACKEND}/rest/v1/rpc/supplement_days`, (route) => {
    const { from_date, to_date } = route.request().postDataJSON() as { from_date: string; to_date: string };
    const rows: Record<string, unknown>[] = [];
    for (let d = from_date; d <= to_date; d = plus(d, 1)) {
      for (const s of SUPPLEMENTS) {
        const taken =
          d < TODAY ? !(s.id === 'mag' && d === plus(TODAY, -2)) : d === TODAY ? done.has(s.id) : false;
        rows.push({
          day: d,
          item_id: s.id,
          practice_id: `pr-${s.id}`,
          title_en: s.en,
          title_es: s.es,
          note_en: s.noteEn,
          note_es: s.noteEs,
          amount_en: s.amountEn,
          amount_es: s.amountEs,
          time_of_day: s.when,
          taken: d > TODAY ? null : taken,
        });
      }
    }
    return json(rows)(route);
  });

  await page.route(`${BACKEND}/rest/v1/rpc/week_items`, (route) => {
    const rows: Record<string, unknown>[] = [];
    for (let i = 0; i < 7; i++) {
      const d = plus(MONDAY, i);
      PRACTICES.forEach((p, k) => {
        if (p.id === 'mobility' && i % 2 === 0) return;
        let status: string | null = null;
        if (d === TODAY) status = done.get(p.id) ?? null;
        else if (d < TODAY) status = k === 3 && i === 1 ? null : k === 2 && i === 1 ? 'partial' : 'done';
        rows.push({
          day: d,
          item_id: p.id,
          practice_id: `pr-${p.id}`,
          type: p.type,
          title_en: p.en,
          title_es: p.es,
          time_of_day: p.when,
          sort_order: k + 1,
          status,
          rest_day: false,
        });
      });
    }
    return json(rows)(route);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/consistency`, (route) => {
    const b = route.request().postDataJSON() as { from_date: string; to_date: string };
    if (b.to_date !== TODAY) return json([{ practised_days: 0, scheduled_days: 0 }])(route);
    return json([
      b.from_date === plus(TODAY, -6)
        ? { practised_days: 6, scheduled_days: 7 }
        : { practised_days: 15, scheduled_days: 17 },
    ])(route);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/progress_days`, (route) => {
    const b = route.request().postDataJSON() as { from_date: string; to_date: string };
    const rows: Record<string, unknown>[] = [];
    for (let d = b.from_date; d <= b.to_date; d = plus(d, 1)) {
      const doneToday = PRACTICES.filter((p) => done.has(p.id)).length;
      rows.push({
        day: d,
        due: 4,
        done: d > TODAY ? 0 : d === TODAY ? doneToday : d === plus(TODAY, -3) ? 3 : 4,
        partial: 0,
        feelings: d < TODAY ? 2 : 0,
        notes: 0,
        rest: false,
      });
    }
    return json(rows)(route);
  });

  await page.route(`${BACKEND}/rest/v1/sessions*`, json(SESSIONS));
  await page.route(`${BACKEND}/rest/v1/rpc/my_booking_link*`, json('https://calendly.com/example/session'));
  await page.route(`${BACKEND}/rest/v1/rpc/my_calendar_feed*`, json(null));
}

/** The stored session for a signed-in client, for `Director.storage`. */
export function signedIn(onboarded: boolean): Record<string, string | null> {
  const session = fakeSession();
  return {
    [AUTH_STORAGE_KEY]: JSON.stringify(session),
    [`grw-activated:${session.user.id}`]: '1',
    [`grw-onboarded:${session.user.id}`]: onboarded ? '1' : null,
  };
}

export function signedOut(): Record<string, string | null> {
  const session = fakeSession();
  return {
    [AUTH_STORAGE_KEY]: null,
    [`grw-activated:${session.user.id}`]: null,
    [`grw-onboarded:${session.user.id}`]: null,
  };
}
