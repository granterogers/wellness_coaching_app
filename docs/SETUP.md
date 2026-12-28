# Setup steps for Grant

Numbered steps for the accounts and secrets only you can create. Claude asks for each one when
the build reaches it, so you don't need to do these in advance. Each step says where to click and
what to paste where. **Never paste a secret into chat**; add it as a GitHub secret.

_Status: steps are written out in full as each phase reaches them._

1. **Cloudflare account + Pages project** (needed for PR previews, Phase 1).
2. **Supabase account with `prod` and `staging` projects in London** (Phase 3). Claude sets the scheduled
   jobs' shared secret (`CRON_SECRET` and its Vault copy) itself at deploy; nothing for you to do.
   In `prod` only, once: turn off Auth's audit log in the database (Authentication → the audit log
   setting, "Disable writing auth audit logs to project database" or its current name). It would keep
   a deleted client's email and IP address; there is no API for it, so the deploy can't do it.
3. **Resend + DNS records for `mail.grantrogerswellness.com`**, in the domain's Cloudflare zone (DNS
   moved there on 2026-12-28; GoDaddy is only the registrar) (Phase 3). The
   `invite-client` function then needs the Supabase secrets `RESEND_API_KEY` and, optionally,
   `EMAIL_REPLY_TO` (where client replies go); Claude sets `APP_URL` and `EMAIL_FROM`.
   Then your coach account, in each project (Claude tells you when):
   - Supabase → Authentication → Users → Add user → Create new user: your coach email, with
     **Auto Confirm User** ticked. The form needs a password: use a long random one from a password
     generator and don't keep it (the app signs in only with emailed codes).
   - Never use Supabase's own **Invite user** button: invite clients from the coach area, which sends
     the app's own invitation. Someone invited from Supabase can't get a sign-in code.
   - The sign-in emails (the 6-digit code, in English and Spanish) are in `supabase/templates/`, and
     every deploy applies them to the project, so don't edit them in Supabase: a deploy puts them back.
   - Supabase → SQL Editor: paste `scripts/make-coach.sql`, put your email on the marked line, Run.
     It says "Coach set" when done. Do this the same day as the step above: the daily retention job
     deletes a sign-in account that still has no profile a week after it was made.
   - Open `/coach` in the app on your computer, sign in with the emailed code, then scan the QR code
     with an authenticator app on your phone (Google Authenticator, Microsoft Authenticator,
     1Password…) and type the 6-digit code it shows. From then on, `/coach` asks for that code once
     per sign-in.
   - **Lost phone or new authenticator:** Supabase → Authentication → Users → your user → delete the
     MFA factor. The next time you open `/coach` it offers the QR code again.
