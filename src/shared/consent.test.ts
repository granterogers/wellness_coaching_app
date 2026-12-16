import { describe, expect, it } from 'vitest';
import { CONSENT_KINDS, consentsByKind, type Consent } from './consent';

const row = (kind: Consent['kind'], granted: boolean): Consent => ({
  kind,
  granted,
  policy_version: '2026-12',
  granted_at: granted ? '2026-12-01T10:00:00Z' : null,
  withdrawn_at: granted ? null : '2026-12-02T10:00:00Z',
});

describe('consentsByKind', () => {
  it('lists every kind in a fixed order, with null for one never answered', () => {
    const shown = consentsByKind([row('voice_notes', false), row('health_data', true)]);
    expect(shown.map((s) => s.kind)).toEqual([...CONSENT_KINDS]);
    expect(shown[0]?.consent?.granted).toBe(true);
    expect(shown[1]?.consent?.granted).toBe(false);
    expect(shown[2]?.consent).toBeNull();
  });
});
