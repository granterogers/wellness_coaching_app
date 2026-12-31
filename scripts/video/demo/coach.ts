/**
 * The coach side's demo data for the guide films: one coach at AAL2 and a small, believable
 * practice of fictional clients, answered by Playwright routes so the real built app
 * (`pnpm build:e2e`) runs with no back end at all.
 *
 * Everything is written around one fixed "today", Wednesday 13 January 2027 at 09:30 in London
 * (the page's clock is installed there and then flows normally), so the roster, a client's page and
 * the programme editor agree with each other whenever the film is made. The routes keep a small
 * in-memory database, so the writes the film performs (an invite, a private note, a session, a
 * programme change, an app member, a voice note heard) land and the screens update.
 *
 * Routes only (`page.route` / `page.routeWebSocket`) and init scripts: nothing here navigates, so the
 * film can load the app's paths into a same-origin iframe. The coach starts signed out: the film
 * signs in with an email code and then the authenticator's code, as the coach does.
 *
 * The pictures and sounds (profile photos, a video note, a practice's recording and the clip the
 * film adds as a demo video) are made here with ffmpeg in the app's own tints: placeholders, no
 * real person in any of them.
 */
import type { Page, Route, WebSocketRoute } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { COACH_ID, type Factor } from '../../../e2e/coach';
import { AUTH_STORAGE_KEY, BACKEND, blockBackend, fakeSession } from '../../../e2e/session';
import { aacStandIn } from './aac-stand-in';

// ---------------------------------------------------------------------------------------------
// Time

/** The film's "now": Wednesday 13 January 2027, 09:30 in London (GMT, so 09:30 UTC). */
export const DEMO_NOW = Date.parse('2027-01-13T09:30:00Z');
/** The clients' local today (they are all in London or Madrid, where it is the same date). */
export const DEMO_TODAY = '2027-01-13';
const DAY_MS = 86_400_000;

/** The local date `offset` days from today. */
const date = (offset: number): string =>
  new Date(Date.parse(`${DEMO_TODAY}T12:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);
const offsetOf = (day: string): number =>
  Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${DEMO_TODAY}T12:00:00Z`)) / DAY_MS);
/** ISO day of the week, Monday 1 to Sunday 7. */
const isoDow = (day: string): number => ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
/** A moment `offset` days from today at a London (UTC in winter) clock time. */
const at = (offset: number, time: string): string => `${date(offset)}T${time}:00Z`;
/** The database's latest date on earth (Etc/GMT-14) at the fixed time: still today. */
const NEXT = date(1);

/** Deterministic noise in [0, 1): the same demo every run. */
function noise(a: number, b: number): number {
  let x = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/** Words the people in the film wrote themselves, in the film's language. */
type Text = readonly [en: string, es: string];
const pick = (t: Text, lang: string): string => (lang.startsWith('es') ? t[1] : t[0]);

// ---------------------------------------------------------------------------------------------
// The cast (fictional people; ids are fixed so a film can link straight to a page)

const ID = {
  ana: '3f6c2a9e-8b1d-4c7a-9e52-1d7b4a6f0c21',
  tomas: '9a4e7b12-5c3d-4f8e-a1b6-7c2d9e0f4a35',
  priya: 'c81f3d5a-2e6b-4a9c-8d47-5b1e0a3c9f62',
  mei: '5d2b9c84-7f1a-4e3b-9c65-2a8d4f7e1b09',
  sam: 'e7a3c519-4b8d-4d2f-b6e1-9f0c3a5d8e74',
  lucia: '2b8e6f43-9d1c-4a7e-8f35-6c4a1d9b0e28',
  kwame: '7c1d4e96-3a2f-4b8c-a7d4-0e5f2b6c9a13',
  aiko: 'a49f2e6d-1c7b-4e5a-9d83-4f6b0c2e7a51',
  daniel: 'f3c6a8b2-6e4d-4c1f-8a29-3d7e5b1f0c86',
  nuno: '8e5b1a7f-2d9c-4f6a-b3e8-1c4d7a0e9f52',
} as const;

/** The client the film opens: Ana Ruiz. */
export const DEMO_CLIENT_ID: string = ID.ana;

const FACTORS: Factor[] = [
  { id: 'f6b3c2d1-0a9e-4f8d-b7c6-5e4d3c2b1a09', factor_type: 'totp', status: 'verified' },
];

// ---------------------------------------------------------------------------------------------
// The coach's library: practices of every type, and supplements

interface PracticeRow {
  id: string;
  type: string;
  title_en: string;
  title_es: string;
  instructions_en: string;
  instructions_es: string;
  duration_min: number | null;
  media_url: string | null;
  is_template: boolean;
  archived_at: string | null;
  amount_en: string | null;
  amount_es: string | null;
  // The guide (DECISIONS 2026-12-26) and the demo video (2026-12-29).
  illustration: string | null;
  daypart: string | null;
  timer: string | null;
  breath_pattern: number[] | null;
  benefits_en: string;
  benefits_es: string;
  research: { title: string; url: string }[];
  audio_path: string | null;
  video_path: string | null;
}

const practice = (
  id: string,
  type: string,
  en: string,
  es: string,
  minutes: number,
  over: Partial<PracticeRow> = {},
): PracticeRow => ({
  id,
  type,
  title_en: en,
  title_es: es,
  instructions_en: '',
  instructions_es: '',
  duration_min: minutes,
  media_url: null,
  is_template: false,
  archived_at: null,
  amount_en: null,
  amount_es: null,
  illustration: null,
  daypart: null,
  timer: null,
  breath_pattern: null,
  benefits_en: '',
  benefits_es: '',
  research: [],
  audio_path: null,
  video_path: null,
  ...over,
});

const supplement = (
  id: string,
  en: string,
  es: string,
  amountEn: string,
  amountEs: string,
  noteEn: string,
  noteEs: string,
): PracticeRow => ({
  ...practice(id, 'supplement', en, es, 0),
  duration_min: null,
  amount_en: amountEn,
  amount_es: amountEs,
  instructions_en: noteEn,
  instructions_es: noteEs,
});

const P = {
  sun: 'b1e2c3d4-0001-4a00-8000-00000000a001',
  box: 'b1e2c3d4-0002-4a00-8000-00000000a002',
  hip: 'b1e2c3d4-0003-4a00-8000-00000000a003',
  scan: 'b1e2c3d4-0004-4a00-8000-00000000a004',
  mantra: 'b1e2c3d4-0005-4a00-8000-00000000a005',
  bridge: 'b1e2c3d4-0006-4a00-8000-00000000a006',
  hamstring: 'b1e2c3d4-0007-4a00-8000-00000000a007',
  warrior: 'b1e2c3d4-0008-4a00-8000-00000000a008',
  breath478: 'b1e2c3d4-0009-4a00-8000-00000000a009',
  nidra: 'b1e2c3d4-0010-4a00-8000-00000000a010',
  mag: 'b1e2c3d4-0101-4a00-8000-00000000a101',
  vitd: 'b1e2c3d4-0102-4a00-8000-00000000a102',
  omega: 'b1e2c3d4-0103-4a00-8000-00000000a103',
} as const;

const PRACTICES: PracticeRow[] = [
  practice(P.sun, 'yoga', 'Sun salutation', 'Saludo al sol', 15, {
    instructions_en: 'Five slow rounds. Let the breath lead each movement.',
    instructions_es: 'Cinco rondas lentas. Deja que la respiración guíe cada movimiento.',
  }),
  practice(P.warrior, 'yoga', 'Warrior flow', 'Secuencia del guerrero', 20, {
    is_template: true,
    instructions_en: 'Move with the breath, holding each warrior for five breaths.',
    instructions_es: 'Muévete con la respiración y mantén cada guerrero cinco respiraciones.',
  }),
  practice(P.mantra, 'mantra', 'Morning mantra', 'Mantra matutino', 5, {
    instructions_en: 'Sit tall and repeat your phrase softly, out loud or silently.',
    instructions_es: 'Siéntate erguida y repite tu frase con suavidad, en voz alta o en silencio.',
  }),
  practice(P.hip, 'mobility', 'Hip circles', 'Círculos de cadera', 10, {
    instructions_en: 'Ten slow circles each way, on each side.',
    instructions_es: 'Diez círculos lentos en cada sentido, por cada lado.',
  }),
  practice(P.box, 'breathwork', 'Box breathing', 'Respiración cuadrada', 5, {
    instructions_en: 'In for four, hold for four, out for four, hold for four.',
    instructions_es: 'Inhala en cuatro, sostén cuatro, exhala en cuatro, sostén cuatro.',
    // As the starter technique has it (src/coach/library/starter.ts).
    illustration: 'box-breathing',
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
    ],
  }),
  practice(P.breath478, 'breathwork', '4-7-8 breathing', 'Respiración 4-7-8', 5, { is_template: true }),
  practice(P.bridge, 'strength', 'Glute bridges', 'Puente de glúteos', 10, {
    instructions_en: 'Three sets of twelve, pausing at the top.',
    instructions_es: 'Tres series de doce, con una pausa arriba.',
  }),
  practice(P.hamstring, 'stretching', 'Hamstring stretch', 'Estiramiento de isquiotibiales', 8),
  // The practice the film opens in the editor: a guide already written; the film adds a recording
  // and a demo video.
  practice(P.scan, 'meditation', 'Body scan', 'Escaneo corporal', 15, {
    instructions_en: 'Lie down and move your attention slowly from your feet to the crown of your head.',
    instructions_es: 'Túmbate y lleva la atención despacio desde los pies hasta la coronilla.',
    illustration: 'lying-rest',
    daypart: 'night',
    timer: 'countdown',
    // As the starter technique Yoga Nidra has it (src/coach/library/starter.ts).
    benefits_en:
      'A guided rest, lying down, that moves your attention through the body. Studies suggest regular practice may ease stress and anxiety.',
    benefits_es:
      'Un descanso guiado, tumbado, que va llevando la atención por el cuerpo. Los estudios sugieren que practicarlo con regularidad puede aliviar el estrés y la ansiedad.',
    research: [
      {
        title:
          'Effects of Yoga Nidra on Stress, Anxiety, and Depression: A Systematic Review and Meta-Analysis',
        url: 'https://pubmed.ncbi.nlm.nih.gov/41327816/',
      },
    ],
  }),
  practice(P.nidra, 'meditation', 'Yoga nidra', 'Yoga nidra', 25, { archived_at: '2026-11-02T10:00:00Z' }),
  supplement(
    P.mag,
    'Magnesium glycinate',
    'Glicinato de magnesio',
    '200 mg',
    '200 mg',
    'An hour before bed.',
    'Una hora antes de dormir.',
  ),
  supplement(
    P.vitd,
    'Vitamin D3',
    'Vitamina D3',
    '1000 IU',
    '1000 UI',
    'With breakfast.',
    'Con el desayuno.',
  ),
  supplement(P.omega, 'Omega-3', 'Omega-3', '1 g', '1 g', 'With a meal.', 'Con una comida.'),
];

