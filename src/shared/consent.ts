/** The privacy notice version every consent given in the app refers to (stored with it). */
export const CONSENT_POLICY_VERSION = '2026-12';

export const CONSENT_KINDS = ['health_data', 'voice_notes', 'video_notes', 'reminders'] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number];

export interface Consent {
  kind: ConsentKind;
  granted: boolean;
  policy_version: string;
  granted_at: string | null;
  withdrawn_at: string | null;
}

/**
 * The consents the client manages in Me (brief §8): health data, and voice notes and video notes
 * (DECISIONS 2026-12-28) as separate optional ones. Reminders have their own switch in settings.
 */
export const SHOWN_CONSENTS = [
  'health_data',
  'voice_notes',
  'video_notes',
] as const satisfies readonly ConsentKind[];

/** Each shown kind's current state, in a fixed order; a kind never answered is null. */
export function consentsByKind(rows: readonly Consent[]): { kind: ConsentKind; consent: Consent | null }[] {
  return SHOWN_CONSENTS.map((kind) => ({ kind, consent: rows.find((r) => r.kind === kind) ?? null }));
}
