/**
 * Guardrail policy for Claude Code hooks (brief §4). Pure functions; unit-tested in policy.test.ts.
 * Best effort: the enforceable gate is CI's trusted test-integrity check. The hook's job is to stop
 * Claude early and loudly, and to fail closed when unsure.
 */
import { posix } from 'node:path';

/** Protected files and directories (relative to the repo root; directories end with '/'). */
export const PROTECTED = [
  '.github/workflows/test-integrity.yml',
  '.github/workflows/integrity-gate.yml',
  'scripts/test-integrity/',
  'quality/thresholds.json',
  'e2e/__baselines__/',
  '.claude/hooks/',
  '.claude/settings.json',
  'scripts/merge-when-green.sh',
  '.github/workflows/baselines.yml',
];

export const isEnvFile = (p: string): boolean => /(^|\/)\.env(\.|$)/.test(p) && !/\.env\.example$/.test(p);

export const isTestPath = (p: string): boolean =>
  /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/.test(p) ||
  /(^|\/)supabase\/tests\//.test(p) ||
  /_test\.ts$/.test(p);

/** Normalises `p` relative to the repo root; '' for the root itself, null when outside the repo. */
export function repoPath(p: string, cwd: string, root: string): string | null {
  const abs = posix.resolve(cwd, p);
  if (abs === root) return '';
  return abs.startsWith(`${root}/`) ? abs.slice(root.length + 1) : null;
}

/** True when `rel` is inside a protected path, or is a directory containing one (e.g. `e2e`). */
export function touchesProtected(rel: string): boolean {
  const r = rel.replace(/\/+$/, '');
  return PROTECTED.some((p) => {
    const q = p.replace(/\/$/, '');
    return r === q || r.startsWith(`${q}/`) || r === '' || q.startsWith(`${r}/`);
  });
}

export interface HookInput {
  tool_name: string;
  tool_input: {
    file_path?: string;
    command?: string;
    path?: string;
    pattern?: string;
    notebook_path?: string;
  };
}

export type Decision = { allow: true } | { allow: false; reason: string };

export interface Env {
  root: string;
  /** docs/TEST_CHANGES.md as it stands in the checkout at `root`. */
  testChangesOf(root: string): string;
  /** Test files under a path relative to checkout `root` (for `rm -r dir`). */
  testFilesUnder(rel: string, root: string): string[];
  /**
   * The root of the nearest checkout of this repository (a git worktree or clone with the same
   * history) enclosing the absolute path `abs`, or null. Covers checkouts outside `root` and ones
   * nested inside it (e.g. `.claude/worktrees/x`). Known gaps: copies without `.git`, and a checkout
   * created in the same shell command (it doesn't exist yet when the hook runs).
   */
  otherRootOf(abs: string): string | null;
}

/** `p` relative to the nearest checkout of this repository that contains it, or null if none does. */
export function checkoutPath(p: string, cwd: string, env: Env): { rel: string; root: string } | null {
  const abs = posix.resolve(cwd, p);
  const nearest = env.otherRootOf(abs);
  if (nearest !== null) {
    const rel = repoPath(abs, '/', nearest);
    if (rel !== null) return { rel, root: nearest };
  }
  const main = repoPath(abs, '/', env.root);
  return main === null ? null : { rel: main, root: env.root };
}

const WRITE_COMMANDS = new Set([
  'rm',
  'unlink',
  'mv',
  'cp',
  'tee',
  'truncate',
  'ln',
  'chmod',
  'install',
  'rsync',
]);
const DELETE_COMMANDS = new Set(['rm', 'unlink', 'mv']);
const DEST_ONLY = new Set(['cp', 'ln', 'install', 'rsync']);

export interface Target {
  path: string;
  deleting: boolean;
}

