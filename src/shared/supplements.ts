// Supplements (DECISIONS 2026-12-23): what the coach recommends taking on waking, with food or
// before bed. A supplement is ticked like a practice (the same queued `tick` / `untick` writes) but
// never counts as one: it is not in the orbit, the week's rings, points or streaks. Pure, so the
// screens only render. The rows come from `supplement_days` (supabase/migrations/
// 20270118000000_supplements.sql).
import { tickView, type QueuedWrite } from './queue';
import type { LocalDate } from './time';

/** When in the day, in the day's order (the same order as supplement_days). */
export const SUPPLEMENT_TIMES = [
  'on_waking',
  'morning',
  'with_food',
  'afternoon',
  'evening',
  'before_bed',
  'anytime',
] as const;
export type SupplementTime = (typeof SUPPLEMENT_TIMES)[number];

export const isSupplementTime = (v: string): v is SupplementTime =>
  (SUPPLEMENT_TIMES as readonly string[]).includes(v);

/** How often: the practice cadences that make sense for taking something (never "n a week"). */
export const SUPPLEMENT_CADENCES = ['daily', 'weekdays', 'specific_days'] as const;
export type SupplementCadence = (typeof SUPPLEMENT_CADENCES)[number];

/** The longest amount the database takes (practices.amount_en/_es, programme_items.amount_en/_es). */
export const AMOUNT_MAX = 60;

/** One row of `supplement_days`, as PostgREST returns it. */
export interface SupplementDay {
  day: LocalDate;
  item_id: string;
  practice_id: string;
  title_en: string;
  title_es: string;
  note_en: string | null;
  note_es: string | null;
  amount_en: string;
  amount_es: string;
  time_of_day: SupplementTime;
  /**
   * Null when the reader may not know: a coach without consent, or a day logging was closed all day
   * (consent withdrawn), which is never "not taken".
   */
  taken: boolean | null;
}

const amountOf = (r: SupplementDay, es: boolean) => (es ? r.amount_es : r.amount_en);

export interface SupplementRow {
  row: SupplementDay;
  title: string;
  amount: string;
  note: string | null;
  taken: boolean;
  /** A write for it is waiting on this device. */
  queued: boolean;
}

/** Today's supplements with this device's waiting writes on top, in the client's language. */
export function supplementsView(
  rows: readonly SupplementDay[],
  queue: readonly QueuedWrite[],
  day: LocalDate,
  language: string,
): SupplementRow[] {
  const es = language.startsWith('es');
  return rows
    .filter((r) => r.day === day)
    .map((row) => {
      const view = tickView(row.taken ? 'done' : null, queue, row.item_id, day);
      const note = (es ? row.note_es : row.note_en)?.trim() ?? '';
      return {
        row,
        title: es ? row.title_es : row.title_en,
        amount: amountOf(row, es),
        note: note === '' ? null : note,
        taken: view.status !== null,
        queued: view.queued,
      };
    });
}

/**
 * Puts a tick the server just accepted into cached rows, so a row never flips back while the
 * refetch runs (as applySent does for practices).
 */
export function applySupplementSent(rows: readonly SupplementDay[], write: QueuedWrite): SupplementDay[] {
  if (write.kind !== 'tick' && write.kind !== 'untick') return [...rows];
  return rows.map((r) =>
    r.item_id === write.itemId && r.day === write.day ? { ...r, taken: write.kind === 'tick' } : r,
  );
}

/** A supplement on one day of the week: not due, taken, not taken (yet), or still to come. */
export type SupplementCell = 'none' | 'taken' | 'open' | 'ahead';

export interface SupplementWeekRow {
  practiceId: string;
  title: string;
  amount: string;
  time: SupplementTime;
  /** Monday first. */
  cells: SupplementCell[];
  /**
   * Days it was taken this week so far, of the days it was due: the days before today, and today
   * once it is taken (today still to take is not a day missed).
   */
  taken: number;
  due: number;
}

