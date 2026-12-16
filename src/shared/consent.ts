/** The privacy notice version every consent given in the app refers to (stored with it). */
export const CONSENT_POLICY_VERSION = '2026-12';

export const CONSENT_KINDS = ['health_data', 'voice_notes', 'reminders'] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number];

export interface Consent {
  kind: ConsentKind;
  granted: boolean;
  policy_version: string;
  granted_at: string | null;
  withdrawn_at: string | null;
}

/** Each kind's current state, in a fixed order; a kind never answered is null. */
export function consentsByKind(rows: readonly Consent[]): { kind: ConsentKind; consent: Consent | null }[] {
  return CONSENT_KINDS.map((kind) => ({ kind, consent: rows.find((r) => r.kind === kind) ?? null }));
}
