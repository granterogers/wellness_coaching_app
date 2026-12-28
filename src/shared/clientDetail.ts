// What the coach's client detail shows (brief §10): a heatmap of the last twelve weeks, the feeling
// line with programme changes marked, completion per practice, and a feed of what the client sent.
// Pure, so the page only renders; the data comes through the coach's RLS (consent, link window).
//
// A partly done practice counts as practised: in the days practised and in each practice's figures.
// The heatmap's shade alone counts it as half, so a day where everything was fully done stands out.
import type { PracticeType } from './practice';
import type { WeekItem } from './week';
import { addDays, isoWeekStart, localDateIn, type LocalDate } from './time';

/** Weeks the heatmap and feeling line cover, ending with the client's current week. */
export const DETAIL_WEEKS = 12;
/** Days the completion-per-practice figures cover. */
export const RATE_DAYS = 28;
/** week_items answers at most 31 days at a time; the window is read in pieces of this size. */
export const FETCH_DAYS = 28;

/** The first and last day the page reads: Monday twelve weeks back, to the last day it covers. */
export function detailWindow(last: LocalDate): { from: LocalDate; to: LocalDate } {
  return { from: addDays(isoWeekStart(last), -7 * (DETAIL_WEEKS - 1)), to: last };
}

/**
 * The last day the page covers: the client's today, or for an ended link the last local day before
 * it ended (`ended_at` is the moment it ended; nothing recorded after it is the coach's to read).
 */
export function lastDetailDay(today: LocalDate, endedAt: string | null, timeZone: string): LocalDate {
  if (endedAt === null) return today;
  const last = localDateIn(new Date(Date.parse(endedAt) - 1), timeZone);
  return last < today ? last : today;
}

/** The window cut into pieces week_items accepts, oldest first. */
export function fetchRanges(from: LocalDate, to: LocalDate): { from: LocalDate; to: LocalDate }[] {
  const ranges: { from: LocalDate; to: LocalDate }[] = [];
  for (let start = from; start <= to; start = addDays(start, FETCH_DAYS)) {
    const end = addDays(start, FETCH_DAYS - 1);
    ranges.push({ from: start, to: end < to ? end : to });
  }
  return ranges;
}

/** A day of the heatmap. Missed practice is never a mark of its own: just not lit. */
export interface HeatDay {
  day: LocalDate;
  kind: 'future' | 'rest' | 'free' | 'due';
  due: number;
  done: number;
  partial: number;
  /** 0 (nothing done) to 3 (everything due done); only for `due` days. */
  level: 0 | 1 | 2 | 3;
}

/** Twelve weeks, oldest first; each week Monday first. */
export type Heatmap = HeatDay[][];

function levelOf(done: number, partial: number, due: number): HeatDay['level'] {
  const share = (done + partial / 2) / due;
  if (share <= 0) return 0;
  if (share >= 1) return 3;
  return share < 0.5 ? 1 : 2;
}

export function heatmap(
  items: readonly WeekItem[],
  restDays: readonly LocalDate[],
  today: LocalDate,
): Heatmap {
  const { from } = detailWindow(today);
  const rests = new Set<string>(restDays);
  const byDay = new Map<string, { due: number; done: number; partial: number; rest: boolean }>();
  for (const item of items) {
    const d = byDay.get(item.day) ?? { due: 0, done: 0, partial: 0, rest: false };
    d.due += 1;
    if (item.status === 'done') d.done += 1;
    if (item.status === 'partial') d.partial += 1;
    d.rest ||= item.rest_day;
    byDay.set(item.day, d);
  }
  return Array.from({ length: DETAIL_WEEKS }, (_, w) =>
    Array.from({ length: 7 }, (_, i): HeatDay => {
      const day = addDays(from, w * 7 + i);
      const d = byDay.get(day) ?? { due: 0, done: 0, partial: 0, rest: false };
      const base = { day, due: d.due, done: d.done, partial: d.partial, level: 0 as const };
      if (day > today) return { ...base, kind: 'future' };
      if (d.rest || rests.has(day)) return { ...base, kind: 'rest' };
      if (d.due === 0) return { ...base, kind: 'free' };
      return { ...base, kind: 'due', level: levelOf(d.done, d.partial, d.due) };
    }),
  );
}

