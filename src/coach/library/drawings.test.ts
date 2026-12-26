import { describe, expect, it } from 'vitest';
import { ILLUSTRATIONS } from '@/ui/illustrations';
import en from '../locales/en.json';
import es from '../locales/es.json';

describe('the drawing picker', () => {
  it('names every drawing the app has, in both languages', () => {
    for (const name of Object.keys(ILLUSTRATIONS)) {
      expect((en.library.drawing as Record<string, string>)[name], name).toBeTruthy();
      expect((es.library.drawing as Record<string, string>)[name], name).toBeTruthy();
    }
  });
});
