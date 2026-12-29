import { describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { orbitLabel } from './orbitLabel';

describe('orbitLabel', () => {
  it('says how many were done in full and how many partly, in English', async () => {
    await i18n.changeLanguage('en');
    expect(orbitLabel(i18n.t, 'day', 4, 1, 4)).toBe('3 of 4 practices done today and 1 partly done');
    expect(orbitLabel(i18n.t, 'day', 2, 1, 3)).toBe('1 of 3 practices done today and 1 partly done');
    expect(orbitLabel(i18n.t, 'day', 2, 0, 3)).toBe('2 of 3 practices done today');
    expect(orbitLabel(i18n.t, 'day', 1, 1, 1)).toBe('0 of 1 practice done today and 1 partly done');
    expect(orbitLabel(i18n.t, 'week', 4, 1, 6)).toBe('This week: 3 of 6 practices done and 1 partly done');
    expect(orbitLabel(i18n.t, 'week', 4, 0, 6)).toBe('This week: 4 of 6 practices done');
  });

  it('and in Spanish, each part agreeing with its own number', async () => {
    await i18n.changeLanguage('es');
    expect(orbitLabel(i18n.t, 'day', 2, 1, 3)).toBe('1 de 3 prácticas hechas hoy y 1 hecha en parte');
    expect(orbitLabel(i18n.t, 'day', 4, 2, 4)).toBe('2 de 4 prácticas hechas hoy y 2 hechas en parte');
    expect(orbitLabel(i18n.t, 'week', 4, 2, 6)).toBe(
      'Esta semana: 2 de 6 prácticas hechas y 2 hechas en parte',
    );
    expect(orbitLabel(i18n.t, 'week', 3, 0, 6)).toBe('Esta semana: 3 de 6 prácticas hechas');
    await i18n.changeLanguage('en');
  });
});
