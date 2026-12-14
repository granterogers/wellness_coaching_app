import { describe, expect, it } from 'vitest';
import { decide, shellTargets, touchesProtected, type Env } from './policy.ts';

const root = '/repo';
const env = (testChanges = '', tree: Record<string, string[]> = {}): Env => ({
  root,
  testChanges,
  testFilesUnder: (rel) => tree[rel] ?? [],
});
const edit = (file_path: string) => ({
  tool_name: 'Edit',
  tool_input: { file_path },
});
const bash = (command: string) => ({
  tool_name: 'Bash',
  tool_input: { command },
});
const allowed = (input: Parameters<typeof decide>[0], e = env(), cwd = root) => decide(input, cwd, e).allow;

describe('pre-tool-use policy: protected files', () => {
  it.each([
    '/repo/.github/workflows/test-integrity.yml',
    '/repo/.github/workflows/integrity-gate.yml',
    '/repo/scripts/test-integrity/check.ts',
    '/repo/quality/thresholds.json',
    '/repo/e2e/__baselines__/smoke.spec.ts/today.png',
    '/repo/.claude/hooks/policy.ts',
    '/repo/.claude/settings.json',
  ])('blocks edits to %s', (p) => {
    expect(allowed(edit(p))).toBe(false);
  });

  it('allows ordinary edits', () => {
    expect(allowed(edit('/repo/src/client/Today.tsx'))).toBe(true);
    expect(allowed(edit('/repo/.github/workflows/ci.yml'))).toBe(true);
    expect(allowed(edit('/repo/.claude/agents/reviewer.md'))).toBe(true);
    expect(allowed(bash('gh api -X PATCH repos/o/r/pulls/1 -f title=x'))).toBe(true);
  });

  it('treats parents of protected paths as protected', () => {
    expect(touchesProtected('e2e')).toBe(true);
    expect(touchesProtected('scripts/test-integrity')).toBe(true);
    expect(touchesProtected('.claude')).toBe(true);
    expect(touchesProtected('')).toBe(true);
    expect(touchesProtected('e2e/smoke.spec.ts')).toBe(false);
  });

  it.each([
    'echo {} > quality/thresholds.json',
    "sed -i 's/90/80/' quality/thresholds.json",
    'rm scripts/test-integrity/check.ts',
    'rm -r scripts/test-integrity',
    'rm -rf e2e',
    'cd scripts/test-integrity && rm check.ts',
    'cp /tmp/x.json quality/thresholds.json',
    'echo x | tee quality/thresholds.json',
    'git checkout main -- quality/thresholds.json',
    'git restore .claude/hooks/policy.ts',
    'mv .claude/settings.json /tmp/',
    'git apply /tmp/change.patch',
    'git am < /tmp/mail.patch',
    'patch -p1 < /tmp/change.patch',
    'git update-index --cacheinfo 100644,abc,quality/thresholds.json',
  ])('blocks shell writes to protected paths: %s', (cmd) => {
    expect(allowed(bash(cmd))).toBe(false);
  });
});

describe('pre-tool-use policy: secrets', () => {
  it('blocks reading .env files but not .env.example', () => {
    expect(allowed({ tool_name: 'Read', tool_input: { file_path: '/repo/.env' } })).toBe(false);
    expect(
      allowed({
        tool_name: 'Read',
        tool_input: { file_path: '/repo/.env.production' },
      }),
    ).toBe(false);
    expect(
      allowed({
        tool_name: 'Read',
        tool_input: { file_path: '/repo/.env.example' },
      }),
    ).toBe(true);
    for (const cmd of ['cat .env', 'cat .env.local', 'cat .env*', 'grep KEY ./.env'])
      expect(allowed(bash(cmd))).toBe(false);
    expect(allowed(bash('cat .env.example'))).toBe(true);
    expect(allowed(bash('pnpm build'))).toBe(true);
  });
});

describe('pre-tool-use policy: deleting tests', () => {
  it('blocks deleting or moving tests without a recorded reason', () => {
    expect(allowed(bash('rm src/shared/time.test.ts'))).toBe(false);
    expect(allowed(bash('git rm -f e2e/smoke.spec.ts'))).toBe(false);
    expect(allowed(bash('mv src/shared/time.test.ts /tmp/'))).toBe(false);
    expect(allowed(bash('cd src/shared && rm time.test.ts'))).toBe(false);
    expect(allowed(bash('rm -r src/shared'), env('', { 'src/shared': ['src/shared/time.test.ts'] }))).toBe(
      false,
    );
  });

  it('allows it once the reason is recorded, and allows unrelated deletes', () => {
    expect(allowed(bash('rm src/shared/time.test.ts'), env('- src/shared/time.test.ts: replaced by …'))).toBe(
      true,
    );
    expect(allowed(bash('rm -rf dist'))).toBe(true);
    expect(allowed(bash('mv a.ts src/shared/b.test.ts'))).toBe(true);
  });

  it('resolves cd and destinations', () => {
    expect(shellTargets('cd x && rm -f a.ts b.ts; git rm c.ts', '/repo')).toEqual([
      { path: '/repo/x/a.ts', deleting: true },
      { path: '/repo/x/b.ts', deleting: true },
      { path: '/repo/x/c.ts', deleting: true },
    ]);
    expect(shellTargets('mv a.ts b.ts', '/repo')).toEqual([
      { path: '/repo/a.ts', deleting: true },
      { path: '/repo/b.ts', deleting: false },
    ]);
  });
});
