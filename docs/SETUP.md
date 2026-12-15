# Setup steps for Grant

Numbered steps for the accounts and secrets only you can create. Claude asks for each one when
the build reaches it, so you don't need to do these in advance. Each step says where to click and
what to paste where. **Never paste a secret into chat**; add it as a GitHub secret.

_Status: steps are written out in full as each phase reaches them._

1. **Cloudflare account + Pages project** (needed for PR previews, Phase 1).
2. **Supabase account with `prod` and `staging` projects in London** (Phase 3).
3. **Resend + DNS records at GoDaddy for `mail.grantrogerswellness.com`** (Phase 3). The
   `invite-client` function then needs the Supabase secrets `RESEND_API_KEY` and, optionally,
   `EMAIL_REPLY_TO` (where client replies go); Claude sets `APP_URL` and `EMAIL_FROM`.
4. **Calendly personal access token** (Phase 6).
5. **Remaining GitHub secrets**: VAPID keys, age public key, smoke account, `BILLING_TOKEN`
   (optional, for the minutes reporter) (Phases 6–7).
6. **CNAME at GoDaddy: `app` → `<project>.pages.dev`** (Phase 7, at release).
7. **Keep-alive secrets** (Phase 3, with step 2): `STAGING_SUPABASE_URL`,
   `STAGING_SUPABASE_PUBLISHABLE_KEY`, `PROD_SUPABASE_URL`, `PROD_SUPABASE_PUBLISHABLE_KEY`. Only
   the public URL and the publishable (anon) key; never the secret or service-role key. Until they
   exist the `keepalive` workflow skips with a notice.
8. **Turn on releases** (Phase 7, before the first release):
   - Settings → Actions → General → Workflow permissions: tick **Allow GitHub Actions to create
     and approve pull requests**. (Workflows could then approve PRs too; nothing here relies on
     approvals, since merges go through `scripts/merge-when-green.sh`.)
   - Settings → Secrets and variables → Actions → Variables: add `RELEASE_ENABLED` = `true`. Until
     then the release job is skipped, so pushes to main don't fail on the setting above.
   - No token needed: Claude runs the release PR's checks by converting it to draft and back.

## When Claude asks you to apply a protective label

Some changes need your explicit sign-off, and only you can give it: the pipeline ignores these
labels when Claude applies them (its actions are marked as coming from the Claude app). Claude asks
in chat first, and explains why, before you ever need to do this.

| Label              | When Claude may ask                                                                                                                                                                                                       | What it allows                                                                                                                                                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `integrity-change` | New or replaced visual-regression screenshots (at most once per phase, or with a declared redesign; look at the before/after report first), or the test-integrity check, its workflows or the guardrail hooks need fixing | Added, changed or deleted files under `e2e/__baselines__/`; changes to `scripts/test-integrity/**`, `test-integrity.yml`, `integrity-gate.yml`, `.claude/hooks/**`, `.claude/settings.json`, `scripts/merge-when-green.sh` or `.github/workflows/baselines.yml` |

It also needs a matching entry in `docs/TEST_CHANGES.md`; Claude writes that. For screenshots,
first open the before/after report linked from the PR comment ("Visual baselines rendered on CI":
download the `visual-diff-*` files from the run and open `index.html`), and apply the label only
after Claude's last push to that PR. The old `update-baselines` label no longer counts.

**How to apply one (2 minutes; reviewing screenshots needs a computer to open the report):**

1. Open the pull request link Claude sends you (github.com, signed in as `granterogers`).
2. Read Claude's explanation in the PR description and check the `docs/TEST_CHANGES.md` entry.
3. On the right-hand side (on a phone: scroll to **Labels**), click the gear next to **Labels**.
4. Tick the label Claude named. If it doesn't exist yet, type its exact name and choose
   **Create new label**.
5. Click outside the menu to save. The `integrity-gate` check re-runs on its own within a minute.

Use the GitHub website or the GitHub mobile app, not a script or a token. A label applied through an
app such as Claude doesn't count, by design. If you change your mind, remove the label; the check
then fails again and the PR can't merge.
