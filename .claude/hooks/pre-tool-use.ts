// PreToolUse hook: applies .claude/hooks/policy.ts. Fails CLOSED: any error denies the call,
// including a policy.ts that fails to load (it is imported inside the try for that reason).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { HookInput } from './policy.ts';

function deny(reason: string): void {
  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    }),
  );
}

function testFilesUnder(root: string, rel: string, isTestPath: (p: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (r: string) => {
    const abs = join(root, r);
    if (!existsSync(abs)) return;
    if (!statSync(abs).isDirectory()) {
      if (isTestPath(r)) out.push(r);
      return;
    }
    for (const name of readdirSync(abs))
      if (name !== 'node_modules' && name !== '.git') walk(r ? `${r}/${name}` : name);
  };
  walk(rel);
  return out;
}

const gitOut = (dir: string, ...args: string[]): string | null => {
  try {
    return execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
};
/** owner/repo of the origin remote, without scheme, credentials or `.git`. */
const originOf = (dir: string): string | null =>
  gitOut(dir, 'config', '--get', 'remote.origin.url')
    ?.replace(/\.git$/, '')
    .split(/[/:]/)
    .slice(-2)
    .join('/')
    .toLowerCase() ?? null;

/**
 * Same repository as `root`: a worktree sharing its git directory, or a clone of the same origin.
 * When git can't answer, it counts as the same repository (fail closed).
 */
function sameRepo(dir: string, root: string): boolean {
  const common = gitOut(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  if (common === null) return true;
  if (common === gitOut(root, 'rev-parse', '--path-format=absolute', '--git-common-dir')) return true;
  const origin = originOf(dir);
  return origin === null || origin === originOf(root);
}

/**
 * Walks up from `abs` to the nearest directory that is a checkout of this repository: it has `.git`
 * (a directory, or the file a worktree uses), the repository's own guard files, and the same
 * history as CLAUDE_PROJECT_DIR. Covers git worktrees and clones anywhere, nested ones included.
 */
function nearestCheckout(abs: string, root: string): string | null {
  for (let d = abs; ; d = dirname(d)) {
    if (
      existsSync(join(d, '.git')) &&
      (existsSync(join(d, '.claude/hooks/policy.ts')) ||
        existsSync(join(d, 'scripts/test-integrity/check.ts')))
    )
      return d === root || sameRepo(d, root) ? d : null;
    if (dirname(d) === d) return null;
  }
}

try {
  const { decide, isTestPath } = await import('./policy.ts');
  const input = JSON.parse(readFileSync(0, 'utf8')) as HookInput & {
    cwd?: string;
  };
  const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
  const cwd = input.cwd ?? root;
  const decision = decide(input, cwd, {
    root,
    testChangesOf: (r) => {
      const tc = join(r, 'docs/TEST_CHANGES.md');
      return existsSync(tc) ? readFileSync(tc, 'utf8') : '';
    },
    testFilesUnder: (rel, r) => testFilesUnder(r, rel, isTestPath),
    otherRootOf: (abs) => nearestCheckout(abs, root),
  });
  if (!decision.allow) deny(decision.reason);
} catch (e) {
  deny(`Guardrail hook failed, so the call is blocked: ${(e as Error).message}`);
}