/**
 * One row per supplement for the seven days (`days`, Monday first), with the waiting writes on top.
 * A supplement whose amount or time changed mid-week keeps one row (its latest amount and time).
 * `due` counts the days before today, and today once taken. A day logging was closed (taken null)
 * gets no mark and isn't counted: it was never the client's to tick.
 */
export function supplementWeek(
  rows: readonly SupplementDay[],
  queue: readonly QueuedWrite[],
  days: readonly LocalDate[],
  today: LocalDate,
  language: string,
): SupplementWeekRow[] {
  const es = language.startsWith('es');
  const byPractice = new Map<string, SupplementWeekRow>();
  for (const r of rows) {
    const index = days.indexOf(r.day);
    if (index < 0) continue;
    let row = byPractice.get(r.practice_id);
    if (!row) {
      row = {
        practiceId: r.practice_id,
        title: es ? r.title_es : r.title_en,
        amount: amountOf(r, es),
        time: r.time_of_day,
        cells: days.map(() => 'none'),
        taken: 0,
        due: 0,
      };
      byPractice.set(r.practice_id, row);
    }
    row.amount = amountOf(r, es);
    row.time = r.time_of_day;
    if (r.taken === null && r.day <= today) continue;
    const taken = tickView(r.taken ? 'done' : null, queue, r.item_id, r.day).status !== null;
    const cell: SupplementCell = r.day > today ? 'ahead' : taken ? 'taken' : 'open';
    // Two versions on one day can't happen (versions never overlap); taken wins regardless.
    if (row.cells[index] !== 'taken') row.cells[index] = cell;
  }
  for (const row of byPractice.values()) {
    row.due = row.cells.filter((c, i) => c === 'taken' || (c === 'open' && (days[i] ?? '') < today)).length;
    row.taken = row.cells.filter((c) => c === 'taken').length;
  }
  const order = (r: SupplementWeekRow) => SUPPLEMENT_TIMES.indexOf(r.time);
  return [...byPractice.values()].sort((a, b) => order(a) - order(b) || a.title.localeCompare(b.title));
}

export interface Adherence {
  practiceId: string;
  title: string;
  amount: string;
  time: SupplementTime;
  /** Days taken; null when the reader may know no day (no consent), never a false zero. */
  taken: number | null;
  /** Days it was due: those before today it may know about, and today once taken. */
  due: number;
}

/**
 * The coach's adherence for each supplement over a range: days taken of the days due. Today counts
 * once taken (still to take isn't missed); a day it may not know about (taken null: no consent, or
 * logging closed that day) counts neither way.
 */
export function adherence(rows: readonly SupplementDay[], today: LocalDate, language: string): Adherence[] {
  const es = language.startsWith('es');
  const map = new Map<string, Adherence>();
  for (const r of rows) {
    if (r.day > today) continue;
    const a = map.get(r.practice_id) ?? {
      practiceId: r.practice_id,
      title: es ? r.title_es : r.title_en,
      amount: amountOf(r, es),
      time: r.time_of_day,
      taken: null,
      due: 0,
    };
    map.set(r.practice_id, a);
    a.amount = amountOf(r, es);
    a.time = r.time_of_day;
    if (r.taken === null) continue;
    a.taken ??= 0;
    if (r.taken) a.taken += 1;
    if (r.taken || r.day < today) a.due += 1;
  }
  const order = (t: SupplementTime) => SUPPLEMENT_TIMES.indexOf(t);
  return [...map.values()].sort((a, b) => order(a.time) - order(b.time) || a.title.localeCompare(b.title));
}

// --- The coach's side: a supplement in the library, and one in a client's programme. ----------

const length = (s: string) => Array.from(s).length;

/** What the library's supplement form edits. The note is the coach's word on how to take it. */
export type SupplementDraft = {
  titleEn: string;
  titleEs: string;
  amountEn: string;
  amountEs: string;
  noteEn: string;
  noteEs: string;
};
export type SupplementField = keyof SupplementDraft;
export type SupplementError = 'required' | 'tooLong';

