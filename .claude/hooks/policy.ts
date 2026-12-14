/**
 * Guardrail policy for Claude Code hooks (brief §4). Pure functions; unit-tested in policy.test.ts.
 */

export const PROTECTED_PATHS: RegExp[] = [
  /(^|\/)\.github\/workflows\/test-integrity\.yml$/,
  /(^|\/)scripts\/test-integrity\//,
  /(^|\/)quality\/thresholds\.json$/,
  /(^|\/)e2e\/__baselines__\//,
];

export const isEnvFile = (p: string): boolean => /(^|\/)\.env(\.|$)/.test(p) && !/\.env\.example$/.test(p);

export const isTestPath = (p: string): boolean =>
  /\.(test|spec)\.(ts|tsx|js|mjs)$/.test(p) || /(^|\/)supabase\/tests\//.test(p) || /_test\.ts$/.test(p);

export interface HookInput {
  tool_name: string;
  tool_input: { file_path?: string; command?: string; path?: string; pattern?: string };
}

export type Decision = { allow: true } | { allow: false; reason: string };

function relative(p: string, cwd: string): string {
  return p.startsWith(`${cwd}/`) ? p.slice(cwd.length + 1) : p;
}

/** Paths a shell command deletes via rm / git rm / unlink / mv-away. Best effort. */
export function deletedPaths(command: string): string[] {
  const out: string[] = [];
  for (const seg of command.split(/&&|\|\||;|\n/)) {
    const words = seg.trim().split(/\s+/);
    const i = words[0] === 'git' ? 1 : 0;
    if (['rm', 'unlink'].includes(words[i] ?? ''))
      out.push(...words.slice(i + 1).filter((w) => !w.startsWith('-')));
  }
  return out;
}

export function decide(input: HookInput, cwd: string, testChanges: string): Decision {
  const { tool_name, tool_input } = input;
  const file = tool_input.file_path ?? tool_input.path;

  if (file && ['Read', 'Grep', 'Glob'].includes(tool_name) && isEnvFile(relative(file, cwd))) {
    return { allow: false, reason: 'Reading .env files is blocked (secrets stay out of the session).' };
  }
  if (file && ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool_name)) {
    const rel = relative(file, cwd);
    if (PROTECTED_PATHS.some((re) => re.test(rel))) {
      return {
        allow: false,
        reason: `${rel} is protected (test integrity, thresholds or visual baselines). Ask the coach; see docs/TESTING.md.`,
      };
    }
  }
  if (tool_name === 'Bash' && tool_input.command) {
    const cmd = tool_input.command;
    if (/(^|[\s'"/=<])\.env(\.(?!example\b)[\w.-]+)?(?=$|[\s'";|)])/.test(cmd)) {
      return { allow: false, reason: 'Commands touching .env files are blocked.' };
    }
    for (const p of deletedPaths(cmd)) {
      const rel = relative(p, cwd);
      if (PROTECTED_PATHS.some((re) => re.test(rel))) {
        return { allow: false, reason: `${rel} is protected and cannot be deleted.` };
      }
      if (isTestPath(rel) && !testChanges.includes(rel)) {
        return { allow: false, reason: `Deleting ${rel} needs a reason in docs/TEST_CHANGES.md first.` };
      }
    }
    if (
      />\s*\S*(test-integrity\.yml|thresholds\.json|__baselines__)/.test(cmd) ||
      /\bsed\s+-i\b.*(test-integrity|thresholds\.json)/.test(cmd)
    ) {
      return { allow: false, reason: 'Writing to protected files from the shell is blocked.' };
    }
  }
  return { allow: true };
}
