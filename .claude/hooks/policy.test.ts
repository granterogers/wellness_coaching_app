import { describe, expect, it } from 'vitest';
import { decide, shellTargets, touchesProtected, type Env } from './policy.ts';

const root = '/repo';
// Nested checkouts first, as nearestCheckout returns the innermost one.
const otherRoots = ['/repo/.claude/worktrees/x', '/tmp/wt', '/home/u/clone'];
const env = (
  testChanges = '',
  tree: Record<string, string[]> = {},
  changesByRoot: Record<string, string> = {},
): Env => ({
  root,
  testChangesOf: (r) => changesByRoot[r] ?? testChanges,
  testFilesUnder: (rel) => tree[rel] ?? [],
  otherRootOf: (abs) => otherRoots.find((r) => abs === r || abs.startsWith(`${r}/`)) ?? null,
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

describe('pre-tool-use policy: other checkouts (worktrees and clones)', () => {
  it.each([
    '/tmp/wt/scripts/test-integrity/check.ts',
    '/tmp/wt/.claude/hooks/policy.ts',
    '/home/u/clone/quality/thresholds.json',
    '/home/u/clone/e2e/__baselines__/visual.spec.ts/today-light-desktop-chromium.png',
  ])('blocks edits to %s', (p) => {
    expect(allowed(edit(p))).toBe(false);
  });

  it.each([
    'echo {} > /tmp/wt/quality/thresholds.json',
    'cd /tmp/wt && sed -i s/90/80/ quality/thresholds.json',
    'rm -rf /home/u/clone/e2e',
    'cp x.ts /tmp/wt/scripts/test-integrity/check.ts',
  ])('blocks shell writes: %s', (cmd) => {
    expect(allowed(bash(cmd))).toBe(false);
  });

  it('blocks writes resolved from a cwd inside another checkout', () => {
    expect(allowed(edit('scripts/test-integrity/check.ts'), env(), '/tmp/wt')).toBe(false);
    expect(allowed(bash('rm .claude/settings.json'), env(), '/tmp/wt/src')).toBe(true);
    expect(allowed(bash('rm ../.claude/settings.json'), env(), '/tmp/wt/src')).toBe(false);
  });

  it('guards test deletion there too, and allows ordinary work', () => {
    expect(allowed(bash('rm /tmp/wt/src/shared/time.test.ts'))).toBe(false);
    expect(allowed(edit('/tmp/wt/src/client/Today.tsx'))).toBe(true);
    expect(allowed(edit('/tmp/other/scripts/test-integrity/check.ts'))).toBe(true);
  });
});

describe('pre-tool-use policy: nested checkouts, per-checkout TEST_CHANGES, git -C', () => {
  it.each([
    '/repo/.claude/worktrees/x/quality/thresholds.json',
    '/repo/.claude/worktrees/x/scripts/test-integrity/check.ts',
    '/repo/.claude/worktrees/x/e2e/__baselines__/a.png',
  ])('blocks edits inside a checkout nested in the project: %s', (p) => {
    expect(allowed(edit(p))).toBe(false);
  });

  it('protects the baselines workflow and the merge script', () => {
    expect(allowed(edit('/repo/.github/workflows/baselines.yml'))).toBe(false);
    expect(allowed(edit('/repo/scripts/merge-when-green.sh'))).toBe(false);
    expect(allowed(edit('/tmp/wt/.github/workflows/baselines.yml'))).toBe(false);
  });

  it('reads the TEST_CHANGES of the checkout the deleted test is in', () => {
    const cmd = bash('rm /tmp/wt/src/shared/time.test.ts');
    expect(allowed(cmd, env('', {}, { '/tmp/wt': '- src/shared/time.test.ts: replaced' }))).toBe(true);
    expect(allowed(cmd, env('- src/shared/time.test.ts: replaced', {}, { '/tmp/wt': '' }))).toBe(false);
  });

  it('follows git -C', () => {
    expect(allowed(bash('git -C /tmp/wt checkout main -- quality/thresholds.json'))).toBe(false);
    expect(allowed(bash('git -C /tmp/wt rm src/shared/time.test.ts'))).toBe(false);
    expect(allowed(bash('git -C /tmp/wt status'))).toBe(true);
    expect(shellTargets('git -C sub rm a.ts', '/repo')).toEqual([{ path: '/repo/sub/a.ts', deleting: true }]);
  });
});