// ---------------------------------------------------------------------------------------------
// Ana's programmes: one past, one live (four practices and a supplement)

interface ProgrammeRow {
  id: string;
  client_id: string;
  title: string;
  starts_on: string;
  ends_on: string;
  status: 'draft' | 'active' | 'ended';
}

interface ItemRow {
  id: string;
  programme_id: string;
  practice_id: string;
  cadence: string;
  days_of_week: number[] | null;
  times_per_week: number | null;
  time_of_day: string;
  sort_order: number;
  valid_from: string;
  valid_to: string | null;
  amount_en: string | null;
  amount_es: string | null;
}

const PROG = {
  past: 'd0c1b2a3-0001-4e00-9000-0000000000f1',
  live: 'd0c1b2a3-0002-4e00-9000-0000000000f2',
} as const;

const PROGRAMMES: ProgrammeRow[] = [
  {
    id: PROG.past,
    client_id: ID.ana,
    title: 'Foundations',
    starts_on: date(-100),
    ends_on: date(-24),
    status: 'ended',
  },
  {
    id: PROG.live,
    client_id: ID.ana,
    title: 'Calm and strong',
    starts_on: date(-23),
    ends_on: date(60),
    status: 'active',
  },
];

const item = (
  id: string,
  programme: string,
  practiceId: string,
  sort: number,
  over: Partial<ItemRow> = {},
): ItemRow => ({
  id,
  programme_id: programme,
  practice_id: practiceId,
  cadence: 'daily',
  days_of_week: null,
  times_per_week: null,
  time_of_day: 'anytime',
  sort_order: sort,
  valid_from: date(-23),
  valid_to: null,
  amount_en: null,
  amount_es: null,
  ...over,
});

const ITEMS: ItemRow[] = [
  item('e1000000-0001-4c00-8000-0000000000b1', PROG.past, P.sun, 0, {
    time_of_day: 'morning',
    valid_from: date(-100),
  }),
  item('e1000000-0002-4c00-8000-0000000000b2', PROG.past, P.box, 1, {
    cadence: 'weekdays',
    valid_from: date(-100),
  }),
  item('e1000000-0011-4c00-8000-0000000000c1', PROG.live, P.sun, 0, { time_of_day: 'morning' }),
  item('e1000000-0012-4c00-8000-0000000000c2', PROG.live, P.box, 1, {
    cadence: 'weekdays',
    time_of_day: 'afternoon',
  }),
  item('e1000000-0013-4c00-8000-0000000000c3', PROG.live, P.hip, 2, {
    cadence: 'specific_days',
    days_of_week: [1, 3, 5],
    time_of_day: 'evening',
  }),
  // Added ten days ago: the client's page marks the programme change.
  item('e1000000-0014-4c00-8000-0000000000c4', PROG.live, P.scan, 3, {
    cadence: 'specific_days',
    days_of_week: [2, 4, 6],
    time_of_day: 'evening',
    valid_from: date(-10),
  }),
  item('e1000000-0015-4c00-8000-0000000000c5', PROG.live, P.mag, 0, {
    time_of_day: 'before_bed',
    amount_en: '200 mg',
    amount_es: '200 mg',
  }),
];

// ---------------------------------------------------------------------------------------------
// Ana's days: what was due, what she did, how it felt

const ANA_REST_DAY = -8;

function isDue(i: ItemRow, programmes: ProgrammeRow[], day: string): boolean {
  const p = programmes.find((x) => x.id === i.programme_id);
  if (!p || p.status === 'draft' || day < p.starts_on || day > p.ends_on) return false;
  if (day < i.valid_from || (i.valid_to !== null && day >= i.valid_to)) return false;
  const dow = isoDow(day);
  if (i.cadence === 'weekdays') return dow <= 5;
  if (i.cadence === 'specific_days') return (i.days_of_week ?? []).includes(dow);
  return true;
}

/** Ana's tick on one item one day: mostly done, now and then partly or not at all; today only the morning. */
function anaStatus(practiceId: string, offset: number): 'done' | 'partial' | null {
  if (offset > 0 || offset === ANA_REST_DAY) return null;
  if (offset === 0) return practiceId === P.sun ? 'done' : null;
  const n = noise(PRACTICES.findIndex((p) => p.id === practiceId) + 1, offset + 500);
  // Hip circles have slipped this month (the pre-session brief asks about them), though she did
  // them on the days she wrote about them.
  if (practiceId === P.hip && offset >= -27 && !(`${String(offset)} ${practiceId}` in NOTES))
    return n < 0.4 ? 'done' : n < 0.5 ? 'partial' : null;
  return n < 0.9 ? 'done' : n < 0.95 ? 'partial' : null;
}

/** Notes she wrote, by day and practice. */
const NOTES: Record<string, Text> = {
  [`0 ${P.sun}`]: [
    'Calmer than last week. The breath at the start really helps.',
    'Más tranquila que la semana pasada. La respiración del principio me ayuda mucho.',
  ] as Text,
  [`-1 ${P.box}`]: [
    'Did it at my desk before a big meeting. Worked.',
    'La hice en mi mesa antes de una reunión importante. Funcionó.',
  ] as Text,
  [`-2 ${P.sun}`]: [
    'Woke up stiff, felt loose after.',
    'Me levanté rígida y después me sentí suelta.',
  ] as Text,
  [`-3 ${P.hip}`]: [
    'Hips much freer than a month ago.',
    'Las caderas, mucho más libres que hace un mes.',
  ] as Text,
  [`-5 ${P.scan}`]: [
    'Fell asleep before the end, in a good way.',
    'Me dormí antes de terminar, en el buen sentido.',
  ] as Text,
  [`-6 ${P.sun}`]: ['Short on time, did three rounds.', 'Iba con prisa, hice tres rondas.'] as Text,
  [`-13 ${P.sun}`]: ['Loved this one in the sunshine.', 'Me encantó hacerla al sol.'] as Text,
  [`-17 ${P.hip}`]: ['My knee felt fine today.', 'Hoy la rodilla, bien.'] as Text,
};
const FEELING_TIME: Record<string, string> = {
  morning: '08:05',
  afternoon: '13:20',
  evening: '21:10',
  anytime: '12:00',
};

interface Feeling {
  id: number;
  mood: number;
  note: Text | null;
  created_at: string;
  day: string;
  practiceId: string;
}

/** Feelings over the last four weeks, after most of what she did; today only the morning's. */
const ANA_FEELINGS: Feeling[] = Array.from({ length: 28 }, (_, i) => -27 + i)
  .flatMap((o) =>
    ITEMS.filter(
      (i) =>
        practiceType(i.practice_id) !== 'supplement' &&
        isDue(i, PROGRAMMES, date(o)) &&
        anaStatus(i.practice_id, o) === 'done',
    )
      .filter(
        (i) =>
          `${String(o)} ${i.practice_id}` in NOTES ||
          noise(o + 77, i.sort_order + 3) < (i.practice_id === P.sun ? 0.7 : 0.4),
      )
      .map((i) => {
        const n = noise(o + 31, i.sort_order + 11);
        return {
          id: 0,
          mood: n < 0.15 ? 3 : n < 0.8 ? 4 : 5,
          note: NOTES[`${String(o)} ${i.practice_id}`] ?? null,
          created_at: at(o, FEELING_TIME[i.time_of_day] ?? '12:00'),
          day: date(o),
          practiceId: i.practice_id,
        };
      }),
  )
  .map((f, i) => ({ ...f, id: 400 + i }));
const TODAY_FEELING_ID = ANA_FEELINGS.find((f) => f.day === DEMO_TODAY)?.id ?? 0;

/** One day's figures for Ana from her programme and ticks. */
function anaDay(programmes: ProgrammeRow[], items: ItemRow[], day: string) {
  const o = offsetOf(day);
  const due = items.filter((i) => practiceType(i.practice_id) !== 'supplement' && isDue(i, programmes, day));
  const statuses = due.map((i) => anaStatus(i.practice_id, o));
  const feelings = ANA_FEELINGS.filter((f) => f.day === day);
  return {
    due: due.length,
    done: statuses.filter((s) => s === 'done').length,
    partial: statuses.filter((s) => s === 'partial').length,
    rest: o === ANA_REST_DAY,
    moodSum: feelings.reduce((sum, f) => sum + f.mood, 0),
    moodCount: feelings.length,
    notes: feelings.filter((f) => f.note !== null).length + (o === 0 || o === -3 ? 1 : 0),
  };
}

function practiceType(id: string): string {
  return PRACTICES.find((p) => p.id === id)?.type ?? 'yoga';
}

// ---------------------------------------------------------------------------------------------
// The roster

interface SummaryDay {
  day: string;
  due: number;
  done: number;
  rest: boolean;
  mood_sum: number;
  mood_count: number;
}

interface SummaryRow {
  coach_id: string;
  client_id: string;
  full_name: string;
  timezone: string;
  status: 'invited' | 'active' | 'paused' | 'ended' | 'withdrawn';
  invited_at: string;
  started_on: string | null;
  today: string;
  programme_id: string | null;
  programme_starts_on: string | null;
  programme_ends_on: string | null;
  health_consent: boolean;
  sees_logs: boolean;
  last_active_at: string | null;
  days: SummaryDay[];
  unheard_voice_notes: number;
  health_updated: boolean;
  ended_at: string | null;
  member_since: string | null;
  /** Their profile photo in the profile-photos bucket, or null (their initial shows). */
  avatar_path: string | null;
}

/** 28 days ending today, `due` practices a day, done as `done(offset)` says, a feeling most days. */
function days(seed: number, due: number, done: (o: number) => number, mood: (o: number) => number | null) {
  return Array.from({ length: 28 }, (_, i): SummaryDay => {
    const o = i - 27;
    const m = mood(o);
    const d = Math.min(due, Math.max(0, done(o)));
    const feel = m !== null && d > 0 && noise(seed, o + 900) < 0.92;
    return { day: date(o), due, done: d, rest: false, mood_sum: feel ? m : 0, mood_count: feel ? 1 : 0 };
  });
}

const steady = (seed: number, due: number, share: number) => (o: number) =>
  o === 0 ? Math.round(due / 3) : Math.round(due * Math.min(1, share + noise(seed, o) * 0.4 - 0.2));

