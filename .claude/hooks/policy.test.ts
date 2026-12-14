import { describe, expect, it } from 'vitest';
import { decide, deletedPaths } from './policy.ts';

const cwd = '/repo';
const edit = (file_path: string) => ({ tool_name: 'Edit', tool_input: { file_path } });
const bash = (command: string) => ({ tool_name: 'Bash', tool_input: { command } });

describe('pre-tool-use policy', () => {
  it.each([
    '/repo/.github/workflows/test-integrity.yml',
    '/repo/scripts/test-integrity/check.ts',
    '/repo/quality/thresholds.json',
    '/repo/e2e/__baselines__/smoke.spec.ts/today.png',
  ])('blocks edits to %s', (p) => {
    expect(decide(edit(p), cwd, '').allow).toBe(false);
  });

  it('allows ordinary edits', () => {
    expect(decide(edit('/repo/src/client/Today.tsx'), cwd, '').allow).toBe(true);
    expect(decide(edit('/repo/.github/workflows/ci.yml'), cwd, '').allow).toBe(true);
  });

  it('blocks reading .env files but not .env.example', () => {
    expect(decide({ tool_name: 'Read', tool_input: { file_path: '/repo/.env' } }, cwd, '').allow).toBe(false);
    expect(
      decide({ tool_name: 'Read', tool_input: { file_path: '/repo/.env.production' } }, cwd, '').allow,
    ).toBe(false);
    expect(
      decide({ tool_name: 'Read', tool_input: { file_path: '/repo/.env.example' } }, cwd, '').allow,
    ).toBe(true);
    expect(decide(bash('cat .env'), cwd, '').allow).toBe(false);
    expect(decide(bash('cat .env.local'), cwd, '').allow).toBe(false);
    expect(decide(bash('cat .env.example'), cwd, '').allow).toBe(true);
    expect(decide(bash('pnpm build'), cwd, '').allow).toBe(true);
  });

  it('blocks deleting tests without a recorded reason', () => {
    expect(decide(bash('rm src/shared/time.test.ts'), cwd, '').allow).toBe(false);
    expect(decide(bash('git rm -f e2e/smoke.spec.ts'), cwd, '').allow).toBe(false);
    expect(
      decide(bash('rm src/shared/time.test.ts'), cwd, '- src/shared/time.test.ts: replaced by …').allow,
    ).toBe(true);
    expect(decide(bash('rm -rf dist'), cwd, '').allow).toBe(true);
  });

  it('blocks shell writes to protected files', () => {
    expect(decide(bash('echo {} > quality/thresholds.json'), cwd, '').allow).toBe(false);
    expect(decide(bash("sed -i 's/90/80/' quality/thresholds.json"), cwd, '').allow).toBe(false);
    expect(
      decide(bash('rm scripts/test-integrity/check.ts'), cwd, 'scripts/test-integrity/check.ts').allow,
    ).toBe(false);
  });

  it('parses deleted paths across chained commands', () => {
    expect(deletedPaths('cd x && rm -f a.ts b.ts; git rm c.ts')).toEqual(['a.ts', 'b.ts', 'c.ts']);
  });
});
