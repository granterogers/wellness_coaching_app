import { describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { orbitLabel } from './orbitLabel';

describe('orbitLabel', () => {
  it('says how many were done in full and how many partly, in English', async () => {
    await i18n.changeLanguage('en');
    expect(orbitLabel(i18n.t, 'day', 4, 1, 4)).toBe('3 of 4 practices done today, 1 partly');
    expect(orbitLabel(i18n.t, 'day', 2, 0, 3)).toBe('2 of 3 practices done today');
    expect(orbitLabel(i18n.t, 'day', 1, 1, 1)).toBe('0 of 1 practice done today, 1 partly');
    expect(orbitLabel(i18n.t, 'week', 4, 1, 6)).toBe('This week: 3 of 6 practices done, 1 partly');
    expect(orbitLabel(i18n.t, 'week', 4, 0, 6)).toBe('This week: 4 of 6 practices done');
  });

  it('and in Spanish', async () => {
    await i18n.changeLanguage('es');
    expect(orbitLabel(i18n.t, 'day', 4, 1, 4)).toBe('3 de 4 prácticas hechas hoy, 1 en parte');
    expect(orbitLabel(i18n.t, 'week', 4, 2, 6)).toBe('Esta semana: 2 de 6 prácticas hechas, 2 en parte');
    await i18n.changeLanguage('en');
  });
});
