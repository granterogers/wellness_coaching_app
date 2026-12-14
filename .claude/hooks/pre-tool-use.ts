import { readFileSync, existsSync } from 'node:fs';
import { decide, type HookInput } from './policy.ts';

const input = JSON.parse(readFileSync(0, 'utf8')) as HookInput & { cwd?: string };
const cwd = process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd();
const tc = `${cwd}/docs/TEST_CHANGES.md`;
const decision = decide(input, cwd, existsSync(tc) ? readFileSync(tc, 'utf8') : '');
if (!decision.allow) {
  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: decision.reason,
      },
    }),
  );
}