/** Absolute paths a shell command writes to or deletes, resolving `cd` within the command. */
export function shellTargets(command: string, cwd: string): Target[] {
  const targets: Target[] = [];
  let dir = cwd;
  for (const raw of command.split(/&&|\|\||;|\n|\|/)) {
    const seg = raw.trim();
    if (!seg) continue;
    for (const m of seg.matchAll(/\d*>>?\s*([^\s;&|]+)/g)) {
      const dest = m[1] ?? '';
      if (dest && !dest.startsWith('&') && dest !== '/dev/null')
        targets.push({ path: posix.resolve(dir, dest), deleting: false });
    }
    const words = seg
      .replace(/\d*>>?\s*[^\s;&|]+/g, '')
      .split(/\s+/)
      .filter(Boolean);
    if (words[0] === 'sudo' || words[0] === 'command') words.shift();
    const cmd = words[0] ?? '';
    const args = words.slice(1).filter((w) => !w.startsWith('-'));
    if (cmd === 'cd') {
      dir = posix.resolve(dir, args[0] ?? dir);
      continue;
    }
    if (cmd === 'git') {
      // `git -C <dir> …` runs in <dir>.
      let gitDir = dir;
      while (words[1] === '-C' && words[2]) {
        gitDir = posix.resolve(gitDir, words[2]);
        words.splice(1, 2);
      }
      const sub = words[1] ?? '';
      const rest = words.slice(2).filter((w) => !w.startsWith('-') && w !== '--');
      if (sub === 'rm' || sub === 'mv')
        for (const a of rest) targets.push({ path: posix.resolve(gitDir, a), deleting: true });
      if (['checkout', 'restore', 'apply', 'stash'].includes(sub)) {
        for (const a of rest) targets.push({ path: posix.resolve(gitDir, a), deleting: false });
      }
      continue;
    }
    if (cmd === 'sed' && words.some((w) => w.startsWith('-i'))) {
      for (const a of args.slice(1)) targets.push({ path: posix.resolve(dir, a), deleting: false });
      continue;
    }
    if (WRITE_COMMANDS.has(cmd)) {
      const list = DEST_ONLY.has(cmd) ? args.slice(-1) : args;
      const last = args.at(-1);
      for (const a of list) {
        // mv deletes its sources; its destination is only written.
        const deleting = DELETE_COMMANDS.has(cmd) && !(cmd === 'mv' && a === last);
        targets.push({ path: posix.resolve(dir, a), deleting });
      }
    }
  }
  return targets;
}

/** Commands that rewrite tracked files wholesale and would slip past the path checks below. */
const PATCH_COMMANDS =
  /(^|[;&|(]\s*|\s)(git\s+(apply|am|update-index|hash-object\s+-w|read-tree|filter-branch)\b|patch\s)/;

const ENV_IN_COMMAND = /(^|[\s'"/=<])\.env(\.(?!example\b)[\w.*-]+|\*)?(?=$|[\s'";|)*])/;

export function decide(input: HookInput, cwd: string, env: Env): Decision {
  const { tool_name, tool_input } = input;
  const file = tool_input.file_path ?? tool_input.notebook_path ?? tool_input.path;

  if (file && ['Read', 'Grep', 'Glob'].includes(tool_name)) {
    const rel = repoPath(file, cwd, env.root) ?? file;
    if (isEnvFile(rel))
      return {
        allow: false,
        reason: 'Reading .env files is blocked (secrets stay out of the session).',
      };
  }
  if (file && ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool_name)) {
    const hit = checkoutPath(file, cwd, env);
    if (hit !== null && touchesProtected(hit.rel)) {
      return {
        allow: false,
        reason: `${hit.rel} is protected (test integrity, thresholds, baselines or hooks). Ask the coach; see docs/TESTING.md.`,
      };
    }
  }
  if (tool_name === 'Bash' && tool_input.command) {
    const cmd = tool_input.command;
    if (ENV_IN_COMMAND.test(cmd))
      return {
        allow: false,
        reason: 'Commands touching .env files are blocked.',
      };
    if (PATCH_COMMANDS.test(cmd)) {
      return {
        allow: false,
        reason:
          'Applying patches or rewriting the index is blocked (it bypasses protected-file checks). Edit files directly.',
      };
    }
    for (const t of shellTargets(cmd, cwd)) {
      const hit = checkoutPath(t.path, '/', env);
      if (hit === null) continue;
      const { rel, root } = hit;
      if (touchesProtected(rel))
        return {
          allow: false,
          reason: `${rel || '.'} is or contains a protected path.`,
        };
      if (t.deleting) {
        const tests = isTestPath(rel) ? [rel] : env.testFilesUnder(rel, root);
        const testChanges = env.testChangesOf(root);
        const unexplained = tests.filter((f) => !testChanges.includes(f));
        if (unexplained.length) {
          return {
            allow: false,
            reason: `Deleting ${unexplained.slice(0, 3).join(', ')} needs a reason in docs/TEST_CHANGES.md first.`,
          };
        }
      }
    }
  }
  return { allow: true };
}
