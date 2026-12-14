# Progress

Living checklist. Update after every task. Plan: `docs/PLAN.md`.

## Open items waiting on the coach

- [ ] Coach email (the reply still had the `[YOUR EMAIL]` placeholder), needed in Phase 3.
- [ ] Calendly link and event type (placeholders in the reply), needed in Phase 6.
- [ ] Credentials, asked for step by step when needed (see `docs/SETUP.md`).

## Phase 1: Foundations, pipeline and spikes

- [x] 1.1 Plan docs
- [x] 1.2 SPA scaffold (PR #1, green in CI before review)
- [x] 1.3 Static checks
- [x] 1.4 CLAUDE.md, docs, agents, hooks
- [x] 1.5 Supabase skeleton + pgTAP guards (branch `claude/p1-supabase`, local pgTAP green)
- [~] 1.6 CI lanes + test-integrity + ci-gate. Independent review found critical holes (no
      pipefail, so the integrity check can never fail; PR-controlled workflows; stale-merge race;
      hook gaps). Fixes are on `claude/p1-scaffold-fixes-wip`. **Blocked:** three protected files
      need the coach's OK (`test-integrity.yml`, `scripts/test-integrity/check.ts`,
      `.claude/hooks/policy.test.ts`). Proposals and their passing tests are in the session
      scratchpad `proposals/`. PR #1 must not merge before this.
- [ ] 1.7 Pages preview deploys (needs Cloudflare secrets)
- [~] 1.8 Web-push spike: Deno half green locally; Edge Runtime half runs in CI (`db + functions`)
- [x] 1.9 configure-auth / gen-vapid (branch `claude/p1-scripts`); make-coach.sql moves to Phase 3
- [x] 1.10 release-please, Dependabot, gitleaks, keep-alive (branch `claude/p1-repo-hygiene`)

Branch stack (unmerged): p1-scaffold (PR #1) ← p1-supabase ← p1-scripts ← p1-repo-hygiene.

Exit: fast + full lanes green on an empty app; spike results in DECISIONS.md.

## Phase 2–7

Not started.

## Diagnoses (failures after 3 attempts)

None yet.
