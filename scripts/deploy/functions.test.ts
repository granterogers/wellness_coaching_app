// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FUNCTIONS, NOT_DEPLOYED } from './functions';

const root = new URL('../../supabase/', import.meta.url);

describe('the functions a deploy ships', () => {
  it('names every function in supabase/functions, except the ones never deployed', () => {
    const dirs = readdirSync(new URL('functions/', root), { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('_') && d.name !== 'tests')
      .map((d) => d.name)
      .sort();
    const named = [...FUNCTIONS.map((f) => f.name), ...NOT_DEPLOYED].sort();
    expect(named).toEqual(dirs);
  });

  it("matches config.jsonc's verify_jwt for each one", () => {
    const config = readFileSync(new URL('config.jsonc', root), 'utf8');
    for (const f of FUNCTIONS) {
      const block = new RegExp(`"${f.name}"\\s*:\\s*\\{\\s*"verify_jwt"\\s*:\\s*(true|false)`).exec(config);
      // Not listed in config.jsonc means Supabase's default: JWT verification on.
      expect(block ? block[1] === 'true' : true, f.name).toBe(f.verifyJwt);
    }
  });
});