/** Days with something due (rest days aside) and the days any of it was done, over the heatmap. */
export function heatTotals(map: Heatmap): { practised: number; scheduled: number } {
  let practised = 0;
  let scheduled = 0;
  for (const d of map.flat()) {
    if (d.kind !== 'due') continue;
    scheduled += 1;
    if (d.done + d.partial > 0) practised += 1;
  }
  return { practised, scheduled };
}

export interface PracticeRate {
  practiceId: string;
  type: PracticeType;
  title: string;
  /** Times due over the last 28 days, rest days left out, and how many were done or partly done. */
  due: number;
  done: number;
  partial: number;
  /** Rounded to the nearest whole percent (1 of 6 is 17%); null when nothing was due. */
  percent: number | null;
}

/**
 * Completion per practice over the last 28 days, most-due first, then by title. While the last day
 * is still open (`open`: the client's today, not an ended link's last day), a practice not done yet
 * isn't counted as due that day: it isn't missed until the day is over. Done or partly done, it counts.
 */
export function practiceRates(
  items: readonly WeekItem[],
  restDays: readonly LocalDate[],
  today: LocalDate,
  language: string,
  open = true,
): PracticeRate[] {
  const es = language.startsWith('es');
  const from = addDays(today, -(RATE_DAYS - 1));
  const rests = new Set<string>(restDays);
  const rates = new Map<string, PracticeRate>();
  for (const item of items) {
    if (item.day < from || item.day > today || item.rest_day || rests.has(item.day)) continue;
    if (open && item.day === today && item.status === null) continue;
    let r = rates.get(item.practice_id);
    if (!r) {
      r = {
        practiceId: item.practice_id,
        type: item.type,
        title: es ? item.title_es : item.title_en,
        due: 0,
        done: 0,
        partial: 0,
        percent: null,
      };
      rates.set(item.practice_id, r);
    }
    r.due += 1;
    if (item.status === 'done') r.done += 1;
    if (item.status === 'partial') r.partial += 1;
  }
  const collator = new Intl.Collator(language);
  return [...rates.values()]
    .map((r) => ({ ...r, percent: r.due === 0 ? null : Math.round(((r.done + r.partial) / r.due) * 100) }))
    .sort(
      (a, b) => b.due - a.due || collator.compare(a.title, b.title) || (a.practiceId < b.practiceId ? -1 : 1),
    );
}

/** A programme and its items' dates, for the changes marked on the feeling line. */
export interface ProgrammeSpan {
  id: string;
  title: string;
  startsOn: LocalDate;
  endsOn: LocalDate;
  /** When each of its items started and stopped (versioned items: a change is a new version). */
  items: readonly { validFrom: LocalDate; validTo: LocalDate | null }[];
}

export interface ProgrammeMark {
  programmeId: string;
  day: LocalDate;
  kind: 'start' | 'change' | 'end';
  title: string;
}

/**
 * Programme starts, item changes and ends inside the window, one mark per programme and day
 * (a start or end outranks a change made the same day). An end followed by another programme's
 * start that day or the next is said by the start alone, so a handover is one line. Oldest first.
 */
export function programmeMarks(
  programmes: readonly ProgrammeSpan[],
  from: LocalDate,
  to: LocalDate,
): ProgrammeMark[] {
  const marks = new Map<string, ProgrammeMark>();
  const rank = { change: 0, end: 1, start: 2 };
  const add = (p: ProgrammeSpan, day: LocalDate, kind: ProgrammeMark['kind']) => {
    if (day < from || day > to) return;
    const key = `${p.id}|${day}`;
    const old = marks.get(key);
    if (!old || rank[kind] > rank[old.kind]) marks.set(key, { programmeId: p.id, day, kind, title: p.title });
  };
  for (const p of programmes) {
    add(p, p.startsOn, 'start');
    // An item version starting after the programme began, or one stopping before it ends, is a
    // change. valid_to is the first day it no longer applies, the day its next version starts.
    for (const item of p.items) {
      if (item.validFrom > p.startsOn && item.validFrom <= p.endsOn) add(p, item.validFrom, 'change');
      if (item.validTo !== null && item.validTo > p.startsOn && item.validTo <= p.endsOn)
        add(p, item.validTo, 'change');
    }
    add(p, p.endsOn, 'end');
  }
  const starts = new Set([...marks.values()].filter((m) => m.kind === 'start').map((m) => m.day));
  return [...marks.values()]
    .filter((m) => m.kind !== 'end' || !(starts.has(m.day) || starts.has(addDays(m.day, 1))))
    .sort((a, b) =>
      a.day < b.day
        ? -1
        : a.day > b.day
          ? 1
          : a.title.localeCompare(b.title) || (a.programmeId < b.programmeId ? -1 : 1),
    );
}