const base = (over: Partial<SummaryRow> & Pick<SummaryRow, 'client_id' | 'full_name'>): SummaryRow => ({
  coach_id: COACH_ID,
  timezone: 'Europe/London',
  status: 'active',
  invited_at: at(-120, '10:00'),
  started_on: date(-119),
  today: DEMO_TODAY,
  programme_id: null,
  programme_starts_on: date(-30),
  programme_ends_on: date(54),
  health_consent: true,
  sees_logs: true,
  last_active_at: at(0, '07:45'),
  days: [],
  unheard_voice_notes: 0,
  health_updated: false,
  ended_at: null,
  member_since: null,
  avatar_path: null,
  ...over,
});

/** Who has added a photo, its file, and the tints its placeholder is drawn in. */
const PHOTOS: Record<string, { file: string; tints: [number, number, number] }> = {
  [ID.ana]: { file: `${ID.ana}/0a1b2c3d-1111-4a00-8000-00000000f0a1.jpg`, tints: [2, 3, 5] },
  [ID.lucia]: { file: `${ID.lucia}/0a1b2c3d-2222-4a00-8000-00000000f0a2.jpg`, tints: [4, 1, 6] },
  [ID.kwame]: { file: `${ID.kwame}/0a1b2c3d-3333-4a00-8000-00000000f0a3.jpg`, tints: [7, 4, 7] },
  [ID.aiko]: { file: `${ID.aiko}/0a1b2c3d-4444-4a00-8000-00000000f0a4.jpg`, tints: [6, 2, 1] },
};
const photoPath = (id: string): string | null => PHOTOS[id]?.file ?? null;

function anaSummaryDays(programmes: ProgrammeRow[], items: ItemRow[]): SummaryDay[] {
  return Array.from({ length: 28 }, (_, i) => {
    const day = date(i - 27);
    const d = anaDay(programmes, items, day);
    return { day, due: d.due, done: d.done, rest: d.rest, mood_sum: d.moodSum, mood_count: d.moodCount };
  });
}

function initialRoster(): SummaryRow[] {
  return [
    // Two flags: a voice note to hear and updated health information.
    base({
      client_id: ID.ana,
      full_name: 'Ana Ruiz',
      avatar_path: photoPath(ID.ana),
      invited_at: at(-110, '09:00'),
      started_on: date(-109),
      programme_id: PROG.live,
      programme_starts_on: date(-23),
      programme_ends_on: date(60),
      last_active_at: at(0, '08:06'),
      days: anaSummaryDays(PROGRAMMES, ITEMS),
      unheard_voice_notes: 2,
      health_updated: true,
    }),
    // Quiet for four days, and the week before that felt harder: inactive, mood and week flags.
    base({
      client_id: ID.tomas,
      full_name: 'Tomás Ortega',
      timezone: 'Europe/Madrid',
      programme_id: 'd0c1b2a3-0003-4e00-9000-0000000000f3',
      programme_starts_on: date(-40),
      programme_ends_on: date(44),
      last_active_at: at(-4, '19:20'),
      days: days(
        2,
        3,
        (o) => (o >= -3 ? 0 : o >= -7 ? 1 : steady(2, 3, 0.85)(o)),
        (o) => (o >= -3 ? null : o >= -7 ? 2 : 4),
      ).map((d, i) =>
        i >= 21 && i <= 24 ? { ...d, mood_sum: d.done > 0 ? 2 : 0, mood_count: d.done > 0 ? 1 : 0 } : d,
      ),
    }),
    // A slow start to the week: under half done since Monday.
    base({
      client_id: ID.priya,
      full_name: 'Priya Shah',
      programme_id: 'd0c1b2a3-0004-4e00-9000-0000000000f4',
      programme_starts_on: date(-16),
      programme_ends_on: date(68),
      last_active_at: at(-1, '21:10'),
      days: days(
        3,
        3,
        (o) => (o >= -2 ? 0 : o < -16 ? 0 : steady(3, 3, 0.8)(o)),
        () => 4,
      ).map((d) => (offsetOf(d.day) < -16 ? { ...d, due: 0 } : d)),
    }),
    // Withdrew health-data consent: her data is hidden.
    base({
      client_id: ID.mei,
      full_name: 'Mei Chen',
      programme_id: 'd0c1b2a3-0005-4e00-9000-0000000000f5',
      health_consent: false,
      sees_logs: false,
      last_active_at: null,
    }),
    // Invited five days ago, not yet accepted.
    base({
      client_id: ID.sam,
      full_name: 'Sam Patel',
      status: 'invited',
      invited_at: at(-5, '16:40'),
      started_on: null,
      programme_starts_on: null,
      programme_ends_on: null,
      health_consent: false,
      sees_logs: false,
      last_active_at: null,
    }),
    // Doing well: no flags.
    base({
      client_id: ID.lucia,
      full_name: 'Lucía Marín',
      avatar_path: photoPath(ID.lucia),
      timezone: 'Europe/Madrid',
      programme_id: 'd0c1b2a3-0006-4e00-9000-0000000000f6',
      programme_starts_on: date(-52),
      programme_ends_on: date(32),
      last_active_at: at(0, '07:10'),
      days: days(4, 3, steady(4, 3, 0.95), (o) => (o % 3 === 0 ? 5 : 4)),
    }),
    base({
      client_id: ID.kwame,
      full_name: 'Kwame Mensah',
      avatar_path: photoPath(ID.kwame),
      programme_id: 'd0c1b2a3-0007-4e00-9000-0000000000f7',
      programme_starts_on: date(-9),
      programme_ends_on: date(75),
      last_active_at: at(-1, '18:30'),
      days: days(
        5,
        2,
        (o) => (o < -9 ? 0 : steady(5, 2, 0.9)(o)),
        () => 4,
      ).map((d) => (offsetOf(d.day) < -9 ? { ...d, due: 0 } : d)),
    }),
    // App members: keep the app after coaching, listed apart.
    base({
      client_id: ID.aiko,
      full_name: 'Aiko Tanaka',
      avatar_path: photoPath(ID.aiko),
      invited_at: at(-260, '10:00'),
      started_on: date(-259),
      programme_id: 'd0c1b2a3-0008-4e00-9000-0000000000f8',
      programme_starts_on: date(-80),
      programme_ends_on: date(100),
      last_active_at: at(-1, '07:30'),
      days: days(6, 2, steady(6, 2, 0.7), () => 4),
      member_since: date(-20),
    }),
    base({
      client_id: ID.daniel,
      full_name: 'Daniel Okafor',
      invited_at: at(-300, '10:00'),
      started_on: date(-299),
      programme_id: 'd0c1b2a3-0009-4e00-9000-0000000000f9',
      programme_starts_on: date(-120),
      programme_ends_on: date(120),
      last_active_at: at(-2, '20:00'),
      days: days(7, 1, steady(7, 1, 0.6), () => 4),
      member_since: date(-45),
    }),
    // Coaching ended in the autumn.
    base({
      client_id: ID.nuno,
      full_name: 'Nuno Alves',
      status: 'ended',
      invited_at: at(-240, '10:00'),
      started_on: date(-239),
      programme_starts_on: date(-150),
      programme_ends_on: date(-66),
      last_active_at: at(-66, '08:00'),
      ended_at: at(-65, '00:00'),
    }),
  ];
}

// ---------------------------------------------------------------------------------------------
// Sessions (the coach's diary) and the coach's notes

interface SessionRow {
  id: string;
  client_id: string;
  starts_at: string;
  ends_at: string;
  status: 'scheduled' | 'completed' | 'cancelled' | 'superseded';
  source: 'manual' | 'calendly';
  meeting_url: string | null;
  note: string | null;
}

const session = (
  id: string,
  client: string,
  offset: number,
  time: string,
  status: SessionRow['status'],
  source: SessionRow['source'],
  over: Partial<SessionRow> = {},
): SessionRow => {
  const starts = Date.parse(at(offset, time));
  return {
    id,
    client_id: client,
    starts_at: new Date(starts).toISOString(),
    ends_at: new Date(starts + 50 * 60_000).toISOString(),
    status,
    source,
    meeting_url: null,
    note: null,
    ...over,
  };
};

function initialSessions(lang: string): SessionRow[] {
  return [
    session('5e550001-0000-4000-8000-000000000001', ID.ana, 2, '11:00', 'scheduled', 'manual', {
      meeting_url: 'https://meet.example.com/ana-ruiz',
    }),
    session('5e550001-0000-4000-8000-000000000002', ID.ana, 6, '17:30', 'scheduled', 'calendly', {
      meeting_url: 'https://meet.example.com/calendly-ana',
    }),
    session('5e550001-0000-4000-8000-000000000003', ID.ana, -7, '11:00', 'completed', 'manual', {
      note: pick(
        [
          'Knee much better. Moved body scan to evenings; she sleeps better after it.',
          'La rodilla, mucho mejor. Pasamos el escaneo corporal a la noche; duerme mejor después.',
        ] as Text,
        lang,
      ),
    }),
    session('5e550001-0000-4000-8000-000000000004', ID.ana, -21, '11:00', 'completed', 'calendly', {
      note: pick(
        [
          'New programme agreed: calmer mornings, a little strength.',
          'Nuevo programa acordado: mañanas más tranquilas y algo de fuerza.',
        ] as Text,
        lang,
      ),
    }),
    session('5e550001-0000-4000-8000-000000000005', ID.ana, -28, '11:00', 'cancelled', 'manual'),
    session('5e550001-0000-4000-8000-000000000006', ID.ana, -35, '11:00', 'completed', 'manual'),
    session('5e550001-0000-4000-8000-000000000007', ID.lucia, 0, '14:00', 'scheduled', 'calendly', {
      meeting_url: 'https://meet.example.com/lucia',
    }),
    session('5e550001-0000-4000-8000-000000000008', ID.tomas, 1, '10:00', 'scheduled', 'manual'),
    session('5e550001-0000-4000-8000-000000000009', ID.priya, 5, '09:00', 'scheduled', 'calendly'),
    session('5e550001-0000-4000-8000-000000000010', ID.kwame, 8, '18:00', 'scheduled', 'manual'),
  ];
}

interface NoteRow {
  id: number;
  client_id: string;
  client_generated_id: string;
  body: string;
  created_at: string;
  updated_at: string;
}

