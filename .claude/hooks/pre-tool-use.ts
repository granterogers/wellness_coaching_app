// PreToolUse hook: applies .claude/hooks/policy.ts. Fails CLOSED: any error denies the call,
// including a policy.ts that fails to load (it is imported inside the try for that reason).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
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

try {
  const { decide, isTestPath } = await import('./policy.ts');
  const input = JSON.parse(readFileSync(0, 'utf8')) as HookInput & {
    cwd?: string;
  };
  const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
  const cwd = input.cwd ?? root;
  const tc = join(root, 'docs/TEST_CHANGES.md');
  const decision = decide(input, cwd, {
    root,
    testChanges: existsSync(tc) ? readFileSync(tc, 'utf8') : '',
    testFilesUnder: (rel) => testFilesUnder(root, rel, isTestPath),
  });
  if (!decision.allow) deny(decision.reason);
} catch (e) {
  deny(`Guardrail hook failed, so the call is blocked: ${(e as Error).message}`);
}
