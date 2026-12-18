/**
 * A client's health screening, as the coach reads it: the current version, what changed from the
 * one before, and the earlier versions. Versions are append-only and each names the one it replaced
 * (`based_on_id`), so their ids rise with time.
 */
export interface Screening {
  id: number;
  basedOnId: number | null;
  injury: boolean;
  condition: boolean;
  pregnant: boolean;
  /** Anything else they added, trimmed; null when they added nothing. */
  details: string | null;
  createdAt: string;
}

export type ScreeningField = 'injury' | 'condition' | 'pregnant' | 'details';

export const SCREENING_FIELDS: readonly ScreeningField[] = ['injury', 'condition', 'pregnant', 'details'];

export interface ScreeningVersion {
  screening: Screening;
  /** What differs from the version before it (empty for the first). */
  changed: ScreeningField[];
}

export interface ScreeningHistory {
  current: ScreeningVersion;
  /** Older versions, newest first. */
  earlier: ScreeningVersion[];
}

/** Blank details and none are the same answer. */
export function cleanDetails(text: string | null): string | null {
  const trimmed = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

export function changedFields(version: Screening, before: Screening | undefined): ScreeningField[] {
  if (before === undefined) return [];
  return SCREENING_FIELDS.filter((f) => version[f] !== before[f]);
}

/** Null when the client hasn't answered yet. Accepts the versions in any order. */
export function screeningHistory(versions: readonly Screening[]): ScreeningHistory | null {
  const newest = [...versions].sort((a, b) => b.id - a.id);
  const all = newest.map((screening, i) => ({ screening, changed: changedFields(screening, newest[i + 1]) }));
  const [current, ...earlier] = all;
  return current === undefined ? null : { current, earlier };
}