function initialNotes(lang: string): NoteRow[] {
  return [
    {
      id: 90,
      client_id: ID.ana,
      client_generated_id: 'a0a0a0a0-0000-4000-8000-000000000090',
      body: pick(
        [
          'Prefers mornings before work. Keep sessions short on Mondays.',
          'Prefiere las mañanas antes del trabajo. Sesiones cortas los lunes.',
        ] as Text,
        lang,
      ),
      created_at: at(-30, '12:00'),
      updated_at: at(-30, '12:00'),
    },
    {
      id: 91,
      client_id: ID.ana,
      client_generated_id: 'a0a0a0a0-0000-4000-8000-000000000091',
      body: pick(
        [
          'Left knee: ran a half marathon in October. Ask how it feels after hip circles.',
          'Rodilla izquierda: corrió una media maratón en octubre. Preguntar cómo la nota tras los círculos de cadera.',
        ] as Text,
        lang,
      ),
      created_at: at(-7, '11:55'),
      updated_at: at(-7, '11:55'),
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Voice notes, reflections, rest days, health

interface VoiceRow {
  id: number;
  client_id: string;
  feedback_id: number | null;
  duration_sec: number;
  mime_type: string;
  heard_by_coach_at: string | null;
  created_at: string;
}

function initialVoice(): VoiceRow[] {
  return [
    {
      id: 71,
      client_id: ID.ana,
      feedback_id: TODAY_FEELING_ID,
      duration_sec: 24,
      mime_type: 'audio/mp4',
      heard_by_coach_at: null,
      created_at: at(0, '08:06'),
    },
    // A video note from yesterday evening (DECISIONS 2026-12-28): seen rather than heard.
    {
      id: 72,
      client_id: ID.ana,
      feedback_id: null,
      duration_sec: 18,
      mime_type: 'video/webm',
      heard_by_coach_at: null,
      created_at: at(-1, '19:42'),
    },
    {
      id: 70,
      client_id: ID.ana,
      feedback_id: null,
      duration_sec: 41,
      mime_type: 'audio/mp4',
      heard_by_coach_at: at(-3, '19:00'),
      created_at: at(-3, '18:20'),
    },
  ];
}

/** Ana's messages with the coach (DECISIONS 2026-12-30): her question, its answer, and her latest, unread. */
interface MessageRow {
  id: string;
  client_id: string;
  sender: 'coach' | 'client';
  body: string;
  created_at: string;
  read_at: string | null;
  client_generated_id: string;
  reply_to_voice_note: number | null;
  reply_to_reflection: number | null;
  note: { mime_type: string; created_at: string } | null;
}
function initialMessages(lang: string): MessageRow[] {
  const message = (
    n: number,
    sender: MessageRow['sender'],
    body: Text,
    createdAt: string,
    readAt: string | null,
  ) => ({
    id: `5e0c7a91-0000-4000-8000-00000000000${String(n)}`,
    client_id: ID.ana,
    sender,
    body: pick(body, lang),
    created_at: createdAt,
    read_at: readAt,
    client_generated_id: `5e0c7a91-0000-4000-9000-00000000000${String(n)}`,
    reply_to_voice_note: null,
    reply_to_reflection: null,
    note: null,
  });
  return [
    message(
      1,
      'client',
      [
        'Is it all right to do the body scan in the morning on run days?',
        '¿Puedo hacer el escaneo corporal por la mañana los días que corro?',
      ],
      at(-2, '19:20'),
      at(-2, '19:58'),
    ),
    message(
      2,
      'coach',
      [
        'Yes, mornings are fine. Take it slowly after a run.',
        'Sí, por la mañana está bien. Tómatelo con calma después de correr.',
      ],
      at(-2, '20:02'),
      at(-2, '20:30'),
    ),
    message(
      3,
      'client',
      [
        'Thank you! Hip circles feel much easier this week.',
        '¡Gracias! Los círculos de cadera me cuestan mucho menos esta semana.',
      ],
      at(-1, '21:10'),
      null,
    ),
  ];
}

/** Ana's weekly questions (DECISIONS 2026-12-30) and her answers over the last weeks. */
interface QuestionRow {
  id: number;
  client_id: string;
  kind: 'scale' | 'text';
  prompt: string;
  low_label: string | null;
  high_label: string | null;
}
function initialQuestions(lang: string): QuestionRow[] {
  return [
    {
      id: 21,
      client_id: ID.ana,
      kind: 'scale',
      prompt: pick(['How well did you sleep this week?', '¿Qué tal dormiste esta semana?'], lang),
      low_label: pick(['Poorly', 'Mal'], lang),
      high_label: pick(['Very well', 'Muy bien'], lang),
    },
    {
      id: 22,
      client_id: ID.ana,
      kind: 'text',
      prompt: pick(['What went well this week?', '¿Qué fue bien esta semana?'], lang),
      low_label: null,
      high_label: null,
    },
  ];
}
/** Her answers, a week apart, last week's (Monday nine days ago) last. */
function checkinAnswers(questions: QuestionRow[], lang: string) {
  const sleep = [2, 3, 3, 2, 4, 3, 4];
  const wins: Text[] = [
    ['Kept the mornings, even on busy days.', 'Mantuve las mañanas, incluso los días con mucho trabajo.'],
    ['Two runs, and no knee pain.', 'Dos carreras y sin dolor de rodilla.'],
    [
      'The evening body scan is becoming a habit.',
      'El escaneo corporal de la noche se está volviendo un hábito.',
    ],
  ];
  const rows: Record<string, unknown>[] = [];
  const q = (id: number) => questions.find((x) => x.id === id);
  sleep.forEach((n, i) => {
    const week = date(-9 - 7 * (sleep.length - 1 - i));
    const s = q(21);
    if (s)
      rows.push({
        id: 100 + i,
        question_id: 21,
        week_start: week,
        kind: s.kind,
        prompt: s.prompt,
        low_label: s.low_label,
        high_label: s.high_label,
        scale: n,
        answer: null,
      });
  });
  wins.forEach((w, i) => {
    const week = date(-9 - 7 * (wins.length - 1 - i));
    const t = q(22);
    if (t)
      rows.push({
        id: 200 + i,
        question_id: 22,
        week_start: week,
        kind: t.kind,
        prompt: t.prompt,
        low_label: null,
        high_label: null,
        scale: null,
        answer: pick(w, lang),
      });
  });
  return rows.sort((a, b) => String(a.week_start).localeCompare(String(b.week_start)));
}

const REFLECTIONS = [
  {
    id: 7,
    client_id: ID.ana,
    week_start: date(-9),
    mood: 4,
    text: [
      'A good week. Slept better, and the evening body scan is becoming a habit.',
      'Una buena semana. He dormido mejor y el escaneo corporal de la noche se está volviendo un hábito.',
    ] as Text,
    updated_at: at(-3, '20:15'),
  },
  {
    id: 6,
    client_id: ID.ana,
    week_start: date(-16),
    mood: 3,
    text: ['Busy at work, but I kept the mornings.', 'Mucho trabajo, pero mantuve las mañanas.'] as Text,
    updated_at: at(-10, '21:00'),
  },
  {
    id: 5,
    client_id: ID.ana,
    week_start: date(-23),
    mood: 4,
    text: ['Excited about the new programme.', 'Con ganas del nuevo programa.'] as Text,
    updated_at: at(-17, '19:40'),
  },
];

const SCREENINGS = [
  {
    id: 12,
    client_id: ID.ana,
    based_on_id: 11,
    has_injury: false,
    has_condition: false,
    is_pregnant: false,
    details: [
      'Knee has settled; no pain on stairs now.',
      'La rodilla se ha calmado; ya no me duele en las escaleras.',
    ] as Text,
    created_at: at(-2, '19:00'),
  },
  {
    id: 11,
    client_id: ID.ana,
    based_on_id: null,
    has_injury: true,
    has_condition: false,
    is_pregnant: false,
    details: ['Left knee, from running.', 'Rodilla izquierda, por correr.'] as Text,
    created_at: at(-108, '10:00'),
  },
];

/** A short, soft tone that fades in and out over a quiet bed: something every browser plays. */
function softTone(seconds: number): Buffer {
  const rate = 8000;
  const samples = rate * seconds;
  const b = Buffer.alloc(44 + samples * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + samples * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    const t = i / rate;
    const envelope =
      Math.min(1, t / 1.5, (seconds - t) / 1.5) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.25 * t));
    const v = envelope * 900 * (Math.sin(2 * Math.PI * 196 * t) + 0.4 * Math.sin(2 * Math.PI * 294 * t));
    b.writeInt16LE(Math.round(v), 44 + i * 2);
  }
  return b;
}

// ---------------------------------------------------------------------------------------------
// Pictures and sounds, made once per machine with ffmpeg in the app's tints (src/styles/tokens.css)

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const MEDIA = join(tmpdir(), 'grw-coach-film-media-v1');

function tint(n: number): string {
  const tokens = readFileSync(join(ROOT, 'src/styles/tokens.css'), 'utf8');
  const hex = new RegExp(`--tint-${String(n)}: #([0-9a-f]{6})`).exec(tokens)?.[1];
  if (!hex) throw new Error(`tokens.css has no --tint-${String(n)}.`);
  return hex;
}

/** A file in the media folder, made by `make` the first time it's asked for. */
function made(name: string, make: (file: string) => string[]): string {
  mkdirSync(MEDIA, { recursive: true });
  const file = join(MEDIA, name);
  if (!existsSync(file)) execFileSync('ffmpeg', ['-v', 'error', '-y', ...make(file)]);
  return file;
}

/**
 * A profile photo's placeholder: a soft head-and-shoulders shape on a gradient of two tints, as a
 * 512 px JPEG. No one's face: the film's people are fictional.
 */
function photo(name: string, top: number, bottom: number, figure: number): Buffer {
  const [a, b, f] = [tint(top), tint(bottom), tint(figure)];
  const ch = (hex: string, i: number) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const shape = 'lt(hypot(X-256,Y-214),96)+lt(hypot((X-256)/188,(Y-560)/196),1)';
  const channel = (i: number) => {
    // The figure a little darker than its tint, so it reads against the gradient.
    const fig = Math.round(ch(f, i) * 0.72);
    return `if(${shape},${String(fig)},${String(ch(a, i))}+(${String(ch(b, i) - ch(a, i))})*Y/512)`;
  };
  const file = made(`photo-${name}.jpg`, (out) => [
    '-f',
    'lavfi',
    '-i',
    'color=s=512x512:d=1',
    '-vf',
    `format=rgb24,geq=r='${channel(0)}':g='${channel(1)}':b='${channel(2)}',gblur=sigma=2.5,format=yuvj420p`,
    '-frames:v',
    '1',
    '-q:v',
    '3',
    out,
  ]);
  return readFileSync(file);
}

/** A video note: 18 seconds of a soft, drifting blur, as a phone's camera films before it focuses. */
function videoNote(): Buffer {
  const c = [tint(3), tint(6), tint(5), tint(4)].map((h) => `0x${h}`);
  return readFileSync(
    made('video-note.webm', (out) => [
      '-f',
      'lavfi',
      '-i',
      `gradients=s=360x480:c0=${c[0]}:c1=${c[1]}:c2=${c[2]}:c3=${c[3]}:n=4:speed=0.012:d=18:r=24,gblur=sigma=18,vignette=PI/5`,
      '-f',
      'lavfi',
      '-i',
      'sine=f=220:d=18,volume=0.05',
      '-c:v',
      'libvpx-vp9',
      '-b:v',
      '400k',
      '-c:a',
      'libopus',
      '-shortest',
      out,
    ]),
  );
}

/** The recording the film adds to a practice: 20 seconds of a soft tone, as an MP3. */
export function demoRecording(): string {
  return made('Body scan.mp3', (out) => [
    '-f',
    'lavfi',
    '-i',
    'sine=f=196:d=20',
    '-f',
    'lavfi',
    '-i',
    'sine=f=294:d=20',
    '-filter_complex',
    '[0][1]amix=inputs=2,tremolo=f=0.25:d=0.4,afade=t=in:d=2,afade=t=out:st=17:d=3,volume=0.5',
    '-ac',
    '1',
    '-c:a',
    'libmp3lame',
    '-b:a',
    '48k',
    out,
  ]);
}

/**
 * The clip the film adds as a demo video: ten seconds, full HD, a circle breathing in and out on
 * the app's sage, with a soft tone, as a phone or camera would hand it over (H.264 and AAC). The
 * app makes it smaller in the browser.
 */
export function demoClip(): string {
  const bg = tint(1);
  const ring = tint(6);
  const ch = (hex: string, i: number) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const r = '(62+16*sin(2*PI*T/5))';
  const channel = (i: number) =>
    `if(lt(hypot(X-240,Y-135),${r}),${String(Math.round(ch(ring, i) * 0.8))},${String(ch(bg, i))}-14*hypot(X-240,Y-135)/280)`;
  return made('body-scan-demo.mp4', (out) => [
    '-f',
    'lavfi',
    '-i',
    'color=s=480x270:d=10:r=30',
    '-f',
    'lavfi',
    '-i',
    'sine=f=196:d=10,volume=0.2',
    '-vf',
    `format=rgb24,geq=r='${channel(0)}':g='${channel(1)}':b='${channel(2)}',scale=1920:1080:flags=bicubic,gblur=sigma=6,format=yuv420p`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-shortest',
    out,
  ]);
}

// ---------------------------------------------------------------------------------------------
// HTTP helpers

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'access-control-expose-headers': 'content-range',
};

