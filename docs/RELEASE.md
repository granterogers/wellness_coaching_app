# Releases and deploys

## What a release does

Merging release-please's PR on `main` starts `release.yml`:

1. The full lane and the heavy lane on the release commit (in parallel). Either failing stops the
   release before anything is deployed.
2. `deploy.yml` for **staging**, then, only if that passed, for **production**, with no approval
   step since 2026-12-24 (DECISIONS; the coach can turn it back on, SETUP step 10). Each deploy:
   - production only: an encrypted backup of the database, kept 14 days as an artifact
     (`predeploy-…`), taken just before the migrations;
   - applies the migrations (`supabase db push`), printing the list first;
   - makes sure Vault holds `cron_secret` and `project_url`, and sets the functions' secrets from the
     environment (`scripts/deploy/secrets.sh`; names only in the log);
   - applies and then checks the Auth settings (`scripts/configure-auth.ts`);
   - deploys each Edge Function by name (`scripts/deploy/functions.ts`; never `push-selftest`);
   - builds the app with that environment's Supabase project, publishable key and push key, and
     checks the bundle budget;
   - publishes it to Cloudflare Pages, noting the deployment it replaces;
   - runs the smoke test (`scripts/deploy/smoke.ts` and `smoke.sql`): the new shell is served (eight times in a row, as
     Pages can answer with either deployment for a moment after an upload) under a
     policy naming this project, caching rules, Auth invite-only with email codes, the publishable key
     reads no rows, every function is there and refuses a stranger, the browser may call the five
     functions the app calls (their preflight from the app's origin), Vault and the seven scheduled jobs.

`Actions → deploy → Run workflow` deploys staging by hand (to try a fix). Production is deployed only
by a release.

## The first staging deploy

The smoke test can't sign in, so the functions that check a token (inviting, deleting an account,
playing a voice note) are only shown to be there, not to start. After the first staging deploy, and
whenever those functions change, the coach (or Claude with a test account) does each once on staging:
invite a test client, play one of their voice notes, delete the test account.

## When a deploy fails

- **The smoke test fails:** Pages is rolled back to the deployment it replaced, so clients keep the
  last good app. The job fails; read its log (one line per check, no data).
- **Migrations and functions are not rolled back.** Migrations only move forward; a function's old
  version isn't kept. Fix forward: a new migration or function fix, released again. So migrations and
  functions' requests and answers are written to work with the release before them: if Pages fails
  after the functions deployed, the old app meets the new back end (and installed apps are a release
  behind for a while anyway).
- **A migration that damaged data:** restore from the `predeploy-…` artifact (`docs/RESTORE.md`), at
  the migrations it names.
- A failure in staging stops the release before production; nothing there changes.

## Secrets and their reach

Everything a deploy needs lives in the GitHub environment named after its target, which only `main`
can use (SETUP step 10). Each secret goes only to the steps that use it. The database URL carries the
postgres password; the Supabase access token can manage every project in the account, so the coach
can revoke it (Supabase → Access Tokens) and make a new one at any time.