/** A feeling given with a tick. */
export interface Feeling {
  id: number;
  /** The day the practice was for (its tick's `scheduled_for`). */
  day: LocalDate;
  mood: number;
  note: string | null;
  createdAt: string;
  practiceType: PracticeType;
  titleEn: string;
  titleEs: string;
}

export interface MoodPoint {
  day: LocalDate;
  /** Average of the day's feelings. */
  mood: number;
  count: number;
}

/** The average feeling per day across the window, oldest first; days without one are left out. */
export function moodSeries(feelings: readonly Feeling[], from: LocalDate, to: LocalDate): MoodPoint[] {
  const byDay = new Map<string, { sum: number; count: number }>();
  for (const f of feelings) {
    if (f.day < from || f.day > to) continue;
    const d = byDay.get(f.day) ?? { sum: 0, count: 0 };
    d.sum += f.mood;
    d.count += 1;
    byDay.set(f.day, d);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, d]) => ({ day: day as LocalDate, mood: d.sum / d.count, count: d.count }));
}

/** Average of the feelings (not of the days) from `from` to `to`, or null with none. */
export function moodAverageOf(points: readonly MoodPoint[], from: LocalDate, to: LocalDate): number | null {
  let sum = 0;
  let count = 0;
  for (const p of points) {
    if (p.day < from || p.day > to) continue;
    sum += p.mood * p.count;
    count += p.count;
  }
  return count === 0 ? null : sum / count;
}

export interface VoiceNote {
  id: number;
  createdAt: string;
  durationSec: number;
  /** As recorded: `audio/mp4` (Safari) or `audio/webm` (most others), maybe with codecs. */
  mimeType: string;
  heard: boolean;
  /** The feeling it was sent with, if any. */
  feedbackId: number | null;
}

export interface WeekReflection {
  id: number;
  weekStart: LocalDate;
  mood: number | null;
  text: string | null;
  updatedAt: string;
}

export type FeedEvent =
  | { kind: 'feeling'; at: string; feeling: Feeling; voice: VoiceNote[] }
  | { kind: 'voice'; at: string; voice: VoiceNote }
  | { kind: 'reflection'; at: string; reflection: WeekReflection }
  | { kind: 'rest'; at: string; day: LocalDate };

export interface FeedDay {
  /** The client's local date of the events. */
  day: LocalDate;
  events: FeedEvent[];
}

/**
 * Everything the client sent, newest first, grouped by the client's local day: feelings (with the
 * voice notes sent with them), voice notes on their own, weekly reflections and rest days.
 */
export function feed(
  input: {
    feelings: readonly Feeling[];
    voiceNotes: readonly VoiceNote[];
    reflections: readonly WeekReflection[];
    restDays: readonly { day: LocalDate; createdAt: string }[];
  },
  timeZone: string,
): FeedDay[] {
  const feelingIds = new Set(input.feelings.map((f) => f.id));
  const attached = new Map<number, VoiceNote[]>();
  const events: FeedEvent[] = [];
  for (const v of input.voiceNotes) {
    if (v.feedbackId !== null && feelingIds.has(v.feedbackId)) {
      attached.set(v.feedbackId, [...(attached.get(v.feedbackId) ?? []), v]);
    } else events.push({ kind: 'voice', at: v.createdAt, voice: v });
  }
  for (const f of input.feelings) {
    const voice = (attached.get(f.id) ?? []).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    events.push({ kind: 'feeling', at: f.createdAt, feeling: f, voice });
  }
  for (const r of input.reflections) events.push({ kind: 'reflection', at: r.updatedAt, reflection: r });
  for (const r of input.restDays) events.push({ kind: 'rest', at: r.createdAt, day: r.day });
  events.sort((a, b) => {
    const t = Date.parse(b.at) - Date.parse(a.at);
    return t !== 0 ? t : a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0;
  });
  const days: FeedDay[] = [];
  for (const e of events) {
    // Grouped by when it was sent, so the feed stays in order; a rest day names the day it is for.
    const day = localDateIn(new Date(e.at), timeZone);
    const last = days.at(-1);
    if (last?.day === day) last.events.push(e);
    else days.push({ day, events: [e] });
  }
  return days;
}