const send = (route: Route, status: number, body?: unknown, headers: Record<string, string> = {}) =>
  route.fulfill({
    status,
    headers: { ...CORS, ...headers },
    contentType: 'application/json',
    body: body === undefined ? '' : JSON.stringify(body),
  });

/** A write's answer with its row count, as PostgREST gives it for `count: 'exact'`. */
const counted = (route: Route, count: number) =>
  route.fulfill({ status: 204, headers: { ...CORS, 'content-range': `*/${String(count)}` } });

/** The value of an `eq.` filter. */
const eq = (url: URL, name: string): string | undefined => {
  const v = url.searchParams.get(name);
  return v?.startsWith('eq.') ? v.slice(3) : undefined;
};

// The routes name the shape each request body has; nothing checks it at run time.
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
const postData = <T>(route: Route): T => route.request().postDataJSON() as T;

// ---------------------------------------------------------------------------------------------
// The session

const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/**
 * A coach session with a verified authenticator, valid for a week of the film's clock: at AAL1 after
 * the email code, at AAL2 once the authenticator's code is in.
 */
function demoSession(aal: 'aal1' | 'aal2' = 'aal2') {
  const user = fakeSession(COACH_ID).user;
  const exp = Math.floor(DEMO_NOW / 1000) + 7 * 86_400;
  const amr = [
    { method: 'otp', timestamp: exp - 7 * 86_400 },
    ...(aal === 'aal2' ? [{ method: 'totp', timestamp: exp - 7 * 86_400 + 60 }] : []),
  ];
  return {
    access_token: `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: COACH_ID, exp, role: 'authenticated', aal, amr })}.demo`,
    token_type: 'bearer',
    expires_in: 7 * 86_400,
    expires_at: exp,
    refresh_token: 'demo-refresh-token',
    user: { ...user, email: 'coach@example.com', factors: FACTORS },
  };
}

// ---------------------------------------------------------------------------------------------
// Realtime: joins succeed, heartbeats are answered, and a write can pulse the coach's topic.

function fakeRealtime() {
  const sockets = new Set<WebSocketRoute>();
  const topics = new Map<WebSocketRoute, Set<string>>();
  const handler = (ws: WebSocketRoute) => {
    sockets.add(ws);
    topics.set(ws, new Set());
    ws.onClose(() => {
      sockets.delete(ws);
      topics.delete(ws);
    });
    ws.onMessage((raw) => {
      let msg: unknown;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!Array.isArray(msg)) return;
      const [joinRef, ref, topic, event] = msg as [string | null, string | null, string, string];
      if (event === 'phx_join') {
        topics.get(ws)?.add(topic);
        ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response: {} }]));
      } else if (event === 'phx_leave') {
        topics.get(ws)?.delete(topic);
        ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response: {} }]));
      } else if (event === 'heartbeat') {
        ws.send(JSON.stringify([null, ref, 'phoenix', 'phx_reply', { status: 'ok', response: {} }]));
      } else if (ref !== null) {
        ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response: {} }]));
      }
    });
  };
  /** What the database sends on a change: an empty "roster" broadcast on the coach's topic. */
  const pulse = () => {
    for (const ws of sockets)
      for (const topic of topics.get(ws) ?? [])
        if (topic.includes('roster:'))
          ws.send(
            JSON.stringify([
              null,
              null,
              topic,
              'broadcast',
              { type: 'broadcast', event: 'roster', payload: {} },
            ]),
          );
  };
  return { handler, pulse };
}

/** The stored session at AAL2, for a scene filmed on its own (`pnpm video coach --only …`). */
export function signedIn(): Record<string, string> {
  return { [AUTH_STORAGE_KEY]: JSON.stringify(demoSession()) };
}

// ---------------------------------------------------------------------------------------------
// setupCoach

/**
 * Signs the coach in (AAL2, verified authenticator), fixes the clock at the film's Wednesday, and
 * answers every back-end call the coach screens make with the demo practice. Call before the first
 * navigation; anything unrouted is aborted (`blockBackend`). `lang` is `en` or `es`.
 */
