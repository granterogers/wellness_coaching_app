import { describe, expect, it } from 'vitest';
import { persistable } from './queryClient';

describe('persistable', () => {
  it("keeps only the client's own answered queries", () => {
    expect(persistable(['client', 'today'], 'success')).toBe(true);
    expect(persistable(['client', 'today'], 'error')).toBe(false);
    expect(persistable(['coach', 'roster'], 'success')).toBe(false);
  });
});