4. **Calendly personal access token** (Phase 6). Optional: without the three `CALENDLY_` secrets the
   app runs with manual sessions only. The token and webhooks work on Calendly's Free plan too
   (DECISIONS, platform facts); only Calendly's own reminder workflows need a paid plan, and the app
   sends its own reminders. Skipped for now (2026-12-22, the coach's choice).
5. **Remaining GitHub secrets**: VAPID keys, age public key, smoke account, `BILLING_TOKEN`
   (optional, for the minutes reporter) (Phases 6–7).
6. **CNAME `app` → `<project>.pages.dev`**, in the domain's Cloudflare zone (at GoDaddy before
   2026-12-28) (Phase 7, at release). Use the address
   Cloudflare shows for the project: when `<project>.pages.dev` is taken it adds a suffix (production
   is `grw-4f7.pages.dev`; the project name stays `grw`, which is what `PAGES_PROJECT` takes).
   Since 2026-12-28 the domain's DNS is in its own Cloudflare account (the website moved there), so
   the `app` record goes through that zone. Its settings reach the app, and must stay:
   - Caching → Configuration → **Browser Cache TTL: Respect Existing Headers.** Any fixed value
     overrides the app's own caching (`/sw.js` must be `no-cache`); the deploy's smoke test fails on it.
   - Speed → **Rocket Loader off**: it rewrites the page's script tags, which the CSP refuses and the
     smoke test catches (the served shell must be the one built).
   - Scrape Shield → **Email Address Obfuscation off**: it rewrites any email address in a page and
     adds a Cloudflare script. The app's shell has none today, so the smoke test wouldn't notice it;
     keep it off all the same (the website wants it off too).
   - Don't delete the `app`, `send.mail`, `rsend.mail`, `resend._domainkey.mail` and `_dmarc` records:
     the app's address and its sign-in emails (Resend) depend on them.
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
   - Install age 1.3 or later (<https://github.com/FiloSottile/age#installation>; on a Mac with
     Homebrew: `brew install age`; on Windows, the release's `windows-amd64` zip).
   - Run `age-keygen -o grant-backups.key`. It prints a line starting `Public key: age1pq1…`: a
     post-quantum key, one line of about 1,960 characters (done 2026-12-23 on the coach's Windows PC,
     age 1.4.0).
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
     unzip it, then run `age -d -i grant-backups.key database-….tar.gz.age | tar -tzf -`. It lists
     `.sql` files without writing any client data to your computer. That proves your key works. On
     Windows, `docs/RESTORE.md` has the same steps for Command Prompt.
   - Keep an eye on email from GitHub about failed `backup` runs (GitHub sends them to whoever last
     changed the workflow's schedule; ask Claude to check the runs if you never see one). GitHub also pauses scheduled
     workflows in a public repository after 60 days without a commit, and emails a warning first:
     if that email comes, open Actions → backup and press **Enable workflow** (keepalive too).

10. **Deploying** (Phase 7, before the first release): about 40 minutes, once. Each release then
    deploys staging, checks it, and deploys production, by itself.
    - **Cloudflare** (dash.cloudflare.com): Workers & Pages → Create → Pages → **Upload assets**
      (never "Connect to Git"). Make two projects: `grw-staging` and `grw` (any names; tell Claude if
      you pick others). Upload any small file to create each; the release replaces it. In `grw` →
      Custom domains, add `app.grantrogerswellness.com` (step 6's CNAME). Then My Profile → API
      Tokens → Create Token → Custom token: permission **Account → Cloudflare Pages → Edit**, your
      account only. Copy the token, and your **Account ID** (Workers & Pages, right-hand side).
      Cloudflare can't limit a token to one Pages project, so staging's copy could also publish
      production: that's one reason both environments only accept `main`.
    - **Supabase**: Account (your avatar) → Access Tokens → Generate new token, twice:
      `github-deploy-staging` and `github-deploy-prod`. If Supabase offers to limit a token to one
      project, limit each to its own. For each project (staging and prod) note: the project ref (the
      20 letters in its URL), the **publishable** key (Project Settings → API Keys), and the Session
      pooler URI with the database password filled in (Connect → Session pooler), with
      `?sslmode=require` added at the end.
    - **Push keys**, once, on your computer in a clone of this repository: `pnpm install`, then
      `pnpm tsx scripts/gen-vapid.ts`. It prints a public key and writes the private pair to a file
      it names: the file's contents (after `VAPID_KEYS_JWK=`, without the surrounding quotes) are the
      secret below. Delete the file afterwards. Use the same pair for staging and production, or run
      it twice.
    - **GitHub**: Settings → Environments → New environment, twice: `staging` and `production`. In
      each, **Deployment branches and tags** → Selected → add `main`. For `production` you may also
      tick **Required reviewers** and add yourself: each release then waits for your click before it
      touches production (other releases queue behind it meanwhile). Since 2026-12-24 it is off, at
      the coach's request: a release that passes goes live on its own (DECISIONS). Then, in each environment:
      - Environment secrets: `SUPABASE_ACCESS_TOKEN` (that environment's token; one limited to its
        project works, with read and write on Project settings, Auth config, Edge Functions and Edge
        function secrets, as staging's is, plus **Realtime config** read and write so the deploy can
        turn off Realtime's public access; without it the deploy warns and you turn off "Allow public
        access" yourself in Realtime → Settings), `SUPABASE_DB_URL`
        (that project's pooler URI), `SUPABASE_ANON_KEY` (its publishable key),
        `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `RESEND_API_KEY`, `VAPID_KEYS_JWK`; and when
        you have them, `EMAIL_REPLY_TO`, `CALENDLY_TOKEN`, `CALENDLY_SIGNING_KEY` and
        `CALENDLY_COACH_ID` (production only for Calendly; step 4). No secret may contain a `'`.
      - Environment variables: `SUPABASE_PROJECT_REF` (that project's ref), `APP_URL`
        (`https://app.grantrogerswellness.com` for production, `https://grw-staging.pages.dev` for
        staging), `PAGES_PROJECT` (`grw` or `grw-staging`), `VAPID_PUBLIC_KEY` (the printed public
        key).
    - Then tell Claude. It runs the deploy to staging by hand first (Actions → deploy → Run workflow)
      and tells you what the smoke test found. Production follows with the first release (step 8).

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