export async function setupCoach(page: Page, lang: string): Promise<void> {
  await page.clock.install({ time: DEMO_NOW });
  const startedReal = Date.now();
  /** The page's clock, which started at DEMO_NOW and flows normally. */
  const pageNow = () => new Date(DEMO_NOW + (Date.now() - startedReal));

  const session = demoSession();
  // Signed out at first: the film signs in (signedIn() skips that for a scene filmed on its own).
  await page.addInitScript(
    ([locale]) => {
      let prefs: Record<string, unknown> = {};
      try {
        const raw: unknown = JSON.parse(localStorage.getItem('grw-prefs') ?? '{}');
        if (typeof raw === 'object' && raw !== null) prefs = raw as Record<string, unknown>;
      } catch {
        prefs = {};
      }
      localStorage.setItem('grw-prefs', JSON.stringify({ ...prefs, locale }));
    },
    [lang.startsWith('es') ? 'es' : 'en'] as const,
  );

  // The in-memory database.
  const db = {
    roster: initialRoster(),
    programmes: PROGRAMMES.map((p) => ({
      ...p,
      title: pick(
        p.id === PROG.live ? ['Calm and strong', 'Calma y fuerza'] : ['Foundations', 'Primeros pasos'],
        lang,
      ),
    })),
    items: ITEMS.map((i) => ({ ...i })),
    practices: PRACTICES.map((p) => ({ ...p })),
    sessions: initialSessions(lang),
    notes: initialNotes(lang),
    voice: initialVoice(),
    messages: initialMessages(lang),
    questions: initialQuestions(lang),
    healthSeen: false,
    game: { streak_mode: 'weekly', weekly_target: 5, pause_days: 2 },
    restDays: 1,
    email: {
      address: null as string | null,
      sign_in_address: 'coach@example.com',
      pending_address: null as string | null,
      code_expires_at: null as string | null,
      daily_digest: false,
      digest_time: '07:30:00',
      on_first_signin: false,
      on_setup_done: false,
      on_message: false,
      timezone: 'Europe/London',
    },
    bookingUrl: 'https://calendly.com/wellness-demo/coaching-session' as string | null,
  };
  const realtime = fakeRealtime();
  const pulseSoon = () => setTimeout(realtime.pulse, 250);
  const rosterRow = (id: string | undefined) => db.roster.find((r) => r.client_id === id);
  const itemsOf = (programmeId: string) =>
    db.items
      .filter((i) => i.programme_id === programmeId)
      .map((i) => ({ ...i, practices: { type: practiceType(i.practice_id) } }));
  const refreshAna = () => {
    const ana = rosterRow(ID.ana);
    if (ana) ana.days = anaSummaryDays(db.programmes, db.items);
  };

  // Anything not answered below is aborted (and the film's check lists it).
  await blockBackend(page);
  // Record here's AAC, where this browser has none (aac-stand-in.ts).
  await aacStandIn(page, demoRecording());

  // --- Auth -----------------------------------------------------------------------------------
  await page.route(`${BACKEND}/auth/v1/user*`, (route) => send(route, 200, session.user));
  await page.route(`${BACKEND}/auth/v1/factors*`, (route) => send(route, 200, FACTORS));
  await page.route(`${BACKEND}/auth/v1/token*`, (route) => send(route, 200, session));
  await page.route(`${BACKEND}/auth/v1/logout*`, (route) => send(route, 204));
  // Signing in: the email code (AAL1), then the authenticator's code (AAL2).
  await page.route(`${BACKEND}/auth/v1/otp*`, (route) => send(route, 200, {}));
  await page.route(`${BACKEND}/auth/v1/verify*`, (route) => send(route, 200, demoSession('aal1')));
  const factor = FACTORS[0]?.id ?? '';
  await page.route(`${BACKEND}/auth/v1/factors/${factor}/challenge`, (route) =>
    send(route, 200, { id: 'demo-challenge', type: 'totp', expires_at: Math.floor(DEMO_NOW / 1000) + 300 }),
  );
  await page.route(`${BACKEND}/auth/v1/factors/${factor}/verify`, (route) => send(route, 200, session));
  await page.route(`${BACKEND}/rest/v1/profiles*`, (route) =>
    send(route, 200, [{ role: 'coach', full_name: 'Coach', timezone: 'Europe/London' }]),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) => send(route, 204));

  // --- Roster -----------------------------------------------------------------------------------
  await page.route(`${BACKEND}/rest/v1/coach_client_summary*`, (route) => {
    const id = eq(new URL(route.request().url()), 'client_id');
    return send(route, 200, id ? db.roster.filter((r) => r.client_id === id) : db.roster);
  });
  await page.route(`${BACKEND}/rest/v1/coach_clients*`, (route) => {
    const id = eq(new URL(route.request().url()), 'client_id');
    const row = rosterRow(id);
    return send(
      route,
      200,
      row
        ? [
            {
              status: row.status,
              member_since: row.member_since,
              ended_streak_mode: 'weekly',
              ended_weekly_target: 4,
              ended_pause_days: 2,
            },
          ]
        : [],
    );
  });
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, realtime.handler);

  // Inviting someone: the function says the email went; the database pulses the roster.
  await page.route(`${BACKEND}/functions/v1/invite-client`, async (route) => {
    if (route.request().method() === 'OPTIONS') return send(route, 204);
    const body = postData<{ full_name: string; email: string; locale: 'en' | 'es'; timezone: string }>(route);
    const existing = db.roster.find((r) => r.full_name === body.full_name);
    if (!existing)
      db.roster.push(
        base({
          client_id: crypto.randomUUID(),
          full_name: body.full_name,
          timezone: body.timezone,
          status: 'invited',
          invited_at: pageNow().toISOString(),
          started_on: null,
          programme_starts_on: null,
          programme_ends_on: null,
          health_consent: false,
          sees_logs: false,
          last_active_at: null,
        }),
      );
    await send(route, 200, {
      result: existing ? 'resent' : 'invited',
      email: 'sent',
      full_name: body.full_name,
      locale: body.locale,
    });
    pulseSoon();
  });

  // Status and membership.
  await page.route(`${BACKEND}/rest/v1/rpc/set_app_member`, async (route) => {
    const { client, member } = postData<{ client: string; member: boolean }>(route);
    const row = rosterRow(client);
    if (!row || (row.status !== 'active' && row.status !== 'paused'))
      return send(route, 400, { code: '22023', message: 'not open' });
    row.member_since = member ? DEMO_TODAY : null;
    await send(route, 204);
    pulseSoon();
  });
  await page.route(`${BACKEND}/rest/v1/rpc/set_client_status`, async (route) => {
    const { client, new_status } = postData<{ client: string; new_status: SummaryRow['status'] }>(route);
    const row = rosterRow(client);
    if (!row) return send(route, 403, { code: '42501', message: 'not allowed' });
    row.status = new_status;
    if (new_status === 'ended') {
      row.ended_at = pageNow().toISOString();
      row.member_since = row.member_since ?? null;
      for (const s of db.sessions)
        if (s.client_id === client && s.status === 'scheduled' && s.starts_at > pageNow().toISOString())
          s.status = 'cancelled';
    }
    await send(route, 204);
    pulseSoon();
  });

  // --- Sessions -------------------------------------------------------------------------------
  await page.route(`${BACKEND}/rest/v1/sessions*`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'POST') {
      const body = postData<Record<string, string | null>>(route);
      const id = String(body.client_generated_id);
      if (db.sessions.some((s) => s.id === id))
        return send(route, 409, { code: '23505', message: 'duplicate' });
      db.sessions.push({
        id,
        client_id: String(body.client_id),
        starts_at: String(body.starts_at),
        ends_at: String(body.ends_at),
        status: 'scheduled',
        source: 'manual',
        meeting_url: body.meeting_url ?? null,
        note: null,
      });
      await send(route, 201);
      pulseSoon();
      return;
    }
    if (req.method() === 'PATCH') {
      const id = eq(url, 'id') ?? eq(url, 'client_generated_id') ?? '';
      const row = db.sessions.find((s) => s.id === id);
      if (!row) return send(route, 200, []);
      Object.assign(row, postData<Partial<SessionRow>>(route));
      await send(route, 200, [{ id }]);
      pulseSoon();
      return;
    }
    const client = eq(url, 'client_id');
    if (client !== undefined)
      return send(
        route,
        200,
        db.sessions
          .filter((s) => s.client_id === client)
          .sort((a, b) => b.starts_at.localeCompare(a.starts_at))
          .map((s) => ({
            id: s.id,
            starts_at: s.starts_at,
            ends_at: s.ends_at,
            status: s.status,
            source: s.source,
            meeting_url: s.meeting_url,
            session_notes: s.note === null ? [] : [{ body: s.note }],
          })),
      );
    // The roster's next sessions: scheduled, not yet over, soonest first.
    const after = url.searchParams.get('ends_at')?.replace(/^gt\./, '') ?? pageNow().toISOString();
    const open = (id: string) => {
      const r = rosterRow(id);
      return r !== undefined && r.status !== 'withdrawn';
    };
    return send(
      route,
      200,
      db.sessions
        .filter(
          (s) => s.status === 'scheduled' && Date.parse(s.ends_at) > Date.parse(after) && open(s.client_id),
        )
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
        .map((s) => ({ client_id: s.client_id, starts_at: s.starts_at, ends_at: s.ends_at })),
    );
  });
  await page.route(`${BACKEND}/rest/v1/session_notes*`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'POST') {
      const body = postData<{ session_id: string; body: string }>(route);
      const row = db.sessions.find((s) => s.id === body.session_id);
      if (row) row.note = body.body;
      return send(route, 201);
    }
    const row = db.sessions.find((s) => s.id === eq(url, 'session_id'));
    if (req.method() === 'PATCH') {
      if (!row || row.note === null) return send(route, 200, []);
      row.note = postData<{ body: string }>(route).body;
      return send(route, 200, [{ session_id: row.id }]);
    }
    if (req.method() === 'DELETE') {
      if (!row || row.note === null) return send(route, 200, []);
      row.note = null;
      return send(route, 200, [{ session_id: row.id }]);
    }
    return send(route, 200, row?.note ? [{ body: row.note }] : []);
  });

  // --- A client's page --------------------------------------------------------------------------
  await page.route(`${BACKEND}/rest/v1/rpc/week_items`, (route) => {
    const { client, from_date, to_date } = postData<{ client: string; from_date: string; to_date: string }>(
      route,
    );
    const rows: Record<string, unknown>[] = [];
    if (client === ID.ana)
      for (let o = offsetOf(from_date); o <= Math.min(offsetOf(to_date), 0); o++) {
        const day = date(o);
        for (const i of db.items) {
          const p = db.practices.find((x) => x.id === i.practice_id);
          if (!p || p.type === 'supplement' || !isDue(i, db.programmes, day)) continue;
          rows.push({
            day,
            item_id: i.id,
            practice_id: p.id,
            type: p.type,
            title_en: p.title_en,
            title_es: p.title_es,
            time_of_day: i.time_of_day,
            sort_order: i.sort_order,
            status: anaStatus(p.id, o),
            rest_day: o === ANA_REST_DAY,
          });
        }
      }
    return send(route, 200, rows);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/progress_days`, (route) => {
    const { client, from_date, to_date } = postData<{ client: string; from_date: string; to_date: string }>(
      route,
    );
    const row = rosterRow(client);
    const rows = [];
    for (let o = offsetOf(from_date); o <= Math.min(offsetOf(to_date), 0); o++) {
      const day = date(o);
      if (client === ID.ana) {
        const d = anaDay(db.programmes, db.items, day);
        rows.push({
          day,
          due: d.due,
          done: d.done,
          partial: d.partial,
          feelings: d.moodCount,
          notes: d.notes,
          rest: d.rest,
        });
      } else {
        const s = row?.days.find((x) => x.day === day);
        rows.push({
          day,
          due: s?.due ?? 2,
          done: s?.done ?? 2,
          partial: 0,
          feelings: s?.mood_count ?? 0,
          notes: 0,
          rest: s?.rest ?? false,
        });
      }
    }
    return send(route, 200, rows);
  });
  await page.route(`${BACKEND}/rest/v1/rest_days*`, (route) => {
    const client = eq(new URL(route.request().url()), 'client_id');
    return send(
      route,
      200,
      client === ID.ana ? [{ local_date: date(ANA_REST_DAY), created_at: at(ANA_REST_DAY, '07:20') }] : [],
    );
  });
  await page.route(`${BACKEND}/rest/v1/feedback*`, (route) => {
    const client = eq(new URL(route.request().url()), 'client_id');
    return send(
      route,
      200,
      client === ID.ana
        ? ANA_FEELINGS.map((f) => {
            const p = db.practices.find((x) => x.id === f.practiceId);
            return {
              id: f.id,
              mood: f.mood,
              note: f.note === null ? null : pick(f.note, lang),
              created_at: f.created_at,
              completions: {
                scheduled_for: f.day,
                programme_items: {
                  practices: p ? { type: p.type, title_en: p.title_en, title_es: p.title_es } : null,
                },
              },
            };
          })
        : [],
    );
  });
  await page.route(`${BACKEND}/rest/v1/voice_notes*`, (route) => {
    const client = eq(new URL(route.request().url()), 'client_id');
    return send(
      route,
      200,
      db.voice
        .filter((v) => v.client_id === client)
        .map((v) => ({
          id: v.id,
          feedback_id: v.feedback_id,
          duration_sec: v.duration_sec,
          mime_type: v.mime_type,
          heard_by_coach_at: v.heard_by_coach_at,
          created_at: v.created_at,
        })),
    );
  });
  // Messages (DECISIONS 2026-12-30): the thread, a message sent (a reply names its note), read marks.
  await page.route(`${BACKEND}/rest/v1/messages*`, async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const b = postData<{
        client_id: string;
        body: string;
        client_generated_id: string;
        reply_to_voice_note?: number;
        reply_to_reflection?: number;
      }>(route);
      const note = db.voice.find((v) => v.id === b.reply_to_voice_note);
      db.messages.push({
        id: crypto.randomUUID(),
        client_id: b.client_id,
        sender: 'coach',
        body: b.body,
        created_at: pageNow().toISOString(),
        read_at: null,
        client_generated_id: b.client_generated_id,
        reply_to_voice_note: b.reply_to_voice_note ?? null,
        reply_to_reflection: b.reply_to_reflection ?? null,
        note: note ? { mime_type: note.mime_type, created_at: note.created_at } : null,
      });
      return send(route, 201);
    }
    const client = eq(new URL(req.url()), 'client_id');
    return send(
      route,
      200,
      db.messages
        .filter((m) => m.client_id === client)
        .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    );
  });
  await page.route(`${BACKEND}/rest/v1/rpc/mark_messages_read`, async (route) => {
    const b = postData<{ other: string; up_to: string }>(route);
    let n = 0;
    for (const m of db.messages)
      if (m.client_id === b.other && m.sender === 'client' && m.read_at === null && m.created_at <= b.up_to) {
        m.read_at = pageNow().toISOString();
        n += 1;
      }
    await send(route, 200, n);
  });
  // Weekly questions (DECISIONS 2026-12-30): the client's questions, a new one, and the answers.
  await page.route(`${BACKEND}/rest/v1/checkin_questions*`, async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const b = postData<Omit<QuestionRow, 'id'>>(route);
      db.questions.push({ ...b, id: Math.max(0, ...db.questions.map((q) => q.id)) + 1 });
      return send(route, 201);
    }
    const client = eq(new URL(req.url()), 'client_id');
    return send(
      route,
      200,
      db.questions.filter((q) => q.client_id === client),
    );
  });
  await page.route(`${BACKEND}/rest/v1/checkin_answers*`, (route) => {
    const client = eq(new URL(route.request().url()), 'client_id');
    return send(route, 200, client === ID.ana ? checkinAnswers(db.questions, lang) : []);
  });
  await page.route(`${BACKEND}/rest/v1/reflections*`, (route) => {
    const url = new URL(route.request().url());
    const client = eq(url, 'client_id');
    const rows = REFLECTIONS.filter((r) => r.client_id === client);
    // The points' history asks only for the weeks; the page asks for the words too.
    const select = url.searchParams.get('select') ?? '';
    return send(
      route,
      200,
      select.trim() === 'week_start'
        ? rows.map((r) => ({ week_start: r.week_start }))
        : rows.map((r) => ({
            id: r.id,
            week_start: r.week_start,
            mood: r.mood,
            text: pick(r.text, lang),
            updated_at: r.updated_at,
          })),
    );
  });
  // The game settings and the rest-day allowance; the allowance is read with maybeSingle, which
  // asks for one object, not a list.
  await page.route(`${BACKEND}/rest/v1/client_settings*`, (route) => {
    const row = { ...db.game, rest_days_per_week: db.restDays };
    const one = (route.request().headers().accept ?? '').includes('vnd.pgrst.object');
    return send(route, 200, one ? row : [row]);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/set_rest_allowance`, async (route) => {
    db.restDays = postData<{ days: number }>(route).days;
    await send(route, 204);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/set_game_settings`, async (route) => {
    const b = postData<{ mode: string; target: number; pauses: number }>(route);
    db.game = { streak_mode: b.mode, weekly_target: b.target, pause_days: b.pauses };
    await send(route, 204);
  });
  await page.route(`${BACKEND}/rest/v1/screenings*`, (route) => {
    const client = eq(new URL(route.request().url()), 'client_id');
    return send(
      route,
      200,
      SCREENINGS.filter((s) => s.client_id === client).map((s) => ({
        id: s.id,
        based_on_id: s.based_on_id,
        has_injury: s.has_injury,
        has_condition: s.has_condition,
        is_pregnant: s.is_pregnant,
        details: pick(s.details, lang),
        created_at: s.created_at,
      })),
    );
  });
  await page.route(`${BACKEND}/rest/v1/rpc/mark_health_seen`, async (route) => {
    const { client } = postData<{ client: string }>(route);
    const row = rosterRow(client);
    if (row) row.health_updated = false;
    await send(route, 204);
  });

  // Voice notes: heard, and played through a signed URL to a soft tone.
  await page.route(`${BACKEND}/rest/v1/rpc/mark_voice_note_heard`, async (route) => {
    const { note_id } = postData<{ note_id: number }>(route);
    const note = db.voice.find((v) => v.id === note_id);
    if (note && note.heard_by_coach_at === null) {
      note.heard_by_coach_at = pageNow().toISOString();
      const row = rosterRow(note.client_id);
      if (row) row.unheard_voice_notes = Math.max(0, row.unheard_voice_notes - 1);
    }
    await send(route, 204);
  });
  await page.route(`${BACKEND}/functions/v1/voice-note-url`, async (route) => {
    if (route.request().method() === 'OPTIONS') return send(route, 204);
    const { note_id } = postData<{ note_id: number }>(route);
    const note = db.voice.find((v) => v.id === note_id);
    if (!note) return send(route, 403, { error: 'not_allowed' });
    const video = note.mime_type.startsWith('video/');
    await send(route, 200, {
      path: video
        ? `/storage/v1/object/sign/video-notes/${note.client_id}/${String(note.id)}.webm?token=demo`
        : `/storage/v1/object/sign/voice-notes/${note.client_id}/${String(note.id)}.m4a?token=demo`,
      expires_in: 600,
    });
  });
  const clip = videoNote();
  await page.route(`${BACKEND}/storage/v1/object/sign/video-notes/**`, (route) =>
    route.fulfill({ status: 200, headers: CORS, contentType: 'video/webm', body: clip }),
  );
  // Profile photos, downloaded with the coach's own session.
  const photos = new Map(
    Object.values(PHOTOS).map((p, i) => [p.file, photo(String(i), p.tints[0], p.tints[1], p.tints[2])]),
  );
  await page.route(`${BACKEND}/storage/v1/object/profile-photos/**`, (route) => {
    const path = decodeURIComponent(
      new URL(route.request().url()).pathname.replace('/storage/v1/object/profile-photos/', ''),
    );
    const body = photos.get(path);
    return body
      ? route.fulfill({ status: 200, headers: CORS, contentType: 'image/jpeg', body })
      : send(route, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
  });
  const tone = softTone(24);
  await page.route(`${BACKEND}/storage/v1/object/sign/voice-notes/**`, (route) =>
    route.fulfill({
      status: 200,
      headers: { ...CORS, 'accept-ranges': 'none' },
      contentType: 'audio/wav',
      body: tone,
    }),
  );

  // Private notes.
  await page.route(`${BACKEND}/rest/v1/coach_notes*`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'POST') {
      const body = postData<{ client_id: string; client_generated_id: string; body: string }>(route);
      if (db.notes.some((n) => n.client_generated_id === body.client_generated_id))
        return send(route, 409, { code: '23505', message: 'duplicate key value' });
      const now = pageNow().toISOString();
      db.notes.push({
        id: Math.max(0, ...db.notes.map((n) => n.id)) + 1,
        client_id: body.client_id,
        client_generated_id: body.client_generated_id,
        body: body.body,
        created_at: now,
        updated_at: now,
      });
      return send(route, 201);
    }
    if (req.method() === 'DELETE') {
      const id = eq(url, 'id') ?? '';
      const before = db.notes.length;
      db.notes = db.notes.filter((n) => String(n.id) !== id);
      return counted(route, before - db.notes.length);
    }
    const client = eq(url, 'client_id');
    return send(
      route,
      200,
      db.notes
        .filter((n) => n.client_id === client)
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
        .map((n) => ({
          id: n.id,
          client_id: n.client_id,
          body: n.body,
          created_at: n.created_at,
          updated_at: n.updated_at,
        })),
    );
  });

  // --- Programmes -------------------------------------------------------------------------------
  await page.route(`${BACKEND}/rest/v1/programmes*`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const id = eq(url, 'id');
    if (req.method() === 'GET') {
      if (id !== undefined)
        return send(
          route,
          200,
          db.programmes.filter((p) => p.id === id).map((p) => ({ id: p.id })),
        );
      const client = eq(url, 'client_id');
      const noDrafts = url.searchParams.get('status') === 'neq.draft';
      return send(
        route,
        200,
        db.programmes
          .filter((p) => p.client_id === client && !(noDrafts && p.status === 'draft'))
          .sort((a, b) => a.starts_on.localeCompare(b.starts_on))
          .map((p) => ({
            id: p.id,
            title: p.title,
            starts_on: p.starts_on,
            ends_on: p.ends_on,
            status: p.status,
            programme_items: itemsOf(p.id),
          })),
      );
    }
    if (req.method() === 'POST') {
      const made = postData<Omit<ProgrammeRow, 'status'>>(route);
      if (db.programmes.some((p) => p.id === made.id))
        return send(route, 409, { code: '23505', message: 'duplicate key value' });
      db.programmes.push({
        id: made.id,
        client_id: made.client_id,
        title: made.title,
        starts_on: made.starts_on,
        ends_on: made.ends_on,
        status: 'draft',
      });
      return send(route, 201);
    }
    if (req.method() === 'PATCH') {
      const target = db.programmes.find((p) => p.id === id);
      if (target) Object.assign(target, postData<Partial<ProgrammeRow>>(route));
      return counted(route, target ? 1 : 0);
    }
    const before = db.programmes.length;
    db.programmes = db.programmes.filter((p) => p.id !== id || p.status !== 'draft');
    db.items = db.items.filter((i) => db.programmes.some((p) => p.id === i.programme_id));
    return counted(route, before - db.programmes.length);
  });
  await page.route(`${BACKEND}/rest/v1/programme_items*`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const id = eq(url, 'id');
    if (req.method() === 'GET')
      return send(
        route,
        200,
        db.items.filter((i) => i.id === id).map((i) => ({ id: i.id })),
      );
    if (req.method() === 'POST') {
      const made = postData<Partial<ItemRow> & { id: string; programme_id: string; practice_id: string }>(
        route,
      );
      if (db.items.some((i) => i.id === made.id))
        return send(route, 409, { code: '23505', message: 'duplicate key value' });
      db.items.push({ ...item(made.id, made.programme_id, made.practice_id, 0), ...made });
      refreshAna();
      await send(route, 201);
      pulseSoon();
      return;
    }
    const target = db.items.find((i) => i.id === id);
    if (target) Object.assign(target, postData<Partial<ItemRow>>(route));
    return counted(route, target ? 1 : 0);
  });
  const started = (i: ItemRow) =>
    db.programmes.find((p) => p.id === i.programme_id)?.status !== 'draft' && i.valid_from <= DEMO_TODAY;
  await page.route(`${BACKEND}/rest/v1/rpc/revise_programme_item`, async (route) => {
    const a = postData<{
      item: string;
      new_id: string;
      practice: string;
      cadence: string;
      days_of_week: number[] | null;
      times_per_week: number | null;
      time_of_day: string;
      amount_en?: string;
      amount_es?: string;
    }>(route);
    const old = db.items.find((i) => i.id === a.item);
    if (!old) return send(route, 403, { code: '42501', message: 'not allowed' });
    const values: Partial<ItemRow> = {
      practice_id: a.practice,
      cadence: a.cadence,
      days_of_week: a.days_of_week,
      times_per_week: a.times_per_week,
      time_of_day: a.time_of_day,
      ...(a.amount_en !== undefined ? { amount_en: a.amount_en, amount_es: a.amount_es ?? a.amount_en } : {}),
    };
    let result = old.id;
    if (db.items.some((i) => i.id === a.new_id)) result = a.new_id;
    else if (!started(old)) Object.assign(old, values);
    else {
      // Started: a new version from tomorrow, joined to the one it replaces.
      db.items.push({ ...old, ...values, id: a.new_id, valid_from: NEXT, valid_to: old.valid_to });
      old.valid_to = NEXT;
      result = a.new_id;
    }
    refreshAna();
    await send(route, 200, result);
    pulseSoon();
  });
  await page.route(`${BACKEND}/rest/v1/rpc/end_programme_item`, async (route) => {
    const { item: id } = postData<{ item: string }>(route);
    const old = db.items.find((i) => i.id === id);
    if (!old) return send(route, 403, { code: '42501', message: 'not allowed' });
    if (!started(old)) db.items = db.items.filter((i) => i.id !== id);
    else if (old.valid_to === null || old.valid_to > NEXT) old.valid_to = NEXT;
    refreshAna();
    await send(route, 204);
    pulseSoon();
  });
  await page.route(`${BACKEND}/rest/v1/rpc/start_programme`, async (route) => {
    const { programme } = postData<{ programme: string }>(route);
    const draft = db.programmes.find((p) => p.id === programme);
    if (draft?.status === 'draft') {
      for (const p of db.programmes)
        if (p.client_id === draft.client_id && p.status === 'active') p.status = 'ended';
      draft.status = 'active';
    }
    await send(route, 204);
    pulseSoon();
  });
  await page.route(`${BACKEND}/rest/v1/rpc/supplement_days`, (route) => {
    const { client, from_date, to_date } = postData<{ client: string; from_date: string; to_date: string }>(
      route,
    );
    const rows: Record<string, unknown>[] = [];
    for (let o = offsetOf(from_date); o <= offsetOf(to_date); o++) {
      const day = date(o);
      for (const i of db.items) {
        const p = db.practices.find((x) => x.id === i.practice_id);
        const programme = db.programmes.find((x) => x.id === i.programme_id);
        if (programme?.client_id !== client || p?.type !== 'supplement' || !isDue(i, db.programmes, day))
          continue;
        rows.push({
          day,
          item_id: i.id,
          practice_id: p.id,
          title_en: p.title_en,
          title_es: p.title_es,
          note_en: p.instructions_en,
          note_es: p.instructions_es,
          amount_en: i.amount_en ?? p.amount_en ?? '',
          amount_es: i.amount_es ?? p.amount_es ?? '',
          time_of_day: i.time_of_day,
          // Taken every evening but one; today's dose is still to come.
          taken: o < 0 && o !== -5,
        });
      }
    }
    return send(route, 200, rows);
  });

  // --- The library ------------------------------------------------------------------------------
  const practiceRow = (p: PracticeRow) => ({
    ...p,
    programme_items: db.items
      .filter((i) => i.practice_id === p.id)
      .map((i) => ({
        id: i.id,
        programmes: { status: db.programmes.find((x) => x.id === i.programme_id)?.status ?? 'draft' },
      })),
  });
  await page.route(`${BACKEND}/rest/v1/practices*`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const id = eq(url, 'id');
    if (req.method() === 'GET') {
      if (id !== undefined)
        return send(
          route,
          200,
          db.practices.filter((p) => p.id === id).map((p) => ({ id: p.id })),
        );
      const type = eq(url, 'type');
      return send(
        route,
        200,
        db.practices
          .filter((p) => type === undefined || p.type === type)
          .sort((a, b) => a.title_en.localeCompare(b.title_en))
          .map(practiceRow),
      );
    }
    if (req.method() === 'POST') {
      const made = postData<Partial<PracticeRow> & { id: string; type: string }>(route);
      if (db.practices.some((p) => p.id === made.id))
        return send(route, 409, { code: '23505', message: 'duplicate key value' });
      db.practices.push({ ...practice(made.id, made.type, '', '', 10), ...made });
      return send(route, 201);
    }
    if (req.method() === 'PATCH') {
      const target = db.practices.find((p) => p.id === id);
      if (target) Object.assign(target, postData<Partial<PracticeRow>>(route));
      return counted(route, target ? 1 : 0);
    }
    const before = db.practices.length;
    db.practices = db.practices.filter((p) => p.id !== id || db.items.some((i) => i.practice_id === p.id));
    return counted(route, before - db.practices.length);
  });

  // A practice's recording and demo video: uploaded, then named by the practice; listened to or
  // watched through a short-lived link.
  const MiB = 1024 * 1024;
  const files = new Map<string, Buffer>();
  for (const bucket of ['practice-audio', 'practice-video'] as const) {
    await page.route(`${BACKEND}/storage/v1/object/${bucket}/**`, async (route) => {
      const req = route.request();
      const path = decodeURIComponent(
        new URL(req.url()).pathname.replace(`/storage/v1/object/${bucket}/`, ''),
      );
      if (req.method() === 'POST' || req.method() === 'PUT') {
        files.set(`${bucket}/${path}`, req.postDataBuffer() ?? Buffer.alloc(0));
        return send(route, 200, { Key: `${bucket}/${path}`, Id: path });
      }
      return send(route, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
    });
    await page.route(`${BACKEND}/storage/v1/object/${bucket}`, (route) =>
      // Removing old files (a DELETE with their names).
      send(route, 200, []),
    );
    await page.route(`${BACKEND}/storage/v1/object/sign/${bucket}/**`, async (route) => {
      const req = route.request();
      const file = new URL(req.url()).pathname.replace(`/storage/v1/object/sign/${bucket}/`, '');
      if (req.method() === 'POST')
        return send(route, 200, { signedURL: `/object/sign/${bucket}/${file}?token=demo` });
      return route.fulfill({
        status: 200,
        headers: CORS,
        contentType: bucket === 'practice-audio' ? 'audio/mpeg' : 'video/mp4',
        body: readFileSync(bucket === 'practice-audio' ? demoRecording() : demoClip()),
      });
    });
  }
  const videoBytes = () =>
    [...files.entries()]
      .filter(([k]) => k.startsWith('practice-video/'))
      .reduce((n, [, b]) => n + b.length, 0);
  await page.route(`${BACKEND}/rest/v1/rpc/practice_video_space*`, (route) =>
    send(route, 200, {
      used_bytes: 38 * MiB + videoBytes(),
      cap_bytes: 500 * MiB,
      all_used_bytes: 64 * MiB + videoBytes(),
      all_cap_bytes: 850 * MiB,
    }),
  );

  // --- Email updates (DECISIONS 2026-12-29) --------------------------------------------------------
  await page.route(`${BACKEND}/rest/v1/rpc/coach_email_settings*`, (route) => send(route, 200, db.email));
  await page.route(`${BACKEND}/rest/v1/rpc/set_coach_email_settings*`, async (route) => {
    const b = postData<{
      daily_digest: boolean;
      digest_time: string;
      on_first_signin: boolean;
      on_setup_done: boolean;
    }>(route);
    db.email = { ...db.email, ...b, digest_time: `${b.digest_time}:00` };
    await send(route, 204);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/set_coach_message_alerts*`, async (route) => {
    db.email = { ...db.email, on_message: postData<{ on_message: boolean }>(route).on_message };
    await send(route, 204);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/confirm_coach_email*`, async (route) => {
    if (db.email.pending_address === null) return send(route, 200, 'none');
    db.email = {
      ...db.email,
      address: db.email.pending_address,
      pending_address: null,
      code_expires_at: null,
    };
    await send(route, 200, 'confirmed');
  });
  await page.route(`${BACKEND}/functions/v1/coach-notify`, async (route) => {
    if (route.request().method() === 'OPTIONS') return send(route, 204);
    const body = postData<{ action: 'code'; address: string } | { action: 'test' }>(route);
    if (body.action === 'code') {
      if (body.address === db.email.address) return send(route, 200, { result: 'confirmed' });
      db.email = {
        ...db.email,
        pending_address: body.address,
        code_expires_at: new Date(pageNow().getTime() + 15 * 60_000).toISOString(),
      };
    }
    await send(route, 200, { result: 'sent' });
  });

  // --- Bookings ---------------------------------------------------------------------------------
  await page.route(`${BACKEND}/rest/v1/rpc/coach_booking_link*`, (route) =>
    send(route, 200, [
      { booking_url: db.bookingUrl, connected: db.bookingUrl !== null, saved_at: at(-40, '10:00') },
    ]),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/set_booking_link*`, async (route) => {
    const { url } = postData<{ url: string }>(route);
    db.bookingUrl = url === '' ? null : url.toLowerCase();
    await send(route, 200, db.bookingUrl);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/calendly_unmatched_bookings*`, (route) =>
    send(route, 200, [
      {
        name: 'Jordan Blake',
        email: 'jordan@example.com',
        starts_at: at(1, '16:00'),
        ends_at: at(1, '16:50'),
        cancelled: false,
      },
      {
        name: 'Noor Haddad',
        email: 'noor@example.com',
        starts_at: at(5, '12:30'),
        ends_at: at(5, '13:20'),
        cancelled: false,
      },
      {
        name: 'Elena Petrova',
        email: 'elena@example.com',
        starts_at: at(7, '18:00'),
        ends_at: at(7, '18:50'),
        cancelled: true,
      },
    ]),
  );

  // --- Usage ------------------------------------------------------------------------------------
  const MB = 1024 * 1024;
  await page.route(`${BACKEND}/rest/v1/rpc/usage_summary*`, (route) =>
    send(route, 200, {
      database_bytes: 18 * MB,
      storage_bytes: 64 * MB + videoBytes(),
      emails_today: 2,
      emails_month: 17,
      calls_today: 42,
      calls_month: 1186,
      counted_since: '2026-12-01',
    }),
  );
  // This month's downloads: the recordings, demo videos and notes the app's links handed out.
  await page.route(`${BACKEND}/rest/v1/rpc/download_summary*`, (route) =>
    send(route, 200, { downloads_month: 412 * MB, files_month: 57, counted_since: '2026-12-01' }),
  );

  // CORS preflights for anything above (registered last, so it is asked first).
  await page.route(`${BACKEND}/**`, (route) =>
    route.request().method() === 'OPTIONS' ? send(route, 204) : route.fallback(),
  );
}
