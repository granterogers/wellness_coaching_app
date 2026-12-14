# Progress

Living checklist. Update after every task. Plan: `docs/PLAN.md`.

## Open items waiting on the coach

- [x] Coach email: received 2026-12-14 (`docs/DECISIONS.md`, "Coach account").
- [ ] Calendly link for the secret "Coaching session" event type, promised before Phase 6. Only that
      event type syncs; Discovery calls are ignored. Calendly Standard approved (`docs/DECISIONS.md`).
- [ ] Credentials, asked for step by step when needed (see `docs/SETUP.md`).

## Phase 1: Foundations, pipeline and spikes

- [x] 1.1 Plan docs
- [x] 1.2 SPA scaffold (PR #1, green in CI before review)
- [x] 1.3 Static checks
- [x] 1.4 CLAUDE.md, docs, agents, hooks
- [x] 1.5 Supabase skeleton + pgTAP guards (PR #3, merged; the trusted gate passed for real on it)
- [x] 1.6 CI lanes + test-integrity + ci-gate (PR #1; guardrail re-review fixes in PR #2, merged with
      the owner-approved one-off override recorded in `docs/TEST_CHANGES.md`)
- [ ] 1.7 Pages preview deploys (needs `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`)
- [~] 1.8 Web-push spike: Deno half green locally; Edge Runtime half runs in CI (`db + functions`)
- [~] 1.9 configure-auth / gen-vapid (PR #4, review fixes in); make-coach.sql moves to Phase 3
- [~] 1.10 release-please, Dependabot, gitleaks, keep-alive (branch `claude/p1-repo-hygiene`, PR next)
- [~] Baselines workflow (branch `claude/ci-baselines-workflow`): must be on `main` before the first
  visual-baseline PR can dispatch it.

Exit: fast + full lanes green on an empty app; spike results in DECISIONS.md.

## Phase 2: Design system

- [x] Tokens from the website + app tokens; every text/UI pair contrast-tested (branch `claude/p2-design-tokens`)
- [x] Self-hosted fonts with metric-matched fallbacks; logo icons; `docs/design-direction.md`
- [x] Orbit (per-practice arcs, property-tested geometry), practice + mood glyphs (branch `claude/p2-orbit`)
- [x] `/styleguide` state matrix, light/dark side by side, EN/ES
- [x] design-critic loop: blocker (orbit dash maths) and majors fixed; nothing above minor
- [x] Tints approved by the coach in chat on 2026-12-14: heather tint-7, deeper light honey, dark sage
- [ ] Visual baselines (need a CI-generated first set; `e2e/__baselines__/` is protected)
- [x] Lighthouse CI in the full lane against `vite preview` (thresholds from `quality/thresholds.json`; local: /today 100/100/100, /styleguide 96/100/100) (branch `claude/p2-quality`)
- [x] axe on `/styleguide` in EN and ES and `/today` in light and dark; fixed `<html lang>` not following the first language
- [ ] Styleguide preview deploy (needs Cloudflare, task 1.7)

## Phase 3–7

Not started.

## Diagnoses (failures after 3 attempts)

None yet.
