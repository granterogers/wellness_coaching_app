import { toGuide, type Daypart, type Study, type TimerKind } from './guide';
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
export const BENEFITS_MAX = 1500;
export const STUDY_TITLE_MAX = 300;
export const STUDIES_MAX = 8;
/** The pacer's counts: in and out at least a second, holds may be none, nothing over 20 (the table's check). */
export const BREATH_LEAST = [1, 0, 1, 0] as const;
export const BREATH_MOST = 20;
/** Box breathing: where a new pacer starts. */
export const BREATH_START = ['4', '4', '4', '4'] as const;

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
  /** The guide (DECISIONS 2026-12-26): a drawing, when it suits best, a timer, why it helps. */
  illustration: string | null;
  daypart: Daypart | null;
  timer: TimerKind | null;
  breath: readonly [number, number, number, number] | null;
  benefitsEn: string;
  benefitsEs: string;
  research: Study[];
  /** Its recording in the practice-audio bucket, or null. */
  audioPath: string | null;
  /** Its demo video in the practice-video bucket (DECISIONS 2026-12-29), or null. */
  videoPath: string | null;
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
  /** A drawing's name, or '' for none. */
  illustration: string;
  daypart: Daypart | '';
  timer: TimerKind | '';
  /** The pacer's four counts as typed (kept while another timer is chosen, used only for the pacer). */
  breath: readonly [string, string, string, string];
  benefitsEn: string;
  benefitsEs: string;
  /** Studies as typed; a row left blank is dropped. */
  research: readonly Study[];
  /** The recording kept, or null (none, or taken away). A new file is the form's, not the draft's. */
  audioPath: string | null;
  /** The demo video kept, or null (none, or taken away). A new one is the form's, as a recording. */
  videoPath: string | null;
};

export type DraftField =
  | 'titleEn'
  | 'titleEs'
  | 'instructionsEn'
  | 'instructionsEs'
  | 'duration'
  | 'mediaUrl'
  | 'benefitsEn'
  | 'benefitsEs'
  | 'breath'
  | `research.${number}.title`
  | `research.${number}.url`;
export type DraftError = 'required' | 'tooLong' | 'duration' | 'https' | 'breath';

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
  illustration: string | null;
  daypart: Daypart | null;
  timer: TimerKind | null;
  breath_pattern: [number, number, number, number] | null;
  benefits_en: string;
  benefits_es: string;
  research: Study[];
  audio_path: string | null;
  video_path: string | null;
};

/** A practice as the library reads it: its guide checked as Today checks it (`toGuide`). */
export function guideOf(
  row: Record<string, unknown>,
): Pick<
  Practice,
  | 'illustration'
  | 'daypart'
  | 'timer'
  | 'breath'
  | 'benefitsEn'
  | 'benefitsEs'
  | 'research'
  | 'audioPath'
  | 'videoPath'
> {
  const g = toGuide(row);
  return {
    illustration: g.illustration,
    daypart: g.daypart,
    timer: g.timer,
    breath: g.breath,
    benefitsEn: g.benefits_en,
    benefitsEs: g.benefits_es,
    research: g.research,
    audioPath: g.audio_path,
    videoPath: g.video_path,
  };
}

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
    illustration: '',
    daypart: '',
    timer: '',
    breath: BREATH_START,
    benefitsEn: '',
    benefitsEs: '',
    research: [],
    audioPath: null,
    videoPath: null,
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
    illustration: p.illustration ?? '',
    daypart: p.daypart ?? '',
    timer: p.timer ?? '',
    breath: p.breath
      ? [String(p.breath[0]), String(p.breath[1]), String(p.breath[2]), String(p.breath[3])]
      : BREATH_START,
    benefitsEn: p.benefitsEn,
    benefitsEs: p.benefitsEs,
    research: p.research.map((s) => ({ ...s })),
    // A copy starts without the template's recording: a recording is one practice's file, removed
    // with it, so two practices never share one.
    audioPath: copy ? null : p.audioPath,
    // Likewise its demo video.
    videoPath: copy ? null : p.videoPath,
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
  for (const field of ['benefitsEn', 'benefitsEs'] as const) {
    if (charLength(d[field].trim()) > BENEFITS_MAX) errors[field] = 'tooLong';
  }
  if (d.timer === 'breath' && breathOf(d.breath) === null) errors.breath = 'breath';
  studiesOf(d.research).forEach(({ title, url: link, at }) => {
    if (!title) errors[`research.${at}.title`] = 'required';
    else if (charLength(title) > STUDY_TITLE_MAX) errors[`research.${at}.title`] = 'tooLong';
    if (!link || charLength(link) > MEDIA_URL_MAX || !HTTPS.test(link))
      errors[`research.${at}.url`] = 'https';
  });
  return errors;
}

