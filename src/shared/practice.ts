/** The seven practice types (brief §1) and their tints (docs/design-direction.md, tokens.css). */
export const PRACTICE_TYPES = [
  'yoga',
  'meditation',
  'breathwork',
  'mantra',
  'mobility',
  'stretching',
  'strength',
] as const;

export type PracticeType = (typeof PRACTICE_TYPES)[number];

/** Tint index (1–7) per type: one tint each, so types stay distinguishable at a glance. */
export const PRACTICE_TINT: Record<PracticeType, 1 | 2 | 3 | 4 | 5 | 6 | 7> = {
  yoga: 1, // sage
  mantra: 2, // saffron
  mobility: 3, // oat
  breathwork: 4, // mist
  strength: 5, // honey
  stretching: 6, // moss
  meditation: 7, // heather
};

export function isPracticeType(value: string): value is PracticeType {
  return (PRACTICE_TYPES as readonly string[]).includes(value);
}

export const MOODS = [1, 2, 3, 4, 5] as const;
export type Mood = (typeof MOODS)[number];
