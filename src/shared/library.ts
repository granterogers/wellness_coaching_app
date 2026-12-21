import { PRACTICE_TYPES, type PracticeType } from './practice';

/**
 * The coach's practice library (brief §10): what a practice holds, how a draft is checked before
 * it is sent (the same limits as the `practices` table's checks), and how the list is grouped.
 */

export const TITLE_MAX = 120;
export const INSTRUCTIONS_MAX = 4000;
export const MEDIA_URL_MAX = 500;
export const DURATION_MIN = 1;
export const DURATION_MAX = 240;

export type Practice = {
  id: string;
  type: PracticeType;
  titleEn: string;
  titleEs: string;
  instructionsEn: string;
  instructionsEs: string;
  durationMin: number;
  mediaUrl: string | null;
  isTemplate: boolean;
  archivedAt: string | null;
  /** In a programme the client can see (not a draft): its type and length are fixed. */
  inUse: boolean;
  /** In any programme, drafts included: it can be archived but not deleted. */
  used: boolean;
};

/** What the form edits: every field as typed. */
export type PracticeDraft = {
  type: PracticeType;
  titleEn: string;
  titleEs: string;
  instructionsEn: string;
  instructionsEs: string;
  duration: string;
  mediaUrl: string;
  isTemplate: boolean;
};

export type DraftField =
  'titleEn' | 'titleEs' | 'instructionsEn' | 'instructionsEs' | 'duration' | 'mediaUrl';
export type DraftError = 'required' | 'tooLong' | 'duration' | 'https';

/** The columns a save writes, once the draft is valid. */
export type PracticeRow = {
  type: PracticeType;
  title_en: string;
  title_es: string;
  instructions_en: string;
  instructions_es: string;
  duration_min: number;
  media_url: string | null;
  is_template: boolean;
};

export function emptyDraft(type: PracticeType = 'yoga'): PracticeDraft {
  return {
    type,
    titleEn: '',
    titleEs: '',
    instructionsEn: '',
    instructionsEs: '',
    duration: '',
    mediaUrl: '',
    isTemplate: false,
  };
}

/** A practice as a draft: for editing it, or (`copy`) for starting a new one from a template. */
export function draftOf(p: Practice, { copy = false } = {}): PracticeDraft {
  return {
    type: p.type,
    titleEn: p.titleEn,
    titleEs: p.titleEs,
    instructionsEn: p.instructionsEn,
    instructionsEs: p.instructionsEs,
    duration: String(p.durationMin),
    mediaUrl: p.mediaUrl ?? '',
    // A copy is the coach's own practice, not another template.
    isTemplate: copy ? false : p.isTemplate,
  };
}

/** Counted as Postgres's char_length counts: in code points, not UTF-16 units or graphemes. */
export const charLength = (s: string) => Array.from(s).length;

// The table's check is https and no `[[:space:]]` after it. JavaScript's \s leaves out U+0085 and
// the other control characters Postgres may count as space, so those are refused here too (no link
// needs them): a link that passes here never fails the table's check.
const HTTPS = /^https:\/\/[^\s\p{Cc}]+$/u;

/** Each field's first problem, or nothing. Titles and the link are trimmed before checking. */
export function checkDraft(d: PracticeDraft): Partial<Record<DraftField, DraftError>> {
  const errors: Partial<Record<DraftField, DraftError>> = {};
  for (const field of ['titleEn', 'titleEs'] as const) {
    const v = d[field].trim();
    if (!v) errors[field] = 'required';
    else if (charLength(v) > TITLE_MAX) errors[field] = 'tooLong';
  }
  for (const field of ['instructionsEn', 'instructionsEs'] as const) {
    if (charLength(d[field].trim()) > INSTRUCTIONS_MAX) errors[field] = 'tooLong';
  }
  const duration = d.duration.trim();
  if (!duration) errors.duration = 'required';
  else if (!/^\d+$/.test(duration) || Number(duration) < DURATION_MIN || Number(duration) > DURATION_MAX)
    errors.duration = 'duration';
  const url = d.mediaUrl.trim();
  if (url && (charLength(url) > MEDIA_URL_MAX || !HTTPS.test(url))) errors.mediaUrl = 'https';
  return errors;
}

/** The row to write, or null while the draft has a problem. */
export function rowOf(d: PracticeDraft): PracticeRow | null {
  if (Object.keys(checkDraft(d)).length > 0) return null;
  const url = d.mediaUrl.trim();
  return {
    type: d.type,
    title_en: d.titleEn.trim(),
    title_es: d.titleEs.trim(),
    instructions_en: d.instructionsEn.trim(),
    instructions_es: d.instructionsEs.trim(),
    duration_min: Number(d.duration.trim()),
    media_url: url || null,
    is_template: d.isTemplate,
  };
}

/** The practice's title in the reader's language. */
export function titleIn(p: Pick<Practice, 'titleEn' | 'titleEs'>, locale: string): string {
  return locale.startsWith('es') ? p.titleEs : p.titleEn;
}

export type LibraryGroup = { type: PracticeType; practices: Practice[] };

/**
 * Current practices by type, in the app's type order, each type's practices by title in the
 * reader's language (templates first); empty types left out. Archived practices are apart, by
 * title.
 */
export function groupLibrary(
  practices: readonly Practice[],
  locale: string,
): { groups: LibraryGroup[]; archived: Practice[] } {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const byTitle = (a: Practice, b: Practice) =>
    collator.compare(titleIn(a, locale), titleIn(b, locale)) || a.id.localeCompare(b.id);
  const current = practices.filter((p) => p.archivedAt === null);
  const groups = PRACTICE_TYPES.map((type) => ({
    type,
    practices: current
      .filter((p) => p.type === type)
      .sort((a, b) => Number(b.isTemplate) - Number(a.isTemplate) || byTitle(a, b)),
  })).filter((g) => g.practices.length > 0);
  const archived = practices.filter((p) => p.archivedAt !== null).sort(byTitle);
  return { groups, archived };
}

/** The two drafts would save the same practice (fields compared as they would be written). */
export function sameDraft(a: PracticeDraft, b: PracticeDraft): boolean {
  return (
    a.type === b.type &&
    a.titleEn.trim() === b.titleEn.trim() &&
    a.titleEs.trim() === b.titleEs.trim() &&
    a.instructionsEn.trim() === b.instructionsEn.trim() &&
    a.instructionsEs.trim() === b.instructionsEs.trim() &&
    a.duration.trim() === b.duration.trim() &&
    a.mediaUrl.trim() === b.mediaUrl.trim() &&
    a.isTemplate === b.isTemplate
  );
}