/** The pacer's counts, or null while one is missing or out of range. */
export function breathOf(typed: readonly string[]): [number, number, number, number] | null {
  const n = typed.map((v) => v.trim());
  if (n.length !== 4 || n.some((v) => !/^\d{1,2}$/.test(v))) return null;
  const counts = n.map(Number);
  if (counts.some((c, i) => c < (BREATH_LEAST[i] ?? 0) || c > BREATH_MOST)) return null;
  return [counts[0] ?? 0, counts[1] ?? 0, counts[2] ?? 0, counts[3] ?? 0];
}

/** The studies typed, trimmed, without the rows left blank, each with its place in the form. */
function studiesOf(rows: readonly Study[]): { title: string; url: string; at: number }[] {
  return rows
    .map((s, at) => ({ title: s.title.trim(), url: s.url.trim(), at }))
    .filter((s) => s.title || s.url);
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
    illustration: d.illustration || null,
    daypart: d.daypart || null,
    timer: d.timer || null,
    breath_pattern: d.timer === 'breath' ? breathOf(d.breath) : null,
    benefits_en: d.benefitsEn.trim(),
    benefits_es: d.benefitsEs.trim(),
    research: studiesOf(d.research).map(({ title, url: link }) => ({ title, url: link })),
    audio_path: d.audioPath,
    video_path: d.videoPath,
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
    a.isTemplate === b.isTemplate &&
    a.illustration === b.illustration &&
    a.daypart === b.daypart &&
    a.timer === b.timer &&
    // The counts matter only to a pacer.
    (a.timer !== 'breath' || a.breath.every((v, i) => v.trim() === b.breath[i]?.trim())) &&
    a.benefitsEn.trim() === b.benefitsEn.trim() &&
    a.benefitsEs.trim() === b.benefitsEs.trim() &&
    JSON.stringify(studiesOf(a.research).map(({ title, url }) => [title, url])) ===
      JSON.stringify(studiesOf(b.research).map(({ title, url }) => [title, url])) &&
    a.audioPath === b.audioPath &&
    a.videoPath === b.videoPath
  );
}

/** Bytes `recordingLooksLike` reads from the start of a file. */
export const RECORDING_HEAD_BYTES = 12;

/**
 * Whether a file's first bytes are the audio its name or type says: an MP3 starts with an ID3 tag or
 * an MPEG frame sync, an M4A has its `ftyp` box at byte 4. Catches a renamed document or picture
 * before it is uploaded, whatever codecs the coach's browser has.
 */
export function recordingLooksLike(head: Uint8Array, ext: 'mp3' | 'm4a'): boolean {
  const at = (i: number) => head[i] ?? -1;
  if (ext === 'mp3') {
    const id3 = at(0) === 0x49 && at(1) === 0x44 && at(2) === 0x33;
    const sync = at(0) === 0xff && (at(1) & 0xe0) === 0xe0;
    return id3 || sync;
  }
  return at(4) === 0x66 && at(5) === 0x74 && at(6) === 0x79 && at(7) === 0x70;
}

/** The practice-audio bucket's limit (the Free plan's upload limit). */
export const RECORDING_MAX_BYTES = 52_428_800;

/**
 * A recording the coach chose, as the bucket will take it: MP3 or M4A (both play in every browser
 * the app supports), at most 50 MiB. Named by the type the browser gives, or else the extension.
 */
export function recordingFile(
  name: string,
  type: string,
  size: number,
): { ext: 'mp3' | 'm4a'; contentType: 'audio/mpeg' | 'audio/mp4' } | 'type' | 'size' {
  const ext = name.toLowerCase().match(/\.(mp3|m4a)$/)?.[1];
  const kind =
    type === 'audio/mpeg' || type === 'audio/mp3' || (!type && ext === 'mp3')
      ? 'mp3'
      : type === 'audio/mp4' || type === 'audio/x-m4a' || type === 'audio/m4a' || (!type && ext === 'm4a')
        ? 'm4a'
        : null;
  if (kind === null) return 'type';
  if (size <= 0 || size > RECORDING_MAX_BYTES) return 'size';
  return kind === 'mp3'
    ? { ext: 'mp3', contentType: 'audio/mpeg' }
    : { ext: 'm4a', contentType: 'audio/mp4' };
}
