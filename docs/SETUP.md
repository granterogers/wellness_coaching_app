# Setup steps for Grant

Numbered steps for the accounts and secrets only you can create. Claude asks for each one when
the build reaches it, so you don't need to do these in advance. Each step says where to click and
what to paste where. **Never paste a secret into chat**; add it as a GitHub secret.

_Status: steps are written out in full as each phase reaches them._

1. **Cloudflare account + Pages project** (needed for PR previews, Phase 1).
2. **Supabase account with `prod` and `staging` projects in London** (Phase 3). Claude sets the scheduled
   jobs' shared secret (`CRON_SECRET` and its Vault copy) itself at deploy; nothing for you to do.
3. **Resend + DNS records at GoDaddy for `mail.grantrogerswellness.com`** (Phase 3). The
   `invite-client` function then needs the Supabase secrets `RESEND_API_KEY` and, optionally,
   `EMAIL_REPLY_TO` (where client replies go); Claude sets `APP_URL` and `EMAIL_FROM`.
   Then your coach account, in each project (Claude tells you when):
   - Supabase → Authentication → Users → Add user → Create new user: your coach email, with
     **Auto Confirm User** ticked (no password needed).
   - Supabase → SQL Editor: paste `scripts/make-coach.sql`, put your email on the marked line, Run.
     It says "Coach set" when done. Do this the same day as the step above: the daily retention job
     deletes a sign-in account that still has no profile a week after it was made.
   - Open `/coach` in the app on your computer, sign in with the emailed code, then scan the QR code
     with an authenticator app on your phone (Google Authenticator, Microsoft Authenticator,
     1Password…) and type the 6-digit code it shows. From then on, `/coach` asks for that code once
     per sign-in.
   - **Lost phone or new authenticator:** Supabase → Authentication → Users → your user → delete the
     MFA factor. The next time you open `/coach` it offers the QR code again.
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
9. **Backups** (Phase 7, before real clients): about 20 minutes, on your own computer.
   - Install age (<https://github.com/FiloSottile/age#installation>; on a Mac with Homebrew:
     `brew install age`).
   - Run `age-keygen -o grant-backups.key`. It prints a line starting `Public key: age1…`.
   - Keep `grant-backups.key` safe and private: in your password manager, and a copy offline (a USB
     stick in a drawer). It is the only way to open a backup, and it must never go into the repo or
     a chat. If it's lost, the backups can't be opened.
   - Send Claude the public key (the `age1…` line). It is safe to share, and Claude adds it to
     `backup/age-recipients.txt`.
   - In GitHub: Settings → Environments → **New environment**, named `backups`. Under **Deployment
     branches and tags**, choose **Selected branches and tags** and add `main` (so a workflow on any
     other branch of this public repository can't read these secrets). Don't add required reviewers
     (backups run at night). Then **Add environment secret**, twice:
     - `PROD_DB_URL`: in Supabase (prod project) → Connect → **Session pooler** → the URI, with your
       database password in place of `[YOUR-PASSWORD]`. (Session pooler, because GitHub's runners
       can't reach the direct connection.)
     - `PROD_SERVICE_ROLE_KEY`: Supabase (prod) → Project Settings → API Keys → the secret key.
   - Once the first nightly backup has run, check your key opens it (Claude walks you through it):
     Actions → backup → the newest run → Artifacts → download `database-…`. GitHub gives you a `.zip`:
     unzip it, then run `age -d -i grant-backups.key database-….tar.gz.age | tar -tz`. It lists
     `.sql` files without writing any client data to your computer. That proves your key works.
   - Keep an eye on email from GitHub about failed `backup` runs (GitHub sends them to whoever last
     changed the workflow's schedule; ask Claude to check the runs if you never see one). GitHub also pauses scheduled
     workflows in a public repository after 60 days without a commit, and emails a warning first:
     if that email comes, open Actions → backup and press **Enable workflow** (keepalive too).

## When Claude asks you to apply a protective label

Some changes need your explicit sign-off, and only you can give it: the pipeline ignores these
labels when Claude applies them (its actions are marked as coming from the Claude app). Claude asks
in chat first, and explains why, before you ever need to do this.

| Label              | When Claude may ask                                                                          | What it allows                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `update-baselines` | A screen was intentionally redesigned, so its visual-regression screenshots must be replaced | Changed or deleted files under `e2e/__baselines__/`                                                    |
| `integrity-change` | The test-integrity check itself, its workflow, or the guardrail hooks need fixing            | Changes to `scripts/test-integrity/**`, `.github/workflows/test-integrity.yml` or `integrity-gate.yml` |

Either label also needs a matching entry in `docs/TEST_CHANGES.md`; Claude writes that.

**How to apply one (2 minutes, phone or computer):**

1. Open the pull request link Claude sends you (github.com, signed in as `granterogers`).
2. Read Claude's explanation in the PR description and check the `docs/TEST_CHANGES.md` entry.
3. On the right-hand side (on a phone: scroll to **Labels**), click the gear next to **Labels**.
4. Tick the label Claude named. If it doesn't exist yet, type its exact name and choose
   **Create new label**.
5. Click outside the menu to save. The `integrity-gate` check re-runs on its own within a minute.

Use the GitHub website or the GitHub mobile app, not a script or a token. A label applied through an
app such as Claude doesn't count, by design. If you change your mind, remove the label; the check
then fails again and the PR can't merge.
