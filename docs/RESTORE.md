# Restoring from a backup

For a real loss of production data. **The coach runs every step on their own computer**, because a
decrypted backup holds every client's data in plain text and must not go anywhere else (not to
another person, not into a Claude session). Claude can explain each step and read the scripts' output
(which never prints client data), but never receives the folders. Backups are artifacts of the
`backup` workflow, kept 14 days: `database-<date>.tar.gz.age` nightly, `voice-notes-<date>.tar.age`
on Sundays.

Needs, on the coach's computer: age, Node with pnpm (a clone of this repository, `pnpm install`), and
psql 17.6 or newer.

## 1. Decrypt (the coach, on their own computer)

1. GitHub → Actions → backup → the run → Artifacts: download the newest `database-…` (and, if voice
   notes are needed, the newest `voice-notes-…`). GitHub wraps each in a `.zip`: unzip it first.
2. In a private folder (it will hold every client's data in plain text):

   ```bash
   mkdir db && age -d -i grant-backups.key database-YYYY-MM-DD.tar.gz.age | tar -xzf - -C db
   ```

   ```bash
   mkdir vn && age -d -i grant-backups.key voice-notes-YYYY-MM-DD.tar.age | tar -xf - -C vn
   ```

3. Keep the folders on this computer only, and delete them once the restore is done.

### On Windows (Command Prompt)

Windows 10 and 11 come with `tar`, which also opens GitHub's `.zip`. The backups are encrypted to a
post-quantum key, so age must be 1.3 or later (`age --version`). Replace `C:\path\to\grant-backups.key`
with where your key is, and the date with the backup's. If Command Prompt says `'age' is not
recognized`, use age's full path instead of `age`, for example `"C:\Tools\age\age.exe"`.

1. Unzip the download into a new folder and go there:

   ```bat
   cd %USERPROFILE%\Downloads
   mkdir backup-check
   tar -xf database-YYYY-MM-DD.zip -C backup-check
   cd backup-check
   ```

2. **To check the key opens it** (writes nothing decrypted to disk): this lists the files inside.
   age checks every byte as it decrypts, so a list ending with no error means the whole backup opens.

   ```bat
   age -d -i "C:\path\to\grant-backups.key" database-YYYY-MM-DD.tar.gz.age | tar -tzf -
   ```

   You should see `./roles.sql`, `./schema.sql`, `./data.sql`, `./migrations.txt`, `./counts.tsv`
   and `./SHA256SUMS`. "no identity matched any of the
   recipients" means it's the wrong key file.

3. **To restore**, decrypt into a folder (this one holds client data in plain text):

   ```bat
   mkdir db
   age -d -i "C:\path\to\grant-backups.key" database-YYYY-MM-DD.tar.gz.age | tar -xzf - -C db
   ```

   For voice notes, unzip their download into the same folder, then decrypt them into their own (no
   `z` this time: they aren't gzipped):

   ```bat
   tar -xf ..\voice-notes-YYYY-MM-DD.zip
   mkdir vn
   age -d -i "C:\path\to\grant-backups.key" voice-notes-YYYY-MM-DD.tar.age | tar -xf - -C vn
   ```

4. When you're done, delete what you unpacked: `cd .. && rmdir /s /q backup-check`.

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

   Practice recordings (`practice-audio`) are not backed up: they are the coach's own files, kept
   by the coach. The database restore brings back their Storage rows without the bytes, so ask the
   coach to upload each recording again in the library (a new file each time, which replaces the old
   name on the practice); until then those practices play no recording. The orphaned rows can be
   removed in the Supabase dashboard's Storage page.

   Practice demo videos (`practice-video`, DECISIONS 2026-12-29) are not backed up either, for the
   same reason: their Storage rows come back without the bytes, and `practices.video_path` still names
   them. Step 4's script clears every `video_path` (no "Watch how" shows until the coach adds the video
   again in the library) and removes those Storage rows, so they count against no room.

   Video notes (`video-notes`) are not backed up either (DECISIONS 2026-12-28): their rows and Storage
   rows come back without the bytes, so the coach's player says it can't play them, and the hourly
   purge removes each 30 days after it was sent (or remove them in the dashboard's Storage page).

   Profile photos (`profile-photos`) are not backed up either (DECISIONS 2026-12-29): their Storage
   rows come back without the bytes, and `profiles.avatar_path` still names them. Step 4's script
   clears every `avatar_path` (the client's initial shows; they can add a photo again in Me) and
   removes those Storage rows.

4. Then, before the app reopens, withdraw every client's health-data consent (the backup can't know
   about a withdrawal made since):

   ```bash
   psql "<database url>" -X -q -At -f scripts/backup/after-restore.sql
   ```

   It also clears every profile photo and every practice's demo video (step 3), and prints how many.
   The coach adds the demo videos again in the library. The coach then emails every client: there was a
   restore, please give consent again in Me if you'd like to carry on (and add your photo again if you
   had one), and if you had deleted your account or withdrawn a consent recently, please do it
   again (or tell me).

## 3. What a restore doesn't bring back

- **Secrets.** Vault's `CRON_SECRET`, the Edge Functions' secrets (Resend, VAPID, Calendly) and the
  Calendly webhook: set them again as in the deploy (PROGRESS, "Deploy"), then redeploy the functions.
- **Anything after the backup.** Up to a day of data (a week for voice notes) is lost. Video notes'
  files, practice recordings and demo videos, and profile photos are never backed up (step 3).
- **Deletions and withdrawals after the backup come back.** Nothing outside the database records
  them. Step 2.4 withdraws every health-data consent, so nothing health-related is shown until each
  client confirms; the email asks anyone who left or withdrew to do it again. A deleted account the
  coach remembers is deleted again at once.
- **Auth sessions.** Everyone signs in again.