/** The columns a library save writes (a supplement is a practice with no length and an amount). */
export type SupplementRowOut = {
  type: 'supplement';
  title_en: string;
  title_es: string;
  amount_en: string;
  amount_es: string;
  instructions_en: string;
  instructions_es: string;
  duration_min: null;
  media_url: null;
};

export function emptySupplement(): SupplementDraft {
  return { titleEn: '', titleEs: '', amountEn: '', amountEs: '', noteEn: '', noteEs: '' };
}

/** What is wrong with the draft, field by field (the table's checks); empty when it can be sent. */
export function checkSupplement(d: SupplementDraft): Partial<Record<SupplementField, SupplementError>> {
  const errors: Partial<Record<SupplementField, SupplementError>> = {};
  const limits: [SupplementField, number, boolean][] = [
    ['titleEn', 120, true],
    ['titleEs', 120, true],
    ['amountEn', AMOUNT_MAX, true],
    ['amountEs', AMOUNT_MAX, true],
    ['noteEn', 4000, false],
    ['noteEs', 4000, false],
  ];
  for (const [field, max, required] of limits) {
    const value = d[field].trim();
    if (required && value === '') errors[field] = 'required';
    else if (length(value) > max) errors[field] = 'tooLong';
  }
  return errors;
}

export function supplementRowOf(d: SupplementDraft): SupplementRowOut {
  return {
    type: 'supplement',
    title_en: d.titleEn.trim(),
    title_es: d.titleEs.trim(),
    amount_en: d.amountEn.trim(),
    amount_es: d.amountEs.trim(),
    instructions_en: d.noteEn.trim(),
    instructions_es: d.noteEs.trim(),
    duration_min: null,
    media_url: null,
  };
}

/** What the programme's supplement form edits: which one, how much, how often and when. */
export type SupplementItemDraft = {
  practiceId: string;
  amountEn: string;
  amountEs: string;
  cadence: SupplementCadence;
  /** ISO weekdays, 1 = Monday; kept while another cadence is chosen. */
  days: readonly number[];
  time: SupplementTime;
};
export type SupplementItemField = 'practice' | 'amountEn' | 'amountEs' | 'days';

/** The columns a programme save writes for a supplement. */
export type SupplementItemRow = {
  practice_id: string;
  cadence: SupplementCadence;
  days_of_week: number[] | null;
  times_per_week: null;
  time_of_day: SupplementTime;
  amount_en: string;
  amount_es: string;
};

export function checkSupplementItem(
  d: SupplementItemDraft,
): Partial<Record<SupplementItemField, SupplementError>> {
  const errors: Partial<Record<SupplementItemField, SupplementError>> = {};
  if (d.practiceId === '') errors.practice = 'required';
  for (const field of ['amountEn', 'amountEs'] as const) {
    const amount = d[field].trim();
    if (amount === '') errors[field] = 'required';
    else if (length(amount) > AMOUNT_MAX) errors[field] = 'tooLong';
  }
  if (d.cadence === 'specific_days' && !d.days.some((n) => Number.isInteger(n) && n >= 1 && n <= 7))
    errors.days = 'required';
  return errors;
}

export function supplementItemRowOf(d: SupplementItemDraft): SupplementItemRow {
  return {
    practice_id: d.practiceId,
    cadence: d.cadence,
    days_of_week:
      d.cadence === 'specific_days'
        ? [...new Set(d.days.filter((n) => Number.isInteger(n) && n >= 1 && n <= 7))].sort((a, b) => a - b)
        : null,
    times_per_week: null,
    time_of_day: d.time,
    amount_en: d.amountEn.trim(),
    amount_es: d.amountEs.trim(),
  };
}

/** Whether two drafts would save the same row. */
export function sameSupplementItem(a: SupplementItemDraft, b: SupplementItemDraft): boolean {
  return JSON.stringify(supplementItemRowOf(a)) === JSON.stringify(supplementItemRowOf(b));
}
