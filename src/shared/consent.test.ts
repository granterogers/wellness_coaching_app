import { describe, expect, it } from 'vitest';
import { SHOWN_CONSENTS, consentsByKind, type Consent } from './consent';

const row = (kind: Consent['kind'], granted: boolean): Consent => ({
  kind,
  granted,
  policy_version: '2026-12',
  granted_at: granted ? '2026-12-01T10:00:00Z' : null,
  withdrawn_at: granted ? null : '2026-12-02T10:00:00Z',
});

describe('consentsByKind', () => {
  it('lists the shown kinds in a fixed order, with null for one never answered', () => {
    const shown = consentsByKind([
      row('voice_notes', false),
      row('health_data', true),
      row('reminders', true),
    ]);
    expect(shown.map((s) => s.kind)).toEqual([...SHOWN_CONSENTS]);
    expect(shown[0]?.consent?.granted).toBe(true);
    expect(shown[1]?.consent?.granted).toBe(false);
    expect(consentsByKind([])[1]?.consent).toBeNull();
  });
});
