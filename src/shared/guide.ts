import { toVideoPath } from './demoVideo';

/**
 * Guided practices (DECISIONS 2026-12-26): what a practice carries beyond its words, and the pure
 * arithmetic of its timers. The database checks each shape; `toGuide` checks again, so a row from
 * a newer database (or a device's saved copy) can never break a screen.
 */

export type BreathPattern = readonly [inhale: number, holdIn: number, exhale: number, holdOut: number];
export type TimerKind = 'countdown' | 'breath';

export interface Study {
  title: string;
  url: string;
}

export type Daypart = 'day' | 'night';

export interface Guide {
  illustration: string | null;
  /** When it suits best: the day, the night, or (null) any time. */
  daypart: Daypart | null;
  timer: TimerKind | null;
  breath: BreathPattern | null;
  benefits_en: string;
  benefits_es: string;
  research: Study[];
  audio_path: string | null;
  /** A demo video in the practice-video bucket (DECISIONS 2026-12-29), or null. */
  video_path: string | null;
}

/** The columns a guide is read from (`practices`). */
export const GUIDE_COLUMNS =
  'id, illustration, daypart, timer, breath_pattern, benefits_en, benefits_es, research, audio_path, video_path' as const;

const MAX_COUNT = 20;
const AUDIO = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(mp3|m4a)$/;
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function count(value: unknown, least: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= least && value <= MAX_COUNT
    ? value
    : null;
}

/** A breath pattern as the database allows it (in and out ≥ 1 s, holds ≥ 0, all ≤ 20), or null. */
export function toPattern(value: unknown): BreathPattern | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const [a, b, c, d] = [count(value[0], 1), count(value[1], 0), count(value[2], 1), count(value[3], 0)];
  return a === null || b === null || c === null || d === null ? null : [a, b, c, d];
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

/** A study is shown only with a title and an https link. */
function toStudy(value: unknown): Study | null {
  if (!value || typeof value !== 'object') return null;
  const { title, url } = value as Record<string, unknown>;
  if (typeof title !== 'string' || !title.trim() || typeof url !== 'string') return null;
  return /^https:\/\/\S+$/.test(url) ? { title: title.trim().slice(0, 300), url } : null;
}

/** A practice row's guide, keeping only what the app can use safely. */
export function toGuide(row: Record<string, unknown>): Guide {
  const timer = row.timer === 'countdown' || row.timer === 'breath' ? row.timer : null;
  const breath = timer === 'breath' ? toPattern(row.breath_pattern) : null;
  const illustration =
    typeof row.illustration === 'string' && row.illustration.length <= 40 && NAME.test(row.illustration)
      ? row.illustration
      : null;
  const audio = typeof row.audio_path === 'string' && AUDIO.test(row.audio_path) ? row.audio_path : null;
  return {
    illustration,
    daypart: row.daypart === 'day' || row.daypart === 'night' ? row.daypart : null,
    // A pacer without a usable pattern is no pacer.
    timer: timer === 'breath' && !breath ? null : timer,
    breath,
    benefits_en: text(row.benefits_en, 1500),
    benefits_es: text(row.benefits_es, 1500),
    research: (Array.isArray(row.research) ? row.research : [])
      .map(toStudy)
      .filter((s): s is Study => s !== null)
      .slice(0, 8),
    audio_path: audio,
    video_path: toVideoPath(row.video_path),
  };
}

/** Something to start: a timer or a recording (the card shows Start). */
export function isGuided(guide: Guide | undefined, minutes: number | null): boolean {
  if (!guide) return false;
  if (guide.audio_path) return true;
  if (guide.timer === 'breath') return true;
  return guide.timer === 'countdown' && minutes !== null && minutes > 0;
}

export type Phase = 'in' | 'holdIn' | 'out' | 'holdOut';
const PHASES: readonly Phase[] = ['in', 'holdIn', 'out', 'holdOut'];

export interface BreathMoment {
  phase: Phase;
  /** Whole seconds left in this phase, counting down to 1. */
  left: number;
  /** How far through this phase, 0 to 1. */
  progress: number;
  /** Breaths finished so far. */
  breaths: number;
}

/** Seconds in one breath (in, holds and out). */
export function breathLength(p: BreathPattern): number {
  return p[0] + p[1] + p[2] + p[3];
}

/** Where a pacer is `elapsedMs` after it started. Holds of 0 are skipped. */
export function breathAt(p: BreathPattern, elapsedMs: number): BreathMoment {
  const cycleMs = breathLength(p) * 1000;
  const t = Math.max(0, elapsedMs);
  const breaths = Math.floor(t / cycleMs);
  let within = t - breaths * cycleMs;
  for (const [i, phase] of PHASES.entries()) {
    const ms = p[i as 0 | 1 | 2 | 3] * 1000;
    if (ms === 0) continue;
    if (within < ms) {
      return { phase, left: Math.ceil((ms - within) / 1000), progress: within / ms, breaths };
    }
    within -= ms;
  }
  // Unreachable for a valid pattern (in and out are at least a second); the start of the next breath.
  return { phase: 'in', left: p[0], progress: 0, breaths: breaths + 1 };
}

/** Whole breaths that fit in `minutes` (at least one). */
export function breathsIn(p: BreathPattern, minutes: number): number {
  return Math.max(1, Math.floor((minutes * 60) / breathLength(p)));
}

/** A countdown `elapsedMs` into `totalSec`: seconds left (rounded up) and whether it has ended. */
export function countdownAt(totalSec: number, elapsedMs: number): { left: number; done: boolean } {
  const left = Math.max(0, Math.ceil(totalSec - Math.max(0, elapsedMs) / 1000));
  return { left, done: left === 0 };
}

/** 125 → "2:05"; 3600 → "60:00". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** When the coach planned a practice for, as Today stores it. */
export type Slot = 'morning' | 'afternoon' | 'evening' | 'anytime';

/**
 * Whether Today's card says the time the coach planned a practice for, beside its day or night
 * (DECISIONS 2026-12-26): not when it only says the same again (a night practice in the evening, a
 * day practice in the morning or afternoon, or any time at all), so the card says it once.
 */
export function plannedTimeShown(daypart: Daypart | null, slot: Slot): boolean {
  if (daypart === null) return true;
  if (slot === 'anytime') return false;
  return daypart === 'day' ? slot === 'evening' : slot !== 'evening';
}
