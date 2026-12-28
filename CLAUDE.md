# Grant Rogers Wellness: client & coach PWA

Invite-only wellness coaching PWA. Vite + React + TS (strict) SPA on Cloudflare Pages;
Supabase (London) with RLS as the security boundary. Full brief: `COACH_APP_BUILD_PROMPT.md`.
Status: `PROGRESS.md` (read first after /clear). Plan: `docs/PLAN.md`.

## Commands

| Task                                               | Command                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------- |
| Dev server                                         | `pnpm dev`                                                                |
| Fast lane (static + unit, what the Stop hook runs) | `pnpm test:fast`                                                          |
| Unit tests / coverage                              | `pnpm test:unit` / `pnpm test:coverage`                                   |
| Build + bundle budget                              | `pnpm build && pnpm check:bundle`                                         |
| E2E (needs `pnpm build:e2e`)                       | `pnpm test:e2e` (`--project=desktop-chromium` locally; WebKit runs in CI) |
| Local Supabase                                     | `pnpm db:start` (Docker; start `dockerd` first in cloud sessions)         |
| Reset DB + seed                                    | `pnpm db:reset`                                                           |
| pgTAP                                              | `pnpm db:test`                                                            |
| Integrity check vs main                            | `node scripts/test-integrity/check.ts`                                    |
| Lint workflows                                     | `actionlint`                                                              |

## Hard rules

1. **Design tokens only.** No raw hex, `rgb()`, `oklch()` or `px` outside
   `src/styles/tokens.css` (`pnpm check:tokens`).
2. **Client code never imports coach code** (`src/client`, `src/shared`, `src/adapters` →
   never `src/coach`). Enforced by ESLint and the bundle check.
3. **Every new table gets RLS, explicit policies and pgTAP tests**, including negative cases.
   Run the `rls-auditor` subagent on every `supabase/` change.
4. **Every copy key exists in English and Spanish** (`pnpm check:i18n`). British English,
   neutral Spanish with tú. Warm, short, never guilt-inducing.
5. **Mobile-first** for client screens; the coach area is desktop-first.
6. **Never weaken tests.** No deleting/skipping, no `.only/.skip/.fixme/.fail`, no retries, no
   lowered thresholds, no baseline updates to hide regressions. A genuinely wrong test gets an
   entry in `docs/TEST_CHANGES.md` and the PR description. `test-integrity` enforces this.
7. **£0/month.** Anything that could cost money: stop and ask the coach. Approved exceptions are
   listed in `docs/DECISIONS.md` (currently: the coach's Calendly Standard plan).
8. **No service-role key in the front end or repo.** Privileged work runs in Edge Functions or
   `SECURITY DEFINER` functions with `set search_path = ''`.
9. **No client data in logs**, no third-party analytics.
10. Pure domain logic (cadence, consistency, rest days, flags, time zones) lives in
    `src/shared` with ≥90% coverage and property tests.

## Workflow

- Plan → build → verify. A task is done only when its check passes.
- Short-lived branch → PR (draft = fast lane; ready = full lane) → squash-merge only when
  `ci-gate` is green on the head commit (`scripts/merge-when-green.sh`). Never merge red.
- Conventional Commits, one concern per PR.
- After each task: update `PROGRESS.md`. After each UI task: run the `design-critic` subagent.
  Before merging: run the `reviewer` subagent on the diff.
- CI failure: read the logs (`gh api .../actions/runs/<id>/jobs`, job logs), fix the root cause,
  max 3 attempts, then write a diagnosis in `PROGRESS.md` and move on.
- Platform facts: check at build time, record in `docs/DECISIONS.md`.

## Hub handoff

After each merged change that matters to Grant (a release, a new feature, a decision or check he must
make, a problem in production), send a short handoff to the business hub,
`granterogers/wellness_business` (private):

1. Attach it with `add_repo` (owner `granterogers`, repo `wellness_business`, access `push`), pull,
   and add `inbox/<YYYY-MM-DD>-app-<topic>.md` in the handoff format of its `AI-GUIDE.md` §6: what
   changed, new to-dos for Grant, decisions he made, open questions. Commit as
   `Grant Rogers <22281706+granterogers@users.noreply.github.com>` and push. Edit no other file there.
2. If you can't push to the hub, append the same note to `HUB-HANDOFF.md` at the root of this repo.
   This repo is public: keep the note free of names, client details and anything private.

Routine work (tests, refactors, CI, small fixes) needs no handoff. Tell Grant in one line when one
is sent.

## Protected files (hooks block edits; changes need the coach)

`.github/workflows/test-integrity.yml`, `.github/workflows/integrity-gate.yml`,
`.github/workflows/baselines.yml`, `scripts/merge-when-green.sh`, `scripts/test-integrity/**`, `quality/thresholds.json`, `e2e/__baselines__/**`, `.claude/hooks/**`,
`.claude/settings.json`. Patch application and index rewriting are blocked too. Changes need the
coach's label (`docs/SETUP.md`). Never read secrets files.

## Reference

@docs/ARCHITECTURE.md
@docs/TESTING.md
@docs/design-direction.md
