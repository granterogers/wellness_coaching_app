# Restoring from a backup

For a real loss of production data. Claude can do every step except decrypting, which needs the
coach's private key (`grant-backups.key`). Backups are artifacts of the `backup` workflow, kept 14
days: `database-<date>.tar.gz.age` nightly, `voice-notes-<date>.tar.age` on Sundays.

## 1. Decrypt (the coach, on their own computer)

1. GitHub → Actions → backup → the run → Artifacts: download the newest `database-…` (and, if voice
   notes are needed, the newest `voice-notes-…`). GitHub wraps each in a `.zip`: unzip it first.
2. In a private folder (it will hold every client's data in plain text):

   ```bash
   mkdir db && age -d -i grant-backups.key database-YYYY-MM-DD.tar.gz.age | tar -xz -C db
   ```

   ```bash
   mkdir vn && age -d -i grant-backups.key voice-notes-YYYY-MM-DD.tar.age | tar -x -C vn
   ```

3. Hand the folders to whoever runs step 2 over a private channel (never the repo or a chat), and
   delete them from this computer once the restore is done.

## 2. Restore

1. A fresh Supabase project in London (or the old one emptied by Supabase support). Link it, then apply
   exactly the backup's migrations: the last line of `db/migrations.txt` names the last one.

   ```bash
   pnpm exec supabase db push --include-all
   ```

   If `main` has newer migrations than the backup, check out the commit whose last migration matches
   first (`restore.sh` refuses any difference).

2. The database (the session pooler URI of the new project; psql 17.6 or newer, which reads the
   `\restrict` lines pg_dump now writes):

   ```bash
   bash scripts/backup/restore.sh "<database url>" db
   ```

   It refuses a project that already holds data, loads everything in one transaction, and checks each
   table's row count. A failure names only the error code and the table, and restores nothing.

3. Then the voice notes (after the database: its restore brings back Storage's row for each file, and
   this fills in the bytes):

   ```bash
   SUPABASE_URL=<project url> SUPABASE_SERVICE_ROLE_KEY=<secret key> pnpm tsx scripts/backup/voice-notes.ts restore vn
   ```

## 3. What a restore doesn't bring back

- **Secrets.** Vault's `CRON_SECRET`, the Edge Functions' secrets (Resend, VAPID, Calendly) and the
  Calendly webhook: set them again as in the deploy (PROGRESS, "Deploy"), then redeploy the functions.
- **Anything after the backup.** Up to a day of data (a week for voice notes) is lost.
- **Deletions after the backup come back.** A client who deleted their account, or withdrew voice-note
  consent, after the backup was taken reappears. Nothing outside the database records who left, so the
  coach names anyone who left since the backup's date, and those accounts are deleted again before the
  app reopens.
- **Auth sessions.** Everyone signs in again.
