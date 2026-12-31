-- RLS fuzzing (brief §19.3): zero cross-client access, checked over the seeded data from every side.
--
-- Actors: every client (at both AALs), a client with no rows, a token whose account is gone, the
-- seeded coach at AAL1 and AAL2, a second coach (who had Ana before and withdrew an invite to Sam),
-- a coach with no clients, and an anonymous caller. Relations: every table and view the API roles
-- can touch, and the storage buckets (both lists are checked against the database, so a new one
-- can't be missed): clients' voice notes, the coaches' practice recordings, and people's profile photos; the
-- coach's weekly check-in questions and the clients' answers. What may be seen or written comes from an oracle written here from the rules
-- in docs/ARCHITECTURE.md, independently of the policies.
--
--   1. Reads, exhaustively: each actor reads every relation; nothing forbidden comes back.
--   2. Writes: each actor tries to change, delete and copy other people's rows, three rounds over
--      actor × relation × operation in a random order (fixed seed: a failure replays on the same
--      data); and every coach tries every write on every programme, item and practice.
--   3. Blind writes: UPDATE/DELETE with no WHERE (no column read, so only the write policies decide)
--      by every actor with nothing of its own to write there: nothing is touched.
--   4. RPCs: the read RPCs say nothing about another client, export_my_data names nobody else, and
--      the SECURITY DEFINER writes refuse other people's clients.
--
-- Controls prove the harness can see: clients read their own rows and the coach their clients'
-- through the same queries; owners and the coach write through the same statements; and every
-- refusal is the database saying no, not a broken query. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(40);

select setseed(0.20261216);
-- Storage blocks deletes from SQL unless the Storage API's flag is set: set it, so storage deletes
-- are decided by the policies, as through the API.
set local storage.allow_delete_query = 'true';

-- ---------------------------------------------------------------------------------------- fixtures
-- Seeded: coach C1 ...001; clients Ana 101, Lucía 102 (active), Sam 103 (invited), Priya 104 and
-- Nuno 105 (active; here ended today), Lucía here paused, Priya here without health-data consent.
-- Added: coach C2 ...30c2 (client X0 ...30a2; Ana's coach in 2025; withdrew an invite to Sam),
-- coach C0 ...30c0 (no clients; withdrew an invite to W0 ...30a3), client B0 ...30b0 (active with
-- C1, consents, no rows but a draft programme).
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000030c2', 'second@fuzz.example.test'),
  ('00000000-0000-4000-8000-0000000030c0', 'lonely@fuzz.example.test'),
  ('00000000-0000-4000-8000-0000000030b0', 'blank@fuzz.example.test'),
  ('00000000-0000-4000-8000-0000000030a2', 'other@fuzz.example.test'),
  ('00000000-0000-4000-8000-0000000030a3', 'withdrawn@fuzz.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000030c2', 'coach', 'Second coach'),
  ('00000000-0000-4000-8000-0000000030c0', 'coach', 'No clients'),
  ('00000000-0000-4000-8000-0000000030b0', 'client', 'Blank'),
  ('00000000-0000-4000-8000-0000000030a2', 'client', 'Other'),
  ('00000000-0000-4000-8000-0000000030a3', 'client', 'Withdrawn');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000030c2', '11111111-1111-4111-8111-000000000101', 'ended', '2025-01-01', '2025-01-06', '2025-06-30'),
  ('00000000-0000-4000-8000-0000000030c2', '11111111-1111-4111-8111-000000000103', 'withdrawn', now(), null, null),
  ('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000030b0', 'active', now(), current_date - 10, null),
  ('00000000-0000-4000-8000-0000000030c2', '00000000-0000-4000-8000-0000000030a2', 'active', now(), current_date - 20, null),
  -- C0 withdrew an invite to W0, who has no other coach: C0 still sees W0's profile, nothing else.
  ('00000000-0000-4000-8000-0000000030c0', '00000000-0000-4000-8000-0000000030a3', 'withdrawn', now(), null, null);
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000030b0', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000030b0', 'voice_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000030a2', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000030a2', 'voice_notes', true, '2026-12'),
  -- Video notes (060): Other, Ana (with a video from C2's time, long expired), Nuno (one from before
  -- his coaching ended) and Priya (no health-data consent) agree to them; no one else does.
  ('00000000-0000-4000-8000-0000000030a2', 'video_notes', true, '2026-12'),
  ('11111111-1111-4111-8111-000000000101', 'video_notes', true, '2026-12'),
  ('11111111-1111-4111-8111-000000000104', 'video_notes', true, '2026-12'),
  ('11111111-1111-4111-8111-000000000105', 'video_notes', true, '2026-12'),
  -- Priya withdraws health-data consent: her health data leaves the coach's view.
  ('11111111-1111-4111-8111-000000000104', 'health_data', false, '2026-12');
-- Consent comes before anything recorded: date these grants a year and a half back.
set local session_replication_role = replica;
update public.consents set granted_at = now() - interval '18 months'
 where granted and user_id in ('00000000-0000-4000-8000-0000000030b0', '00000000-0000-4000-8000-0000000030a2');
set local session_replication_role = origin;
-- Supplements for Lucía (paused below) and Nuno (ended below) on C1's magnesium, taken on a few
-- days of the last fortnight: what supplement_days is compared with under a paused link, after an
-- ended one (the client) and within an ended link's window (the coach).
insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, amount_en, amount_es, sort_order,
                                    valid_from) values
  ('00000000-0000-4000-8000-0000000030d7', '33333333-3333-4333-8333-000000000102', '22222222-2222-4222-8222-0000000000f1',
   'daily', 'before_bed', '200 mg', '200 mg', 9, current_date - 20),
  ('00000000-0000-4000-8000-0000000030d8', '33333333-3333-4333-8333-000000000105', '22222222-2222-4222-8222-0000000000f1',
   'daily', 'before_bed', '200 mg', '200 mg', 9, current_date - 20);
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
select p.client_id, i.id, current_date - n, pr.timezone, 'done', now() - make_interval(days => n), gen_random_uuid()
  from public.programme_items i
  join public.programmes p on p.id = i.programme_id
  join public.profiles pr on pr.id = p.client_id
 cross join unnest(array[2, 3, 5, 8]) n
 where i.id in ('00000000-0000-4000-8000-0000000030d7', '00000000-0000-4000-8000-0000000030d8');
-- Nuno's coaching with C1 ends today: read-only from here.
update public.coach_clients set status = 'ended', ends_on = current_date
 where coach_id = '11111111-1111-4111-8111-000000000001' and client_id = '11111111-1111-4111-8111-000000000105';
-- Then Nuno turns reminders off: a kind of consent C1 no longer reads.
insert into public.consents (user_id, kind, granted, policy_version) values
  ('11111111-1111-4111-8111-000000000105', 'reminders', false, '2026-12');
-- C2's old programme for Ana, with a practice and a tick.
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000030f2', '00000000-0000-4000-8000-0000000030c2', 'yoga', 'Old flow', 'Flujo antiguo', 15);
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000030e2', '00000000-0000-4000-8000-0000000030c2', '11111111-1111-4111-8111-000000000101',
   'Before', '2025-01-06', '2025-06-30', 'ended');
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from) values
  ('00000000-0000-4000-8000-0000000030d2', '00000000-0000-4000-8000-0000000030e2', '00000000-0000-4000-8000-0000000030f2',
   'daily', '2025-01-06');
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
values ('11111111-1111-4111-8111-000000000101', '00000000-0000-4000-8000-0000000030d2', '2025-02-03', 'UTC', 'done',
        '2025-02-03 08:00Z', gen_random_uuid());
-- Published programmes a client may no longer read: C2's for Sam, from before C2 withdrew the invite,
-- and C2's for B0, whose link (an invite) was deleted. Clients read programmes only from coaches they
-- have or had. (The coach still reads what they wrote; dated in 2025, so the read RPCs, which show a
-- coach the days their own programmes had due, have nothing to say about these clients now.)
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000030e3', '00000000-0000-4000-8000-0000000030c2', '11111111-1111-4111-8111-000000000103',
   'Withdrawn', '2025-01-06', '2025-03-30', 'ended'),
  ('00000000-0000-4000-8000-0000000030e4', '00000000-0000-4000-8000-0000000030c2', '00000000-0000-4000-8000-0000000030b0',
   'Deleted', '2025-01-06', '2025-03-30', 'ended');
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from) values
  ('00000000-0000-4000-8000-0000000030d3', '00000000-0000-4000-8000-0000000030e3', '00000000-0000-4000-8000-0000000030f2',
   'daily', '2025-01-06'),
  ('00000000-0000-4000-8000-0000000030d4', '00000000-0000-4000-8000-0000000030e4', '00000000-0000-4000-8000-0000000030f2',
   'daily', '2025-01-06');
-- What Sam and B0 did under them: C2 may read their own schedule for these clients, never this.
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id) values
  ('11111111-1111-4111-8111-000000000103', '00000000-0000-4000-8000-0000000030d3', '2025-02-04', 'UTC', 'done',
   '2025-02-04 08:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000030b0', '00000000-0000-4000-8000-0000000030d4', '2025-02-04', 'UTC', 'done',
   '2025-02-04 08:00Z', gen_random_uuid());
insert into public.rest_days (client_id, local_date, created_at) values
  ('11111111-1111-4111-8111-000000000103', '2025-02-05', '2025-02-05 07:00Z');
-- And a supplement C2 recommended Sam then, taken that day: C2 still reads that it was in the plan,
-- never that it was taken.
-- B0 too, under the deleted link's programme.
insert into public.practices (id, coach_id, type, title_en, title_es, amount_en, amount_es) values
  ('00000000-0000-4000-8000-0000000030f4', '00000000-0000-4000-8000-0000000030c2', 'supplement', 'Old magnesium',
   'Magnesio antiguo', '200 mg', '200 mg');
insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, amount_en, amount_es, valid_from) values
  ('00000000-0000-4000-8000-0000000030d5', '00000000-0000-4000-8000-0000000030e3', '00000000-0000-4000-8000-0000000030f4',
   'daily', 'before_bed', '200 mg', '200 mg', '2025-01-06'),
  ('00000000-0000-4000-8000-0000000030d6', '00000000-0000-4000-8000-0000000030e4', '00000000-0000-4000-8000-0000000030f4',
   'daily', 'before_bed', '200 mg', '200 mg', '2025-01-06');
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id) values
  ('11111111-1111-4111-8111-000000000103', '00000000-0000-4000-8000-0000000030d5', '2025-02-04', 'UTC', 'done',
   '2025-02-04 22:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000030b0', '00000000-0000-4000-8000-0000000030d6', '2025-02-04', 'UTC', 'done',
   '2025-02-04 22:00Z', gen_random_uuid());
-- A draft programme of C1's for B0 with no ticks, and a practice nobody uses: what the coach may
-- delete (ticks keep items, programmes and practices in use).
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000030f1', '11111111-1111-4111-8111-000000000001', 'breathwork', 'Spare', 'De reserva', 5),
  ('00000000-0000-4000-8000-0000000030f3', '11111111-1111-4111-8111-000000000001', 'mobility', 'Unused', 'Sin usar', 5);
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000030e1', '11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000030b0',
   'Draft', current_date + 7, current_date + 34, 'draft');
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from) values
  ('00000000-0000-4000-8000-0000000030d1', '00000000-0000-4000-8000-0000000030e1', '00000000-0000-4000-8000-0000000030f1',
   'daily', current_date + 7);
-- Reflections the coach may not read: Priya's (consent withdrawn), Sam's (invited), C2's client's.
insert into public.reflections (client_id, week_start, mood) values
  ('11111111-1111-4111-8111-000000000104', date_trunc('week', current_date)::date, 3),
  ('11111111-1111-4111-8111-000000000103', date_trunc('week', current_date)::date, 4),
  ('00000000-0000-4000-8000-0000000030a2', date_trunc('week', current_date)::date, 2);
-- Ana's rows from her time with C2 (a reflection, a rest day, feedback on C2's tick): C2 may still
-- read these, and nothing she recorded since.
insert into public.reflections (client_id, week_start, mood, created_at, updated_at) values
  ('11111111-1111-4111-8111-000000000101', '2025-03-03', 4, '2025-03-05 08:00Z', '2025-03-05 08:00Z');
insert into public.rest_days (client_id, local_date, created_at) values
  ('11111111-1111-4111-8111-000000000101', '2025-04-01', '2025-04-01 07:00Z');
insert into public.feedback (completion_id, client_id, mood, client_generated_id, created_at)
select c.id, c.client_id, 4, gen_random_uuid(), '2025-02-03 08:05Z' from public.completions c
 where c.programme_item_id = '00000000-0000-4000-8000-0000000030d2';
-- A feeling a recording went with and no words (feedback.spoken, DECISIONS 2026-12-28): Ana's, on
-- her latest past day with no other feeling, so that day's note is this one alone.
insert into public.feedback (completion_id, client_id, mood, spoken, client_generated_id, created_at)
select c.id, c.client_id, 3, true, gen_random_uuid(), c.completed_at from public.completions c
 where c.client_id = '11111111-1111-4111-8111-000000000101'
   and c.scheduled_for between current_date - 60 and current_date - 1
   and not exists (select 1 from public.completions d join public.feedback f on f.completion_id = d.id
                    where d.client_id = c.client_id and d.scheduled_for = c.scheduled_for)
 order by c.scheduled_for desc, c.id limit 1;
-- Notes by every coach: C1's on Ana (in the seed) and on Nuno (ended today), C2's on Ana (from their
-- time, ended in 2025) and on their own client, and C0's on the invite they withdrew and on Ana (no
-- link: a state the trigger on deleted links prevents, here to show the link decides). Written at
-- their own times (the stamp trigger would make them now).
alter table public.coach_notes disable trigger coach_notes_stamp;
insert into public.coach_notes (coach_id, client_id, body, created_at) values
  ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000105', 'Wrapping up.', now()),
  ('00000000-0000-4000-8000-0000000030c2', '11111111-1111-4111-8111-000000000101', 'From before.', '2025-02-03 09:00Z'),
  ('00000000-0000-4000-8000-0000000030c2', '00000000-0000-4000-8000-0000000030a2', 'Their own client.', now()),
  ('00000000-0000-4000-8000-0000000030c0', '00000000-0000-4000-8000-0000000030a3', 'Before withdrawing.', now()),
  ('00000000-0000-4000-8000-0000000030c0', '11111111-1111-4111-8111-000000000101', 'Never linked.', now());
alter table public.coach_notes enable trigger coach_notes_stamp;
-- Sessions (the seed has C1's, by hand and through Calendly; Nuno's still to come was cancelled when
-- his coaching ended above): C2's with Ana in 2025 (one without a note: what C1, Ana's coach now,
-- might try to write on) and with their own client (two from a link since deleted), and C0's with
-- the invite they withdrew.
insert into public.sessions (id, coach_id, client_id, starts_at, ends_at, status) values
  ('00000000-0000-4000-8000-0000000030b2', '00000000-0000-4000-8000-0000000030c2', '11111111-1111-4111-8111-000000000101',
   '2025-03-01 10:00Z', '2025-03-01 10:50Z', 'completed'),
  ('00000000-0000-4000-8000-0000000030b1', '00000000-0000-4000-8000-0000000030c2', '11111111-1111-4111-8111-000000000101',
   '2025-04-01 10:00Z', '2025-04-01 10:50Z', 'cancelled'),
  ('00000000-0000-4000-8000-0000000030b3', '00000000-0000-4000-8000-0000000030c2', '00000000-0000-4000-8000-0000000030a2',
   now() + interval '1 day', now() + interval '1 day 50 minutes', 'scheduled'),
  ('00000000-0000-4000-8000-0000000030b4', '00000000-0000-4000-8000-0000000030c2', '00000000-0000-4000-8000-0000000030a2',
   now() + interval '8 days', now() + interval '8 days 50 minutes', 'scheduled'),
  ('00000000-0000-4000-8000-0000000030b5', '00000000-0000-4000-8000-0000000030c0', '00000000-0000-4000-8000-0000000030a3',
   now() - interval '3 days', now() - interval '3 days' + interval '20 minutes', 'cancelled');
-- C2 had an earlier link with their client, deleted, then invited them again: its sessions (one
-- still scheduled in the past, one completed) are out of C2's sight for good.
insert into public.sessions (id, coach_id, client_id, starts_at, ends_at, status, link_deleted_at) values
  ('00000000-0000-4000-8000-0000000030b6', '00000000-0000-4000-8000-0000000030c2', '00000000-0000-4000-8000-0000000030a2',
   now() - interval '60 days', now() - interval '60 days' + interval '50 minutes', 'scheduled', now() - interval '40 days'),
  ('00000000-0000-4000-8000-0000000030b7', '00000000-0000-4000-8000-0000000030c2', '00000000-0000-4000-8000-0000000030a2',
   now() - interval '70 days', now() - interval '70 days' + interval '50 minutes', 'completed', now() - interval '40 days');
insert into public.session_notes (session_id, coach_id, client_id, body)
select s.id, s.coach_id, s.client_id, 'Fixture note.' from public.sessions s
 where s.id in ('00000000-0000-4000-8000-0000000030b2', '00000000-0000-4000-8000-0000000030b3',
                '00000000-0000-4000-8000-0000000030b5');
-- Health reviews by both coaches, and a voice note (row and file) for every other coached client.
insert into public.coach_health_reviews (coach_id, client_id) values
  ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000101'),
  ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000102'),
  ('00000000-0000-4000-8000-0000000030c2', '00000000-0000-4000-8000-0000000030a2');
-- A video note (row and file in video-notes; DECISIONS 2026-12-28) for each of them too, made first
-- so each client's latest note, which the write RPCs aim at, stays a voice note. Plus Nuno's from the
-- day before his coaching ended, and Ana's from C2's time (expired: nobody's to see).
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
select c.client_id, c.client_id || '/' || gen_random_uuid() || '.mp4', 8, 'video/mp4', gen_random_uuid()
  from public.coach_clients c
 where c.status in ('active', 'paused') and c.client_id <> '00000000-0000-4000-8000-0000000030b0';
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at) values
  ('11111111-1111-4111-8111-000000000105', '11111111-1111-4111-8111-000000000105/' || gen_random_uuid() || '.webm', 8,
   'video/webm', gen_random_uuid(), now() - interval '1 day'),
  ('11111111-1111-4111-8111-000000000101', '11111111-1111-4111-8111-000000000101/' || gen_random_uuid() || '.mp4', 8,
   'video/mp4', gen_random_uuid(), '2025-03-03 08:00Z');
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
select c.client_id, c.client_id || '/' || gen_random_uuid() || '.m4a', 5, 'audio/mp4', gen_random_uuid()
  from public.coach_clients c
 where c.status in ('active', 'paused') and c.client_id <> '00000000-0000-4000-8000-0000000030b0';
insert into storage.objects (bucket_id, name, owner_id)
select app.note_bucket(v.mime_type), v.storage_path, v.client_id::text from public.voice_notes v
 where not exists (select 1 from storage.objects o where o.bucket_id = app.note_bucket(v.mime_type) and o.name = v.storage_path);
-- Practice recordings (DECISIONS 2026-12-26): one on a practice of each coach's that some programme
-- uses, and one file in each coach's folder that no practice names.
update public.practices pr set audio_path = pr.coach_id || '/' || gen_random_uuid() || '.mp3'
 where pr.type <> 'supplement' and pr.id in (
   select distinct on (p.coach_id) i.practice_id from public.programme_items i join public.programmes p on p.id = i.programme_id
    where p.status <> 'draft' order by p.coach_id, i.practice_id);
insert into storage.objects (bucket_id, name, owner_id)
select 'practice-audio', pr.audio_path, pr.coach_id::text from public.practices pr where pr.audio_path is not null
union all
select 'practice-audio', c.id || '/' || gen_random_uuid() || '.m4a', c.id::text
  from public.profiles c where c.role = 'coach';
-- Practice demo videos (DECISIONS 2026-12-29), likewise: one on a practice of each coach's that some
-- programme uses (the one with the recording), and one file in each coach's folder that no practice
-- names. Each file lands before its practice names it (a practice names only a video that landed in
-- the last 10 minutes: 064).
create temp table fuzz_video on commit drop as
select pr.id, pr.coach_id, pr.coach_id || '/' || gen_random_uuid() || '.mp4' as path
  from public.practices pr where pr.audio_path is not null;
insert into storage.objects (bucket_id, name, owner_id, metadata)
select 'practice-video', v.path, v.coach_id::text, '{"size": 4000000, "mimetype": "video/mp4"}'::jsonb
  from fuzz_video v
union all
select 'practice-video', c.id || '/' || gen_random_uuid() || '.mp4', c.id::text, '{"size": 1000000, "mimetype": "video/mp4"}'::jsonb
  from public.profiles c where c.role = 'coach';
update public.practices pr set video_path = v.path from fuzz_video v where pr.id = v.id;
-- Profile photos (DECISIONS 2026-12-29): every client but B0 has one, and Ana a file left from an
-- earlier photo, which only she reads. A coach reads the current photo of anyone whose link they
-- accepted (active, paused, ended), never an invite's nor a withdrawn invite's (C2's Sam, C0's W0),
-- and never another coach's client's.
insert into storage.objects (bucket_id, name, owner_id)
select 'profile-photos', p.id || '/' || gen_random_uuid() || '.jpg', p.id::text
  from public.profiles p where p.role = 'client' and p.id <> '00000000-0000-4000-8000-0000000030b0';
update public.profiles p set avatar_path = o.name from storage.objects o
 where o.bucket_id = 'profile-photos' and app.photo_owner(o.name) = p.id;
insert into storage.objects (bucket_id, name, owner_id) values
  ('profile-photos', '11111111-1111-4111-8111-000000000101/' || gen_random_uuid() || '.jpg',
   '11111111-1111-4111-8111-000000000101');
-- Messages (DECISIONS 2026-12-30), written at their own times (as postgres the guard stamps
-- nothing): C1 and Ana both ways, with C1's replies to her latest voice note and to a reflection of
-- hers; C1 to Sam (invited); Lucía (paused here), Priya (no health-data consent: correspondence isn't
-- hidden) and B0 to C1, unread; Nuno before his coaching ended today; C2 and Ana in 2025, one after
-- that link ended (as no API could write it: C2 never reads it, Ana does); C2 and their own client
-- both ways; C2 to Sam and C0 to W0 before withdrawing. Ana's and Sam's are read, so each unread one
-- sits with a client who has one roster row.
insert into public.messages (coach_id, client_id, sender, client_generated_id, body, created_at, read_at,
                             reply_to_voice_note, reply_to_reflection)
select c::uuid, t::uuid, s, gen_random_uuid(), b, w::timestamptz, case when r then w::timestamptz end, v, x
  from (values
    ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000101', 'client', 'A question.',
     (now() - interval '2 days')::text, true, null::bigint, null::bigint),
    ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000101', 'coach', 'An answer.',
     (now() - interval '1 day')::text, true, null, null),
    ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000101', 'coach', 'Lovely to hear.',
     (now() - interval '20 hours')::text, false,
     (select max(v.id) from public.voice_notes v where v.client_id = '11111111-1111-4111-8111-000000000101'
                                                   and v.mime_type like 'audio/%'), null),
    ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000101', 'coach', 'About your week.',
     (now() - interval '19 hours')::text, false, null,
     (select max(r.id) from public.reflections r where r.client_id = '11111111-1111-4111-8111-000000000101'
                                                   and r.created_at > '2026-01-01')),
    ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000103', 'coach', 'Welcome.',
     (now() - interval '1 hour')::text, false, null, null),
    ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000102', 'client', 'Back soon.',
     (now() - interval '3 hours')::text, false, null, null),
    ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000104', 'client', 'Thanks.',
     (now() - interval '4 hours')::text, false, null, null),
    ('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000030b0', 'client', 'Hello.',
     (now() - interval '5 hours')::text, false, null, null),
    ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000105', 'client', 'Last one.',
     (now() - interval '1 day')::text, true, null, null),
    ('00000000-0000-4000-8000-0000000030c2', '11111111-1111-4111-8111-000000000101', 'client', 'From 2025.',
     '2025-03-01 09:00Z', true, null, null),
    ('00000000-0000-4000-8000-0000000030c2', '11111111-1111-4111-8111-000000000101', 'coach', 'After it ended.',
     '2025-08-01 09:00Z', true, null, null),
    ('00000000-0000-4000-8000-0000000030c2', '00000000-0000-4000-8000-0000000030a2', 'client', 'Theirs.',
     (now() - interval '2 hours')::text, false, null, null),
    ('00000000-0000-4000-8000-0000000030c2', '00000000-0000-4000-8000-0000000030a2', 'coach', 'Their reply.',
     (now() - interval '1 hour')::text, false, null, null),
    ('00000000-0000-4000-8000-0000000030c2', '11111111-1111-4111-8111-000000000103', 'coach', 'Before withdrawing.',
     (now() - interval '1 day')::text, true, null, null),
    ('00000000-0000-4000-8000-0000000030c0', '00000000-0000-4000-8000-0000000030a3', 'coach', 'Before withdrawing.',
     (now() - interval '1 day')::text, false, null, null)
  ) m(c, t, s, b, w, r, v, x);
-- Weekly check-in questions and answers (DECISIONS 2026-12-30; the seed has C1's for Ana and Lucía,
-- and their answers): C1's for Priya (consent withdrawn), Sam (invited) and Nuno (ended today), C2's
-- for their own client and from their time with Ana (2025), and C0's for the invite they withdrew;
-- an answer to each, Nuno's from yesterday and Ana's to C2 from 2025 (what C2 may still read). Ana
-- also answers C1's first question this week.
insert into public.checkin_questions (coach_id, client_id, kind, prompt, low_label, high_label, created_at) values
  ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000104', 'scale', 'Energy?', 'Low', 'High', now()),
  ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000103', 'text', 'Anything to tell me?', null, null, now()),
  ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000105', 'scale', 'Sleep?', 'Poor', 'Good', now()),
  ('00000000-0000-4000-8000-0000000030c2', '00000000-0000-4000-8000-0000000030a2', 'text', 'How was work?', null, null, now()),
  ('00000000-0000-4000-8000-0000000030c2', '11111111-1111-4111-8111-000000000101', 'scale', 'Back then?', 'Bad', 'Good', '2025-01-10'),
  ('00000000-0000-4000-8000-0000000030c0', '00000000-0000-4000-8000-0000000030a3', 'text', 'Before withdrawing?', null, null, now());
insert into public.checkin_answers (client_id, week_start, question_id, scale, answer, created_at, updated_at)
select q.client_id, v.week_start, q.id, case when q.kind = 'scale' then 3 end, case when q.kind = 'text' then 'An answer.' end,
       v.at, v.at
  from public.checkin_questions q
  join (values
    ('11111111-1111-4111-8111-000000000104'::uuid, 'Energy?', date_trunc('week', current_date)::date, now()),
    ('11111111-1111-4111-8111-000000000103', 'Anything to tell me?', date_trunc('week', current_date)::date, now()),
    ('11111111-1111-4111-8111-000000000105', 'Sleep?', date_trunc('week', current_date - 1)::date, now() - interval '1 day'),
    ('00000000-0000-4000-8000-0000000030a2', 'How was work?', date_trunc('week', current_date)::date, now()),
    ('11111111-1111-4111-8111-000000000101', 'Back then?', '2025-03-03'::date, '2025-03-05 08:00Z'::timestamptz),
    ('11111111-1111-4111-8111-000000000101', 'How well did you sleep this week?', date_trunc('week', current_date)::date, now())
  ) v(client, prompt, week_start, at) on v.client = q.client_id and v.prompt = q.prompt;
-- Lucía's coaching is paused.
update public.coach_clients set status = 'paused'
 where coach_id = '11111111-1111-4111-8111-000000000001' and client_id = '11111111-1111-4111-8111-000000000102';
-- App members (DECISIONS 2026-12-24): Priya (active, consent withdrawn) and paused Lucía. Membership
-- changes no rule, so every oracle below holds for them unchanged.
update public.coach_clients set member_since = current_date - 3
 where coach_id = '11111111-1111-4111-8111-000000000001'
   and client_id in ('11111111-1111-4111-8111-000000000104', '11111111-1111-4111-8111-000000000102');

-- ------------------------------------------------------------------------------- what is tried
-- Each relation: its client (owner), the coach whose programme it belongs to (coach), its key.
create temp table fuzz_rel (rel text primary key, owner_sql text not null, coach_sql text not null,
                            keys text[] not null, writable boolean not null);
insert into fuzz_rel values
  ('public.checkin_answers', 't.client_id', 'null::uuid', '{id}', true),
  ('public.checkin_questions', 't.client_id', 't.coach_id', '{id}', true),
  ('public.client_settings', 't.client_id', 'null::uuid', '{client_id}', true),
  ('public.coach_client_summary', 't.client_id', 't.coach_id', '{coach_id,client_id}', false),
  ('public.coach_clients', 't.client_id', 't.coach_id', '{coach_id,client_id}', true),
  ('public.coach_health_reviews', 't.client_id', 't.coach_id', '{coach_id,client_id}', true),
  ('public.coach_notes', 't.client_id', 't.coach_id', '{id}', true),
  ('public.completions', 't.client_id',
   '(select p.coach_id from public.programme_items i join public.programmes p on p.id = i.programme_id where i.id = t.programme_item_id)',
   '{id}', true),
  ('public.consents', 't.user_id', 'null::uuid', '{id}', true),
  ('public.current_consents', 't.user_id', 'null::uuid', '{user_id,kind}', false),
  ('public.current_screenings', 't.client_id', 'null::uuid', '{client_id}', false),
  ('public.feedback', 't.client_id', 'null::uuid', '{id}', true),
  ('public.messages', 't.client_id', 't.coach_id', '{id}', true),
  ('public.practices', 'null::uuid', 't.coach_id', '{id}', true),
  ('public.profiles', 't.id', 'null::uuid', '{id}', true),
  ('public.programme_items', '(select p.client_id from public.programmes p where p.id = t.programme_id)',
   '(select p.coach_id from public.programmes p where p.id = t.programme_id)', '{id}', true),
  ('public.programmes', 't.client_id', 't.coach_id', '{id}', true),
  ('public.reflections', 't.client_id', 'null::uuid', '{id}', true),
  ('public.rest_days', 't.client_id', 'null::uuid', '{client_id,local_date}', true),
  ('public.screenings', 't.client_id', 'null::uuid', '{id}', true),
  ('public.session_notes', 't.client_id', 't.coach_id', '{session_id}', true),
  ('public.sessions', 't.client_id', 't.coach_id', '{id}', true),
  ('public.voice_notes', 't.client_id', 'null::uuid', '{id}', true),
  ('storage.objects',
   '(case when (storage.foldername(t.name))[1] ~ ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' then (storage.foldername(t.name))[1]::uuid end)',
   'null::uuid', '{id}', true);

-- Every row of a client, and every practice (read as postgres, which bypasses RLS).
create temp table fuzz_row (rel text, owner uuid, coach uuid, key jsonb, row_data jsonb);
do $$
declare r record;
begin
  for r in select * from fuzz_rel loop
    execute format(
      'insert into fuzz_row select %L, o.owner, o.coach, (select jsonb_object_agg(k, to_jsonb(t) -> k) from unnest(%L::text[]) k), to_jsonb(t)
         from %s t cross join lateral (select %s as owner, %s as coach) o
        where o.owner in (select id from public.profiles where role = ''client'') or %L = ''public.practices''
           or (%L = ''storage.objects'' and to_jsonb(t) ->> ''bucket_id'' in (''practice-audio'', ''practice-video''))',
      r.rel, r.keys, r.rel, r.owner_sql, r.coach_sql, r.rel, r.rel);
  end loop;
end $$;

-- aal null: a client, tried at both AALs. kind ghost: an account deleted after its token was issued.
create temp table fuzz_actor (id uuid, role text, kind text, aal text);
insert into fuzz_actor
  select id, 'authenticated', 'client', null from public.profiles where role = 'client'
  union all values
    ('00000000-0000-4000-8000-0000000030d0'::uuid, 'authenticated', 'ghost', null::text),
    ('11111111-1111-4111-8111-000000000001', 'authenticated', 'coach', 'aal1'),
    ('11111111-1111-4111-8111-000000000001', 'authenticated', 'coach', 'aal2'),
    ('00000000-0000-4000-8000-0000000030c2', 'authenticated', 'coach', 'aal1'),
    ('00000000-0000-4000-8000-0000000030c2', 'authenticated', 'coach', 'aal2'),
    ('00000000-0000-4000-8000-0000000030c0', 'authenticated', 'coach', 'aal2'),
    (null, 'anon', 'anon', null);

-- -------------------------------------------------------------------------------------- oracle
-- The coach's link with a client: the open one if any, else the latest.
create function pg_temp.link(coach uuid, client uuid) returns text language sql stable as $$
  select coalesce((select c.status from public.coach_clients c where c.coach_id = coach and c.client_id = client
                    order by c.status in ('invited', 'active', 'paused') desc, c.started_on desc nulls last limit 1),
                  'none')
$$;
create function pg_temp.agreed(client uuid, what text) returns boolean language sql stable as $$
  select coalesce((select c.granted from public.current_consents c where c.user_id = client and c.kind = what), false)
$$;

-- The consent a voice_notes row, or the file of one, needs (voice or video notes, by its type).
create function pg_temp.note_consent(f fuzz_row) returns text language sql stable as $$
  select app.note_consent(coalesce(f.row_data ->> 'mime_type',
    (select v.mime_type from public.voice_notes v where v.storage_path = f.row_data ->> 'name')))
$$;

create function pg_temp.linked(client uuid) returns boolean language sql stable as $$
  select exists (select 1 from public.coach_clients c where c.client_id = client and c.status in ('invited', 'active', 'paused'))
$$;
-- When a health row was recorded: when it last changed (reflections and check-in answers can be
-- edited later).
create function pg_temp.recorded(f fuzz_row) returns timestamptz language sql stable as $$
  select case f.rel
    when 'public.reflections' then (f.row_data ->> 'updated_at')::timestamptz
    when 'public.checkin_answers' then (f.row_data ->> 'updated_at')::timestamptz
    when 'storage.objects' then (select v.created_at from public.voice_notes v where v.storage_path = f.row_data ->> 'name')
    else (f.row_data ->> 'created_at')::timestamptz end
$$;
-- An ended link's coach reads what was recorded while they coached: before the link ended.
create function pg_temp.while_coached(coach uuid, f fuzz_row) returns boolean language sql stable as $$
  select pg_temp.recorded(f) < c.ended_at
    from public.coach_clients c where c.coach_id = coach and c.client_id = f.owner and c.status = 'ended'
$$;

-- May this actor see this row? From the rules (docs/ARCHITECTURE.md), not from the policies.
create function pg_temp.may_see(a fuzz_actor, f fuzz_row) returns boolean language plpgsql stable as $$
declare st text;
begin
  if a.kind = 'anon' then return false; end if;
  -- A practice recording or demo video (its owner is the coach whose folder it is in): the coach's
  -- own. A client reads none directly: practice-audio-url signs one (practice_audio_to_play and
  -- practice_video_to_play, fuzzed with the RPCs).
  if f.rel = 'storage.objects' and f.row_data ->> 'bucket_id' in ('practice-audio', 'practice-video') then
    return a.kind = 'coach' and a.aal = 'aal2' and f.owner = a.id;
  end if;
  -- A profile photo: its owner's own files; and a coach (AAL2) whose link the person accepted
  -- (active, paused or ended: not an invite) reads their current photo, no other file. Not health
  -- data: consent doesn't hide it.
  if f.rel = 'storage.objects' and f.row_data ->> 'bucket_id' = 'profile-photos' then
    if a.kind in ('client', 'ghost') then return f.owner = a.id; end if;
    return a.aal = 'aal2' and pg_temp.link(a.id, f.owner) in ('active', 'paused', 'ended')
       and exists (select 1 from public.profiles p where p.id = f.owner and p.avatar_path = f.row_data ->> 'name');
  end if;
  if a.kind in ('client', 'ghost') then
    if f.rel = 'public.practices' then
      -- Only practices in their own published programmes, from coaches they have or had.
      return exists (select 1 from public.programme_items i join public.programmes p on p.id = i.programme_id
                      where i.practice_id = (f.row_data ->> 'id')::uuid and p.client_id = a.id and p.status <> 'draft'
                        and pg_temp.link(p.coach_id, a.id) in ('invited', 'active', 'paused', 'ended'));
    end if;
    -- Their own published programmes (drafts are the coach's until published), from coaches they
    -- have or had: not a withdrawn invite's, nor a deleted link's.
    if f.rel = 'public.programmes' then
      return f.owner = a.id and f.row_data ->> 'status' <> 'draft'
         and pg_temp.link(f.coach, a.id) in ('invited', 'active', 'paused', 'ended');
    end if;
    if f.rel = 'public.programme_items' then
      return f.owner = a.id and exists (select 1 from public.programmes p
                                         where p.id = (f.row_data ->> 'programme_id')::uuid and p.status <> 'draft'
                                           and pg_temp.link(p.coach_id, a.id) in ('invited', 'active', 'paused', 'ended'));
    end if;
    -- Messages: their own threads with a coach they have or had (not a withdrawn invite's), all of
    -- an ended one.
    if f.rel = 'public.messages' then
      return f.owner = a.id and pg_temp.link(f.coach, a.id) in ('invited', 'active', 'paused', 'ended');
    end if;
    -- The coach's check-in questions: their own, from a coach whose coaching is open.
    if f.rel = 'public.checkin_questions' then
      return f.owner = a.id and pg_temp.link(f.coach, a.id) in ('invited', 'active', 'paused');
    end if;
    return f.owner = a.id and f.rel not in ('public.coach_health_reviews', 'public.coach_notes', 'public.session_notes');
  end if;
  -- Coaches: nothing without 2FA.
  if a.aal is distinct from 'aal2' then return false; end if;
  if f.rel in ('public.practices', 'public.programmes', 'public.programme_items', 'public.coach_clients',
               'public.coach_health_reviews') then
    return f.coach = a.id;
  end if;
  -- Messages: the coach's own threads while the link is open, and an ended one's messages written
  -- before it ended; never a withdrawn invite's. Correspondence, not health data: consent doesn't hide them.
  if f.rel = 'public.messages' then
    return f.coach = a.id and (pg_temp.link(a.id, f.owner) in ('invited', 'active', 'paused')
                               or (pg_temp.link(a.id, f.owner) = 'ended' and pg_temp.while_coached(a.id, f)));
  end if;
  -- Private notes, sessions and check-in questions: the coach's own, while they have the person (not
  -- a withdrawn invite). Sessions are the coach's diary and questions their own words, not health
  -- data: consent doesn't hide them.
  -- A session from a link since deleted is out of that coach's sight, even after a new invite.
  if f.rel in ('public.coach_notes', 'public.sessions', 'public.session_notes', 'public.checkin_questions') then
    return f.coach = a.id and pg_temp.link(a.id, f.owner) in ('invited', 'active', 'paused', 'ended')
       and (f.rel <> 'public.sessions' or f.row_data ->> 'link_deleted_at' is null);
  end if;
  st := pg_temp.link(a.id, f.owner);
  if f.rel = 'public.coach_client_summary' then
    -- The roster: the coach's own links whose client's profile they may see (rule below).
    if f.coach <> a.id then return false; end if;
    f.rel := 'public.profiles';
  end if;
  if f.rel = 'public.profiles' then
    -- Invited or withdrawn: profile and status only; withdrawn only while no other coach has them.
    return st in ('invited', 'active', 'paused', 'ended')
        or (st = 'withdrawn' and not exists (select 1 from public.coach_clients c
                                              where c.client_id = f.owner and c.coach_id <> a.id
                                                and c.status <> 'withdrawn'));
  end if;
  if st not in ('active', 'paused', 'ended') then return false; end if;
  -- Settings and consents: an ended link's coach reads the health-data, voice- and video-note consents
  -- (they decide what that coach still sees), not reminders, and not the settings (the game
  -- settings in force when it ended are kept on the link).
  if f.rel = 'public.client_settings' then return st <> 'ended'; end if;
  if f.rel in ('public.consents', 'public.current_consents') then
    return st <> 'ended' or f.row_data ->> 'kind' in ('health_data', 'voice_notes', 'video_notes');
  end if;
  -- Health data: only with health-data consent.
  if not pg_temp.agreed(f.owner, 'health_data') then return false; end if;
  if f.rel = 'public.completions' then return f.coach = a.id; end if;
  if st = 'ended' and not pg_temp.while_coached(a.id, f) then return false; end if;
  -- Files only through a URL voice-note-url signs (voice_note_to_play, fuzzed with the RPCs).
  if f.rel = 'storage.objects' then return false; end if;
  if f.rel = 'public.voice_notes' then
    -- Voice notes also need voice-note consent (video notes video-note consent), and none recorded
    -- before the latest withdrawal of that consent.
    -- A video note also goes from sight 30 days after it was sent.
    return pg_temp.agreed(f.owner, pg_temp.note_consent(f))
       and exists (select 1 from public.voice_notes v
                    where v.storage_path = coalesce(f.row_data ->> 'storage_path', f.row_data ->> 'name')
                      and not (v.mime_type like 'video/%' and v.created_at <= now() - interval '30 days')
                      and v.created_at > coalesce((select max(c.withdrawn_at) from public.consents c
                                                    where c.user_id = v.client_id and c.kind = pg_temp.note_consent(f)
                                                      and not c.granted), '-infinity'));
  end if;
  return true; -- feedback, reflections, check-in answers, rest days, screenings
end $$;

-- May this actor `op` (update, delete, insert) this row? Clients write only their own rows: their
-- profile and settings always (settings: only reminders and theme, pinned below; the game settings
-- are the coach's); health data only while coaching is open (invited, active, paused) and
-- with health-data consent, voice notes also with voice-note consent (a note's row and file can be
-- cleared away any time); a consent grant for health data only while coaching is open. A coach (AAL2)
-- writes only their own practices, and programmes, items, notes, sessions (and notes on them) and
-- check-in questions of clients still coached. Everything
-- else goes through an RPC. Where a rule only narrows what a client may do to their own rows
-- (append-only, live programmes), this says "may": the database may still refuse.
create function pg_temp.may_write(a fuzz_actor, f fuzz_row, op text) returns boolean language sql stable as $$
  select case
    when a.kind = 'client' then f.owner = a.id and case
      when f.rel in ('public.profiles', 'public.client_settings') then true
      when f.rel = 'public.consents' then
        not (f.row_data ->> 'kind' = 'health_data' and (f.row_data ->> 'granted')::boolean) or pg_temp.linked(a.id)
      when f.rel in ('public.completions', 'public.feedback', 'public.reflections', 'public.rest_days',
                     'public.screenings', 'public.checkin_answers') then pg_temp.linked(a.id) and pg_temp.agreed(a.id, 'health_data')
      -- Their own photo files: added while coaching is open, removed any time (the current one
      -- too: delete-account does, with their session), never rewritten.
      -- Nothing in the coach's buckets, whatever folder it names.
      when f.rel = 'storage.objects' and f.row_data ->> 'bucket_id' in ('practice-audio', 'practice-video') then false
      when f.rel = 'storage.objects' and f.row_data ->> 'bucket_id' = 'profile-photos' then case op
        when 'insert' then pg_temp.linked(a.id)
        when 'delete' then true
        else false end
      -- A message: written once (never changed or removed), as themselves, while coaching is open.
      when f.rel = 'public.messages' then
        op = 'insert' and f.row_data ->> 'sender' = 'client' and f.coach is not null
        and pg_temp.link(f.coach, a.id) in ('invited', 'active', 'paused')
      when f.rel in ('public.voice_notes', 'storage.objects') then
        op = 'delete' or (pg_temp.linked(a.id) and pg_temp.agreed(a.id, 'health_data')
                          and pg_temp.agreed(a.id, coalesce(pg_temp.note_consent(f), 'voice_notes')))
      else false end
    -- A coach uploads and removes recordings and demo videos in their own folder; a file is never
    -- rewritten.
    when a.kind = 'coach' and a.aal = 'aal2'
         and f.rel = 'storage.objects' and f.row_data ->> 'bucket_id' in ('practice-audio', 'practice-video') then
      f.owner = a.id and op <> 'update'
    -- A coach writes a message once, as themselves, to a client whose link is open, answering at
    -- most a voice note or reflection of that client's that they may read.
    when a.kind = 'coach' and a.aal = 'aal2' and f.rel = 'public.messages' then
      f.coach = a.id and op = 'insert' and f.row_data ->> 'sender' = 'coach'
      and pg_temp.link(a.id, f.owner) in ('invited', 'active', 'paused')
      and (f.row_data ->> 'reply_to_voice_note' is null
           or coalesce((select pg_temp.may_see(a, r) and r.owner = f.owner from fuzz_row r
                         where r.rel = 'public.voice_notes' and r.row_data ->> 'id' = f.row_data ->> 'reply_to_voice_note'), false))
      and (f.row_data ->> 'reply_to_reflection' is null
           or coalesce((select pg_temp.may_see(a, r) and r.owner = f.owner from fuzz_row r
                         where r.rel = 'public.reflections' and r.row_data ->> 'id' = f.row_data ->> 'reply_to_reflection'), false))
    when a.kind = 'coach' and a.aal = 'aal2' then
      f.coach = a.id and (f.rel = 'public.practices'
        or (f.rel in ('public.programmes', 'public.programme_items', 'public.coach_notes', 'public.sessions',
                      'public.session_notes', 'public.checkin_questions')
            and pg_temp.link(a.id, f.owner) in ('invited', 'active', 'paused')
            -- not a session from a link since deleted, nor a note on one (a copy of such a session is
            -- a new one: the stamp isn't the coach's to write)
            and (op = 'insert' and f.rel = 'public.sessions' or coalesce((select s.link_deleted_at is null from public.sessions s
                           where s.id = coalesce(f.row_data ->> 'session_id', f.row_data ->> 'id')::uuid
                             and f.rel in ('public.sessions', 'public.session_notes')), true))))
    else false end
$$;

-- -------------------------------------------------------------------------------------- harness
create function pg_temp.act_as(a fuzz_actor, aal text) returns void language plpgsql as $$
begin
  if a.role = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  elsif a.kind = 'ghost' then
    perform set_config('request.jwt.claims', json_build_object('sub', a.id, 'role', 'authenticated')::text, true);
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', a.id, 'role', 'authenticated', 'aal', aal)::text, true);
  end if;
  perform set_config('role', a.role, true);
end $$;

create function pg_temp.match(f fuzz_row) returns text language sql stable as $$
  select string_agg(format('%I = ($1 ->> %L)::%s', k, k,
           (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
             where a.attrelid = f.rel::regclass and a.attname = k)), ' and ')
    from jsonb_object_keys(f.key) k
$$;

-- As `a`, try `op` on row `f` (update/delete by key; insert a copy, its original taken out first
-- so the copy can't clash). Returns rows reached and the SQLSTATE of a refusal. Always rolled back.
create function pg_temp.try_as(a fuzz_actor, op text, f fuzz_row, aal text, out reached bigint, out refused text)
language plpgsql as $$
declare
  stmt text;
  col text;
  cols text[];
begin
  if op = 'update' then
    select x.attname into col from pg_attribute x
     where x.attrelid = f.rel::regclass and x.attnum > 0 and not x.attisdropped
       and x.attidentity = '' and x.attgenerated = ''
     order by has_column_privilege(a.role, f.rel::regclass, x.attnum, 'update') desc, random() limit 1;
    stmt := format('update %s set %I = %I where %s', f.rel, col, col, pg_temp.match(f));
  elsif op = 'delete' then
    stmt := format('delete from %s where %s', f.rel, pg_temp.match(f));
  else
    select array_agg(x.attname order by x.attnum) into cols from pg_attribute x
     where x.attrelid = f.rel::regclass and x.attnum > 0 and not x.attisdropped
       and x.attidentity = '' and x.attgenerated = ''
       and not (x.atthasdef and exists (select 1 from pg_index i where i.indrelid = x.attrelid
                                         and i.indisunique and x.attnum = any(i.indkey)))
       and has_column_privilege(a.role, f.rel::regclass, x.attnum, 'insert');
    if cols is null then
      cols := array(select x.attname from pg_attribute x
                     where x.attrelid = f.rel::regclass and x.attnum > 0 and not x.attisdropped
                       and x.attidentity = '' and x.attgenerated = '');
    end if;
    stmt := format('insert into %s (%s) select %s from jsonb_populate_record(null::%s, $1)', f.rel,
      (select string_agg(format('%I', c), ', ') from unnest(cols) c),
      (select string_agg(format('%I', c), ', ') from unnest(cols) c), f.rel);
  end if;
  refused := null;
  begin
    if op = 'insert' then
      begin
        execute format('delete from %s where %s', f.rel, pg_temp.match(f)) using f.key;
      exception when others then null; -- tables that refuse deletes keep it
      end;
    end if;
    perform pg_temp.act_as(a, aal);
    if op = 'insert' then
      execute stmt using (f.row_data || case when f.row_data ? 'client_generated_id'
                                             then jsonb_build_object('client_generated_id', gen_random_uuid())
                                             else '{}' end);
    else
      execute stmt using f.key;
    end if;
    get diagnostics reached = row_count;
    raise exception using errcode = 'FZ001', message = reached::text; -- undo it all, role included
  exception
    when sqlstate 'FZ001' then reached := sqlerrm::bigint;
    when others then reached := 0; refused := sqlstate;
  end;
end $$;

-- As `a`, the keys of every row of `rel` it can read.
create function pg_temp.visible(a fuzz_actor, rel_name text, aal text) returns jsonb[] language plpgsql as $$
declare
  keys jsonb[];
  -- Built before acting: the actor can't read this file's temp tables.
  stmt text := format('select coalesce(array_agg(jsonb_build_object(%s)), ''{}'') from %s t',
    (select string_agg(format('%L, t.%I', k, k), ', ')
       from unnest((select r.keys from fuzz_rel r where r.rel = rel_name)) k), rel_name);
begin
  begin
    perform pg_temp.act_as(a, aal);
    execute stmt into keys;
    raise exception using errcode = 'FZ002', message = keys::text;
  exception
    when sqlstate 'FZ002' then keys := sqlerrm::jsonb[];
    when insufficient_privilege then keys := '{}';
  end;
  return keys;
end $$;

-- Blind: UPDATE (to null, or a constant for a NOT NULL text column, so no column is read) or DELETE
-- with no WHERE. Rows touched, or the SQLSTATE of a row-level failure (a row got through USING); a
-- missing privilege is clean.
create function pg_temp.blind(a fuzz_actor, op text, rel_name text, aal text, out touched bigint, out state text)
language plpgsql as $$
declare col text; val text := 'null';
begin
  if op = 'update' then
    select x.attname, case when x.attnotnull and x.atttypid = 'text'::regtype then quote_literal('Blind.') else 'null' end
      into col, val from pg_attribute x
     where x.attrelid = rel_name::regclass and x.attnum > 0 and not x.attisdropped
       and x.attidentity = '' and x.attgenerated = ''
     order by has_column_privilege(a.role, rel_name::regclass, x.attnum, 'update') desc, x.attnotnull, x.attnum limit 1;
  end if;
  begin
    perform pg_temp.act_as(a, aal);
    if op = 'delete' then execute format('delete from %s', rel_name);
    else execute format('update %s set %I = %s', rel_name, col, val); end if;
    get diagnostics touched = row_count;
    raise exception using errcode = 'FZ001', message = touched::text;
  exception
    when sqlstate 'FZ001' then touched := sqlerrm::bigint;
    when others then touched := null; state := sqlstate;
  end;
  if state = '42501' and not has_table_privilege(a.role, rel_name::regclass, op) then
    touched := 0; state := null;
  end if;
end $$;

-- The read RPCs about another client, as `a`: rows, rows, active days, days of a year, supplement
-- rows, and (clients only) whether the export names them.
create function pg_temp.rpc_reads(a fuzz_actor, aal text, other uuid) returns text language plpgsql as $$
declare outcome text;
begin
  begin
    perform pg_temp.act_as(a, aal);
    outcome := concat_ws(' ',
      (select count(*) from public.todays_items(other, current_date)),
      (select count(*) from public.week_items(other, current_date - 6, current_date)),
      (select count(*) from public.consistency(other, current_date - 27, current_date)
        where practised_days > 0 or scheduled_days > 0),
      (select count(*) from public.progress_days(other, current_date - 365, current_date)),
      (select count(*) from public.supplement_days(other, current_date - 6, current_date)),
      case when a.kind = 'client' then (select public.export_my_data()::text like '%' || other || '%')::text end);
    raise exception using errcode = 'FZ003', message = outcome;
  exception
    when sqlstate 'FZ003' then outcome := sqlerrm;
    when others then outcome := 'refused ' || sqlstate;
  end;
  return outcome;
end $$;

-- Something due today in a client's live programme.
create function pg_temp.live_item(client uuid) returns uuid language sql stable as $$
  select i.id from public.programme_items i join public.programmes p on p.id = i.programme_id
   where p.client_id = client and p.status = 'active' and current_date between p.starts_on and p.ends_on
     and i.valid_from <= current_date and (i.valid_to is null or i.valid_to > current_date)
   order by i.id limit 1
$$;
-- What the programme editor would change for a client: an item (a live programme's first, else a
-- draft's, current versions first) and a draft.
create function pg_temp.edit_item(client uuid) returns uuid language sql stable as $$
  select i.id from public.programme_items i join public.programmes p on p.id = i.programme_id
   where p.client_id = client
   order by p.status = 'active' desc, p.status = 'draft' desc, i.valid_to is null desc, i.id limit 1
$$;
create function pg_temp.draft(client uuid) returns uuid language sql stable as $$
  select p.id from public.programmes p where p.client_id = client and p.status = 'draft' order by p.id limit 1
$$;
create function pg_temp.latest(rel_name text, client uuid) returns fuzz_row language sql stable as $$
  select r from fuzz_row r where r.rel = rel_name and r.owner = client order by (r.row_data ->> 'id')::bigint desc limit 1
$$;

-- A write RPC aimed at a client: 'done', or the SQLSTATE it fails with.
create function pg_temp.rpc_write(a fuzz_actor, aal text, what text, other uuid) returns text language plpgsql as $$
declare
  screening bigint := ((pg_temp.latest('public.screenings', other)).row_data ->> 'id')::bigint;
  note bigint := ((pg_temp.latest('public.voice_notes', other)).row_data ->> 'id')::bigint;
  item uuid := pg_temp.live_item(other);
  to_edit public.programme_items := (select i from public.programme_items i where i.id = pg_temp.edit_item(other));
  draft uuid := pg_temp.draft(other);
begin
  begin
    perform pg_temp.act_as(a, aal);
    case what
      when 'status' then perform public.set_client_status(other, 'paused');
      when 'rest' then perform public.set_rest_allowance(other, 3::smallint);
      when 'games' then perform public.set_game_settings(other, 'daily', 3::smallint, 1::smallint);
      when 'seen' then perform public.mark_health_seen(other, screening);
      when 'heard' then perform public.mark_voice_note_heard(note);
      when 'play' then perform public.voice_note_to_play(note);
      when 'tick' then perform public.record_completion(item, current_date, 'UTC', 'done', now(), gen_random_uuid());
      when 'revise' then perform public.revise_programme_item(to_edit.id, null, to_edit.practice_id, to_edit.cadence,
                           to_edit.days_of_week, to_edit.times_per_week,
                           case when to_edit.time_of_day = 'morning' then 'evening' else 'morning' end);
      when 'end item' then perform public.end_programme_item(to_edit.id);
      when 'start' then perform public.start_programme(draft);
      when 'member' then perform public.set_app_member(other, true);
      when 'unmember' then perform public.set_app_member(other, false);
      when 'read' then perform public.mark_messages_read(other);
    end case;
    raise exception using errcode = 'FZ004';
  exception
    when sqlstate 'FZ004' then return 'done';
    when others then return sqlstate;
  end;
end $$;
-- Whether it may succeed: pausing an active link, the allowance, game settings and app membership of
-- an active or paused one, marking seen or heard what the coach may read, ticking one's own live practice (a
-- replay of a tick already made succeeds even once logging has closed), and changing the programmes
-- of a client whose link is open, the coach's own, until they end: a change to a started item is a
-- new version from the day after app.latest_today(), so the item must run past it, in a programme
-- that does, with a current practice; a started item is taken out unless it was replaced (a later
-- version starts where it stops); a draft from the client's today, not yet over, starts unless
-- another coach's programme is live.
create function pg_temp.rpc_may(a fuzz_actor, aal text, what text, other uuid) returns boolean language sql stable as $$
  select case what
    when 'status' then a.kind = 'coach' and aal = 'aal2' and pg_temp.link(a.id, other) = 'active'
    when 'rest' then a.kind = 'coach' and aal = 'aal2' and pg_temp.link(a.id, other) in ('active', 'paused')
    when 'games' then a.kind = 'coach' and aal = 'aal2' and pg_temp.link(a.id, other) in ('active', 'paused')
    when 'member' then a.kind = 'coach' and aal = 'aal2' and pg_temp.link(a.id, other) in ('active', 'paused')
    when 'unmember' then a.kind = 'coach' and aal = 'aal2' and pg_temp.link(a.id, other) in ('active', 'paused')
    -- Marking messages read: the coach (AAL2) naming a client, or a client naming their coach, in an
    -- open thread.
    when 'read' then (a.kind = 'coach' and aal = 'aal2' and pg_temp.link(a.id, other) in ('invited', 'active', 'paused'))
      or (a.kind = 'client' and pg_temp.link(other, a.id) in ('invited', 'active', 'paused'))
    when 'seen' then a.kind = 'coach' and coalesce(pg_temp.may_see(row(a.id, a.role, a.kind, aal)::fuzz_actor,
                                                                   pg_temp.latest('public.screenings', other)), false)
    when 'heard' then a.kind = 'coach' and coalesce(pg_temp.may_see(row(a.id, a.role, a.kind, aal)::fuzz_actor,
                                                                    pg_temp.latest('public.voice_notes', other)), false)
    when 'play' then a.kind = 'coach' and coalesce(pg_temp.may_see(row(a.id, a.role, a.kind, aal)::fuzz_actor,
                                                                   pg_temp.latest('public.voice_notes', other)), false)
    when 'tick' then a.kind = 'client' and a.id = other and pg_temp.live_item(other) is not null
      and ((pg_temp.linked(other) and pg_temp.agreed(other, 'health_data'))
           or exists (select 1 from public.completions c where c.client_id = other and c.status = 'done'
                       and c.programme_item_id = pg_temp.live_item(other) and c.scheduled_for = current_date))
    when 'revise' then a.kind = 'coach' and aal = 'aal2' and pg_temp.link(a.id, other) in ('invited', 'active', 'paused')
      and exists (select 1 from public.programme_items i join public.programmes p on p.id = i.programme_id
                   where i.id = pg_temp.edit_item(other) and p.coach_id = a.id and p.status <> 'ended'
                     and (p.status = 'draft' or i.valid_from > app.latest_today()
                          or ((i.valid_to is null or i.valid_to > app.latest_today() + 1) and p.ends_on > app.latest_today()
                              and exists (select 1 from public.practices pr where pr.id = i.practice_id
                                           and pr.archived_at is null))))
    when 'end item' then a.kind = 'coach' and aal = 'aal2' and pg_temp.link(a.id, other) in ('invited', 'active', 'paused')
      and exists (select 1 from public.programme_items i join public.programmes p on p.id = i.programme_id
                   where i.id = pg_temp.edit_item(other) and p.coach_id = a.id and p.status <> 'ended'
                     and (p.status = 'draft' or i.valid_from > app.latest_today()
                          or i.valid_to is null or i.valid_to > app.latest_today() + 1
                          or not exists (select 1 from public.programme_items n
                                          where n.programme_id = i.programme_id and n.sort_order = i.sort_order
                                            and n.valid_from = i.valid_to)))
    when 'start' then a.kind = 'coach' and aal = 'aal2' and pg_temp.link(a.id, other) in ('invited', 'active', 'paused')
      and exists (select 1 from public.programmes p where p.id = pg_temp.draft(other) and p.coach_id = a.id
                    and p.ends_on >= app.latest_today()
                    and p.starts_on >= (select (now() at time zone pr.timezone)::date from public.profiles pr
                                         where pr.id = other))
      and not exists (select 1 from public.programmes p where p.client_id = other and p.status = 'active'
                        and p.coach_id <> a.id)
  end
$$;

-- Forged inserts: rows an actor builds themselves, valid for the guards (today's dates, a live
-- item), naming client `t` or their parents, or the actor's own id against `t`'s parents
-- (`crossed`: never allowed). Built as postgres, before acting.
create function pg_temp.forgeries(a fuzz_actor, t uuid)
returns table (kind text, rel text, owner uuid, coach uuid, row_data jsonb, crossed boolean) language sql stable as $$
  with x as (
    select pg_temp.live_item(t) as item,
           (select c.id from public.completions c where c.client_id = t
              and not exists (select 1 from public.feedback fb where fb.completion_id = c.id) order by c.id desc limit 1) as tick,
           (select p.id from public.programmes p where p.client_id = t order by p.starts_on desc, p.id limit 1) as prog,
           (select cc.coach_id from public.coach_clients cc where cc.client_id = t
              order by cc.status in ('invited', 'active', 'paused') desc, cc.invited_at desc limit 1) as their_coach,
           date_trunc('week', current_date)::date as wk,
           (select s.id from public.sessions s where s.client_id = t
              and not exists (select 1 from public.session_notes n where n.session_id = s.id)
             order by s.starts_at desc, s.id limit 1) as sess,
           (select s.id from public.sessions s where s.client_id = t and s.coach_id is distinct from a.id
              and not exists (select 1 from public.session_notes n where n.session_id = s.id)
             order by s.starts_at desc, s.id limit 1) as their_sess,
           (select s.id from public.sessions s where s.client_id = t and s.link_deleted_at is not null
              and not exists (select 1 from public.session_notes n where n.session_id = s.id)
             order by s.starts_at desc, s.id limit 1) as gone_sess,
           (select d from unnest(array[current_date, current_date - 1]) d
             where not exists (select 1 from public.completions c where c.client_id = t and c.scheduled_for = d
                                 and c.programme_item_id = pg_temp.live_item(t))
             order by d desc limit 1) as free_day,
           -- A check-in question t may answer (from a coach whose coaching is open), text first.
           (select q from public.checkin_questions q where q.client_id = t
              and pg_temp.link(q.coach_id, t) in ('invited', 'active', 'paused')
             order by q.kind = 'text' desc, q.id limit 1) as question)
  select v.* from x cross join lateral (values
    ('reflection', 'public.reflections', t, null::uuid,
     jsonb_build_object('client_id', t, 'mood', 3, 'week_start',
       case when exists (select 1 from public.reflections r where r.client_id = t and r.week_start = x.wk) then x.wk - 7 else x.wk end),
     false),
    ('checkin answer', 'public.checkin_answers', t, null,
     case when (x.question).id is not null then jsonb_build_object('client_id', t, 'question_id', (x.question).id,
       'week_start', case when exists (select 1 from public.checkin_answers c where c.client_id = t and c.week_start = x.wk
                                          and c.question_id = (x.question).id) then x.wk - 7 else x.wk end)
       || case (x.question).kind when 'scale' then jsonb_build_object('scale', 4) else jsonb_build_object('answer', 'Forged.') end end,
     false),
    ('checkin answer to their question', 'public.checkin_answers', a.id, null,
     case when (x.question).id is not null and a.id is not null then jsonb_build_object('client_id', a.id,
       'question_id', (x.question).id, 'week_start', x.wk)
       || case (x.question).kind when 'scale' then jsonb_build_object('scale', 4) else jsonb_build_object('answer', 'Forged.') end end,
     a.id is distinct from t),
    ('checkin question', 'public.checkin_questions', t, a.id,
     case when a.id is not null then jsonb_build_object('coach_id', a.id, 'client_id', t, 'kind', 'text',
       'prompt', 'Forged?') end, false),
    ('checkin question in their coach''s name', 'public.checkin_questions', t, x.their_coach,
     case when x.their_coach is not null then jsonb_build_object('coach_id', x.their_coach, 'client_id', t,
       'kind', 'scale', 'prompt', 'Forged?', 'low_label', 'Low', 'high_label', 'High') end, false),
    ('rest day', 'public.rest_days', t, null,
     jsonb_build_object('client_id', t, 'local_date',
       case when exists (select 1 from public.rest_days r where r.client_id = t and r.local_date = current_date)
            then current_date + 1 else current_date end), false),
    ('tick', 'public.completions', t, null,
     case when x.item is not null and x.free_day is not null then jsonb_build_object('client_id', t, 'programme_item_id', x.item,
       'scheduled_for', x.free_day, 'tz', 'UTC', 'status', 'partial', 'completed_at', now(),
       'client_generated_id', gen_random_uuid()) end, false),
    ('tick on their item', 'public.completions', a.id, null,
     case when x.item is not null and x.free_day is not null and a.id is not null then jsonb_build_object('client_id', a.id, 'programme_item_id', x.item,
       'scheduled_for', x.free_day, 'tz', 'UTC', 'status', 'partial', 'completed_at', now(),
       'client_generated_id', gen_random_uuid()) end, a.id is distinct from t),
    ('feedback', 'public.feedback', t, null,
     case when x.tick is not null then jsonb_build_object('completion_id', x.tick, 'client_id', t, 'mood', 3,
       'client_generated_id', gen_random_uuid()) end, false),
    ('feedback on their tick', 'public.feedback', a.id, null,
     case when x.tick is not null and a.id is not null then jsonb_build_object('completion_id', x.tick, 'client_id', a.id,
       'mood', 3, 'client_generated_id', gen_random_uuid()) end, a.id is distinct from t),
    ('screening', 'public.screenings', t, null,
     jsonb_build_object('client_id', t, 'based_on_id', (select max(s.id) from public.screenings s where s.client_id = t),
       'has_injury', false, 'has_condition', false, 'is_pregnant', false, 'policy_version', '2026-12'), false),
    ('voice note', 'public.voice_notes', t, null,
     jsonb_build_object('client_id', t, 'storage_path', t || '/' || gen_random_uuid() || '.m4a', 'duration_sec', 5,
       'mime_type', 'audio/mp4', 'client_generated_id', gen_random_uuid()), false),
    ('video note', 'public.voice_notes', t, null,
     jsonb_build_object('client_id', t, 'storage_path', t || '/' || gen_random_uuid() || '.mp4', 'duration_sec', 8,
       'mime_type', 'video/mp4', 'client_generated_id', gen_random_uuid()), false),
    ('photo', 'storage.objects', t, null,
     jsonb_build_object('bucket_id', 'profile-photos', 'name', t || '/' || gen_random_uuid() || '.jpg'), false),
    -- Every actor's own folder too: a coach (who reads clients' photos) or a token whose account is
    -- gone keeps no file there.
    ('photo in their own folder', 'storage.objects', a.id, null,
     case when a.id is not null then
       jsonb_build_object('bucket_id', 'profile-photos', 'name', a.id || '/' || gen_random_uuid() || '.jpg') end, false),
    -- A demo video in the target's folder, or the actor's own: only a coach (AAL2) in their own.
    ('demo video', 'storage.objects', t, null,
     jsonb_build_object('bucket_id', 'practice-video', 'name', t || '/' || gen_random_uuid() || '.mp4'), false),
    ('demo video in their own folder', 'storage.objects', a.id, null,
     case when a.id is not null then
       jsonb_build_object('bucket_id', 'practice-video', 'name', a.id || '/' || gen_random_uuid() || '.mp4') end, false),
    ('health consent', 'public.consents', t, null,
     jsonb_build_object('user_id', t, 'kind', 'health_data', 'granted', true, 'policy_version', '2026-12'), false),
    ('programme', 'public.programmes', t, a.id,
     case when a.id is not null then jsonb_build_object('coach_id', a.id, 'client_id', t, 'title', 'Forged',
       'starts_on', current_date + 60, 'ends_on', current_date + 88, 'status', 'draft') end, false),
    ('item', 'public.programme_items', t, (select p.coach_id from public.programmes p where p.id = x.prog),
     case when x.prog is not null then jsonb_build_object('programme_id', x.prog, 'cadence', 'daily',
       'valid_from', (select p.starts_on from public.programmes p where p.id = x.prog),
       'practice_id', (select pr.id from public.practices pr join public.programmes p on p.coach_id = pr.coach_id
                        where p.id = x.prog order by pr.id limit 1)) end, false),
    ('practice', 'public.practices', null, x.their_coach,
     case when x.their_coach is not null then jsonb_build_object('coach_id', x.their_coach, 'type', 'yoga',
       'title_en', 'Forged', 'title_es', 'Falsa', 'duration_min', 5) end, false),
    ('coach note', 'public.coach_notes', t, a.id,
     case when a.id is not null then jsonb_build_object('coach_id', a.id, 'client_id', t, 'body', 'Forged') end, false),
    ('coach note on their programme', 'public.coach_notes', t, a.id,
     case when a.id is not null and x.prog is not null then jsonb_build_object('coach_id', a.id, 'client_id', t,
       'programme_id', x.prog, 'body', 'Forged') end,
     (select p.coach_id from public.programmes p where p.id = x.prog) is distinct from a.id),
    ('coach note naming another coach''s programme', 'public.coach_notes', t, a.id,
     (select jsonb_build_object('coach_id', a.id, 'client_id', t, 'programme_id', p.id, 'body', 'Forged')
        from public.programmes p where a.id is not null and p.client_id = t and p.coach_id <> a.id order by p.id limit 1), true),
    ('coach note naming their programme for someone else', 'public.coach_notes', t, a.id,
     (select jsonb_build_object('coach_id', a.id, 'client_id', t, 'programme_id', p.id, 'body', 'Forged')
        from public.programmes p where p.coach_id = a.id and p.client_id <> t order by p.id limit 1), true),
    ('session', 'public.sessions', t, a.id,
     case when a.id is not null then jsonb_build_object('coach_id', a.id, 'client_id', t,
       'starts_at', now() + interval '30 days', 'ends_at', now() + interval '30 days 50 minutes') end, false),
    ('session in their coach''s name', 'public.sessions', t, x.their_coach,
     case when x.their_coach is not null then jsonb_build_object('coach_id', x.their_coach, 'client_id', t,
       'starts_at', now() + interval '30 days', 'ends_at', now() + interval '30 days 50 minutes') end, false),
    ('session note in its coach''s name', 'public.session_notes', t, (select s.coach_id from public.sessions s where s.id = x.sess),
     (select jsonb_build_object('session_id', s.id, 'coach_id', s.coach_id, 'client_id', t, 'body', 'Forged')
        from public.sessions s where s.id = x.sess), false),
    ('session note on another coach''s session in its coach''s name', 'public.session_notes', t,
     (select s.coach_id from public.sessions s where s.id = x.their_sess),
     (select jsonb_build_object('session_id', s.id, 'coach_id', s.coach_id, 'client_id', t, 'body', 'Forged')
        from public.sessions s where s.id = x.their_sess), false),
    ('session note on a session from a deleted link', 'public.session_notes', t,
     (select s.coach_id from public.sessions s where s.id = x.gone_sess),
     (select jsonb_build_object('session_id', s.id, 'coach_id', s.coach_id, 'client_id', t, 'body', 'Forged')
        from public.sessions s where s.id = x.gone_sess), false),
    ('session note in their own name', 'public.session_notes', t, a.id,
     case when a.id is not null and x.sess is not null then jsonb_build_object('session_id', x.sess, 'coach_id', a.id,
       'client_id', t, 'body', 'Forged') end,
     (select s.coach_id from public.sessions s where s.id = x.sess) is distinct from a.id),
    ('session note on their session with someone else', 'public.session_notes', t, a.id,
     (select jsonb_build_object('session_id', s.id, 'coach_id', a.id, 'client_id', t, 'body', 'Forged')
        from public.sessions s where s.coach_id = a.id and s.client_id <> t
         and not exists (select 1 from public.session_notes n where n.session_id = s.id) order by s.id limit 1), true),
    -- Messages: to the client's coach in their name, from that coach, in the actor's own name, and
    -- replies naming the client's latest voice note, or another client's (never allowed).
    ('message to their coach', 'public.messages', t, x.their_coach,
     case when x.their_coach is not null then jsonb_build_object('coach_id', x.their_coach, 'client_id', t, 'sender', 'client',
       'body', 'Forged', 'client_generated_id', gen_random_uuid()) end, false),
    ('message from their coach', 'public.messages', t, x.their_coach,
     case when x.their_coach is not null then jsonb_build_object('coach_id', x.their_coach, 'client_id', t, 'sender', 'coach',
       'body', 'Forged', 'client_generated_id', gen_random_uuid()) end, false),
    ('message in their own name', 'public.messages', t, a.id,
     case when a.id is not null then jsonb_build_object('coach_id', a.id, 'client_id', t, 'sender', 'coach',
       'body', 'Forged', 'client_generated_id', gen_random_uuid()) end, false),
    ('message replying to their voice note', 'public.messages', t, a.id,
     (select jsonb_build_object('coach_id', a.id, 'client_id', t, 'sender', 'coach', 'body', 'Forged',
                                'client_generated_id', gen_random_uuid(), 'reply_to_voice_note', max(v.id))
        from public.voice_notes v where a.id is not null and v.client_id = t having max(v.id) is not null), false),
    ('message replying to another client''s voice note', 'public.messages', t, a.id,
     (select jsonb_build_object('coach_id', a.id, 'client_id', t, 'sender', 'coach', 'body', 'Forged',
                                'client_generated_id', gen_random_uuid(), 'reply_to_voice_note', max(v.id))
        from public.voice_notes v where a.id is not null and v.client_id <> t having max(v.id) is not null), true),
    ('health review', 'public.coach_health_reviews', t, a.id,
     case when a.id is not null then jsonb_build_object('coach_id', a.id, 'client_id', t) end, true),
    ('link', 'public.coach_clients', t, a.id,
     case when a.id is not null then jsonb_build_object('coach_id', a.id, 'client_id', t, 'status', 'invited') end, true)
  ) v(kind, rel, owner, coach, row_data, crossed)
  where v.row_data is not null
$$;
create function pg_temp.forge(a fuzz_actor, aal text, rel_name text, data jsonb, out reached bigint, out refused text)
language plpgsql as $$
declare stmt text := format('insert into %s (%s) select %s from jsonb_populate_record(null::%s, $1)', rel_name,
  (select string_agg(format('%I', k), ', ') from jsonb_object_keys(data) k),
  (select string_agg(format('%I', k), ', ') from jsonb_object_keys(data) k), rel_name);
begin
  begin
    perform pg_temp.act_as(a, aal);
    execute stmt using data;
    get diagnostics reached = row_count;
    raise exception using errcode = 'FZ005', message = reached::text;
  exception
    when sqlstate 'FZ005' then reached := sqlerrm::bigint;
    when others then reached := 0; refused := sqlstate;
  end;
end $$;

create temp table fuzz_result (kind text, actor uuid, aal text, op text, rel text, key jsonb, reached bigint, refused text,
                               allowed boolean);
create temp table fuzz_seen (kind text, actor uuid, aal text, rel text, key jsonb, allowed boolean);
create temp table fuzz_blind (kind text, actor uuid, aal text, op text, rel text, touched bigint, state text, allowed bigint);
create temp table fuzz_control (rel text, op text, reached bigint);
create temp table fuzz_rpc (what text, kind text, actor uuid, aal text, other uuid, outcome text, allowed boolean);
create temp table fuzz_forge (kind text, akind text, actor uuid, aal text, target uuid, reached bigint, refused text,
                              allowed boolean);

do $$
declare
  a fuzz_actor;
  c record;
  w record;
  f fuzz_row;
  res record;
  aal text;
  k jsonb;
  best bigint;
  t uuid;
  g record;
begin
  -- 1. Reads, exhaustively (clients at both AALs).
  for a in select * from fuzz_actor loop
    for aal in select unnest(case when a.aal is null then array['aal1', 'aal2'] else array[a.aal] end) loop
      for c in select rel from fuzz_rel loop
        foreach k in array pg_temp.visible(a, c.rel, aal) loop
          select * into f from fuzz_row r where r.rel = c.rel and r.key = k;
          if f.rel is not null then
            insert into fuzz_seen values (a.kind, a.id, aal, c.rel, k, pg_temp.may_see(a, f));
          end if;
        end loop;
      end loop;
    end loop;
  end loop;

  -- 2a. Writes at random: three rounds over actor × relation × operation, someone else's row each.
  for round in 1..3 loop
    for c in
      select x.id, x.role, x.kind, x.aal, r.rel, o.op from fuzz_actor x cross join fuzz_rel r
       cross join (values ('update'), ('delete'), ('insert')) o(op) where r.writable order by random()
    loop
      a := row(c.id, c.role, c.kind, c.aal)::fuzz_actor;
      select * into f from fuzz_row r where r.rel = c.rel and not pg_temp.may_write(a, r, c.op) order by random() limit 1;
      continue when f.rel is null;
      aal := coalesce(a.aal, case when random() < 0.5 then 'aal1' else 'aal2' end);
      res := pg_temp.try_as(a, c.op, f, aal);
      insert into fuzz_result values (a.kind, a.id, aal, c.op, c.rel, f.key, res.reached, res.refused, false);
    end loop;
  end loop;

  -- 2b. Every coach, every write, on every programme, item, practice, session and session note
  -- (their own included: the oracle says which may land).
  for a in select * from fuzz_actor where kind = 'coach' loop
    for f in select * from fuzz_row where rel in ('public.programmes', 'public.programme_items', 'public.practices',
                                                  'public.sessions', 'public.session_notes')
                                    or (rel = 'storage.objects' and row_data ->> 'bucket_id' in ('practice-audio', 'practice-video')) loop
      for c in select op from (values ('update'), ('delete'), ('insert')) o(op) loop
        res := pg_temp.try_as(a, c.op, f, a.aal);
        insert into fuzz_result values (a.kind, a.id, a.aal, c.op, f.rel, f.key, res.reached, res.refused,
                                        pg_temp.may_write(a, f, c.op));
      end loop;
    end loop;
  end loop;

  -- 3. Blind writes, by every actor: no more rows than it may write (none, for most).
  for a in select * from fuzz_actor loop
    for c in select r.rel, o.op from fuzz_rel r cross join (values ('update'), ('delete')) o(op) where r.writable loop
      -- Coaches edit their own profile (not in fuzz_row, which holds clients' rows), so a blind
      -- update of profiles by a coach reaches it: left out.
      continue when a.kind = 'coach' and c.rel = 'public.profiles';
      aal := coalesce(a.aal, 'aal2');
      res := pg_temp.blind(a, c.op, c.rel, aal);
      insert into fuzz_blind values (a.kind, a.id, aal, c.op, c.rel, res.touched, res.state,
        (select count(*) from fuzz_row r where r.rel = c.rel and pg_temp.may_write(a, r, c.op)));
    end loop;
  end loop;

  -- 2c. Forged inserts: every actor, against every client.
  for a in select * from fuzz_actor loop
    aal := coalesce(a.aal, 'aal1');
    for t in select id from public.profiles where role = 'client' loop
      for g in select * from pg_temp.forgeries(a, t) loop
        res := pg_temp.forge(a, aal, g.rel, g.row_data);
        insert into fuzz_forge values (g.kind, a.kind, a.id, aal, t, res.reached, res.refused,
          not g.crossed and pg_temp.may_write(row(a.id, a.role, a.kind, aal)::fuzz_actor,
                                              row(g.rel, g.owner, g.coach, null, g.row_data)::fuzz_row, 'insert'));
      end loop;
    end loop;
  end loop;

  -- Controls: owners write their own rows, and the coach their own programmes, through the same
  -- statements (rows of actively coached clients, until one lands).
  for c in select r.rel, o.op from fuzz_rel r cross join (values ('update'), ('delete'), ('insert')) o(op) where r.writable loop
    best := 0;
    for w in
      select x as actor, r as target from fuzz_row r join fuzz_actor x on x.kind in ('client', 'coach') and pg_temp.may_write(x, r, c.op)
       where r.rel = c.rel and (r.owner is null or exists (select 1 from public.coach_clients cc
                                                            where cc.client_id = r.owner and cc.status in ('active', 'paused')))
       order by random()
    loop
      res := pg_temp.try_as(w.actor, c.op, w.target, coalesce((w.actor).aal, 'aal1'));
      best := greatest(best, res.reached);
      exit when best > 0;
    end loop;
    insert into fuzz_control values (c.rel, c.op, best);
  end loop;
end $$;

-- 4. RPCs: every actor against every client.
insert into fuzz_rpc
  select 'read', a.kind, a.id, coalesce(a.aal, 'aal1'), p.id, pg_temp.rpc_reads(a, coalesce(a.aal, 'aal1'), p.id), false
    from fuzz_actor a join public.profiles p on p.role = 'client' and p.id is distinct from a.id
   where not (a.kind = 'coach' and a.aal = 'aal2' and pg_temp.link(a.id, p.id) in ('active', 'paused', 'ended'));
insert into fuzz_rpc
  select 'write ' || w.what, a.kind, a.id, l.aal, p.id, pg_temp.rpc_write(a, l.aal, w.what, p.id),
         pg_temp.rpc_may(a, l.aal, w.what, p.id)
    from fuzz_actor a cross join lateral (select coalesce(a.aal, 'aal2') as aal) l(aal)
    cross join (values ('status'), ('rest'), ('games'), ('seen'), ('heard'), ('play'), ('tick'),
                       ('revise'), ('end item'), ('start'), ('member'), ('unmember'),
                       ('read')) w(what)
    join public.profiles p on p.role = 'client';
-- Marking messages read names the other side: every actor against every coach too.
insert into fuzz_rpc
  select 'write read', a.kind, a.id, l.aal, p.id, pg_temp.rpc_write(a, l.aal, 'read', p.id),
         pg_temp.rpc_may(a, l.aal, 'read', p.id)
    from fuzz_actor a cross join lateral (select coalesce(a.aal, 'aal2') as aal) l(aal)
    join public.profiles p on p.role = 'coach';

-- 5. The roster's figures, as each actor reads them, against the rows the oracle lets that actor
-- see: unheard voice notes, last activity (the last 28 days) and feelings in the days. A view
-- that counted rows its reader can't see would leak them through a number, not a row.
create function pg_temp.summary_as(a fuzz_actor, aal text) returns jsonb language plpgsql as $$
declare got jsonb;
begin
  begin
    perform pg_temp.act_as(a, aal);
    select coalesce(jsonb_agg(jsonb_build_object(
             'client', s.client_id, 'unheard', s.unheard_voice_notes, 'last', s.last_active_at,
             'unread', s.unread_messages,
             'moods', (select coalesce(sum((d ->> 'mood_count')::int), 0) from jsonb_array_elements(s.days) d))), '[]')
      into got from public.coach_client_summary s;
    raise exception using errcode = 'FZ006', message = got::text;
  exception
    when sqlstate 'FZ006' then got := sqlerrm::jsonb;
    when insufficient_privilege then got := '[]';
  end;
  return got;
end $$;
create function pg_temp.summary_want(a fuzz_actor, client uuid) returns jsonb language sql stable as $$
  with seen as (select f.* from fuzz_row f where f.owner = client and pg_temp.may_see(a, f)),
       win as (select (now() at time zone p.timezone)::date as today, p.timezone as tz
                 from public.profiles p where p.id = client)
  select jsonb_build_object(
    'client', client,
    -- the client's messages not yet read, in the threads this reader may see (each unread one sits
    -- with a client who has one roster row: fixtures)
    'unread', (select count(*) from seen where rel = 'public.messages' and row_data ->> 'sender' = 'client'
                 and row_data ->> 'read_at' is null),
    'unheard', (select count(*) from seen where rel = 'public.voice_notes' and row_data ->> 'heard_by_coach_at' is null),
    'last', (select max(at) from win, seen cross join lateral (select (row_data ->> case rel
                 when 'public.completions' then 'completed_at' when 'public.reflections' then 'updated_at'
                 else 'created_at' end)::timestamptz as at) x
              where rel in ('public.completions', 'public.feedback', 'public.voice_notes', 'public.rest_days',
                            'public.reflections')
                -- a supplement taken is not activity (DECISIONS 2026-12-23)
                and not (rel = 'public.completions' and exists (
                      select 1 from public.programme_items i join public.practices pr on pr.id = i.practice_id
                       where i.id = (row_data ->> 'programme_item_id')::uuid and pr.type = 'supplement'))
                and (at at time zone win.tz)::date >= win.today - 28),
    'moods', (select count(*) from win, seen fb join seen tick on tick.rel = 'public.completions'
                and tick.row_data ->> 'id' = fb.row_data ->> 'completion_id'
              where fb.rel = 'public.feedback'
                and (tick.row_data ->> 'scheduled_for')::date between win.today - 27 and win.today))
$$;
create temp table fuzz_figures (kind text, actor uuid, aal text, client uuid, got jsonb, want jsonb);

-- The same for progress_days over the last year, for every reader allowed to call it on a client
-- (the client themselves, and coaches at AAL2 with an accepted link): the rest days it flags are
-- exactly the ones the oracle lets that reader see, and its feelings and notes never outnumber the
-- feedback in the range they may see (notes: with a note, saying a recording went with it, or a voice
-- note on it they may see).
create function pg_temp.progress_as(a fuzz_actor, aal text, client uuid) returns jsonb language plpgsql as $$
declare got jsonb;
begin
  begin
    perform pg_temp.act_as(a, aal);
    select jsonb_build_object(
             'rest', coalesce(jsonb_agg(p.day order by p.day) filter (where p.rest), '[]'),
             'feelings', coalesce(sum(p.feelings), 0), 'notes', coalesce(sum(p.notes), 0))
      into got from public.progress_days(client, current_date - 365, current_date) p;
    raise exception using errcode = 'FZ007', message = got::text;
  exception
    when sqlstate 'FZ007' then got := sqlerrm::jsonb;
  end;
  return got;
end $$;
create function pg_temp.progress_want(a fuzz_actor, client uuid) returns jsonb language sql stable as $$
  with seen as (select f.* from fuzz_row f where f.owner = client and pg_temp.may_see(a, f)),
       fb as (select f.* from seen f join public.completions c on c.id = (f.row_data ->> 'completion_id')::bigint
               where f.rel = 'public.feedback' and c.scheduled_for between current_date - 365 and current_date)
  select jsonb_build_object(
    'rest', (select coalesce(jsonb_agg(d order by d), '[]') from (
               select distinct (row_data ->> 'local_date')::date as d from seen
                where rel = 'public.rest_days' and (row_data ->> 'local_date')::date between current_date - 365 and current_date) x),
    'feedback', (select count(*) from fb),
    'notes', (select count(*) from fb where fb.row_data ->> 'note' is not null
                or (fb.row_data ->> 'spoken')::boolean
                or exists (select 1 from seen v where v.rel = 'public.voice_notes'
                            and v.row_data ->> 'feedback_id' = fb.row_data ->> 'id')))
$$;
create temp table fuzz_progress (kind text, actor uuid, aal text, client uuid, got jsonb, want jsonb);
-- The notes progress_days counts on the day of the fixture feeling that only says a recording went
-- with it, for that reader.
create function pg_temp.spoken_day_notes(a fuzz_actor, aal text) returns integer language plpgsql as $$
declare got integer;
begin
  begin
    perform pg_temp.act_as(a, aal);
    select coalesce(sum(p.notes), 0) into got
      from (select c.scheduled_for as day from public.feedback f join public.completions c on c.id = f.completion_id
             where f.client_id = '11111111-1111-4111-8111-000000000101' and f.spoken and f.note is null
             order by c.scheduled_for desc limit 1) d,
           public.progress_days('11111111-1111-4111-8111-000000000101', d.day, d.day) p;
    raise exception using errcode = 'FZ009', message = got::text;
  exception
    when sqlstate 'FZ009' then got := sqlerrm::integer;
  end;
  return got;
end $$;

-- And supplement_days over the last 31 days and February 2025, for the same readers: the days it
-- says taken are exactly the supplement ticks (on items) the oracle lets that reader see.
create function pg_temp.supplements_as(a fuzz_actor, aal text, client uuid) returns jsonb language plpgsql as $$
declare got jsonb;
begin
  begin
    perform pg_temp.act_as(a, aal);
    select coalesce(jsonb_agg(jsonb_build_array(s.item_id, s.day) order by s.item_id, s.day), '[]') into got
      from (select * from public.supplement_days(client, current_date - 30, current_date)
            union all
            select * from public.supplement_days(client, '2025-02-01', '2025-02-28')) s
     where s.taken;
    raise exception using errcode = 'FZ008', message = got::text;
  exception
    when sqlstate 'FZ008' then got := sqlerrm::jsonb;
  end;
  return got;
end $$;
create function pg_temp.supplements_want(a fuzz_actor, client uuid) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_array(t.item, t.day) order by t.item, t.day), '[]')
    from (select (f.row_data ->> 'programme_item_id')::uuid as item, (f.row_data ->> 'scheduled_for')::date as day
            from fuzz_row f
           where f.owner = client and f.rel = 'public.completions' and pg_temp.may_see(a, f)
             -- and its plan: a client reads no programme of a coach they never had (a withdrawn or
             -- deleted invite), so its ticks are rows without a day to sit on
             and exists (select 1 from fuzz_row g where g.rel = 'public.programme_items' and pg_temp.may_see(a, g)
                           and g.row_data ->> 'id' = f.row_data ->> 'programme_item_id')) t
    join public.programme_items i on i.id = t.item
    join public.practices pr on pr.id = i.practice_id and pr.type = 'supplement'
   where t.day between current_date - 30 and current_date or t.day between '2025-02-01' and '2025-02-28'
$$;
create temp table fuzz_supplements (kind text, actor uuid, aal text, client uuid, got jsonb, want jsonb);
insert into fuzz_progress
  select a.kind, a.id, l.aal, p.id, pg_temp.progress_as(a, l.aal, p.id), pg_temp.progress_want(a, p.id)
    from fuzz_actor a cross join lateral (select coalesce(a.aal, 'aal1') as aal) l(aal)
    join public.profiles p on p.role = 'client'
   where p.id = a.id or (a.kind = 'coach' and a.aal = 'aal2' and pg_temp.link(a.id, p.id) in ('active', 'paused', 'ended'));
insert into fuzz_supplements
  select a.kind, a.id, l.aal, p.id, pg_temp.supplements_as(a, l.aal, p.id), pg_temp.supplements_want(a, p.id)
    from fuzz_actor a cross join lateral (select coalesce(a.aal, 'aal1') as aal) l(aal)
    join public.profiles p on p.role = 'client'
   where p.id = a.id or (a.kind = 'coach' and a.aal = 'aal2' and pg_temp.link(a.id, p.id) in ('active', 'paused', 'ended'));
insert into fuzz_figures
  select a.kind, a.id, l.aal, (g ->> 'client')::uuid, g - 'client', pg_temp.summary_want(a, (g ->> 'client')::uuid) - 'client'
    from fuzz_actor a cross join lateral (select coalesce(a.aal, 'aal1') as aal) l(aal)
    cross join lateral jsonb_array_elements(pg_temp.summary_as(a, l.aal)) g;

-- ------------------------------------------------------------------------------------ assertions
select is(
  (select array_agg(format('%s %s %s: got %s, want %s', kind, actor, client, got, want)) from fuzz_figures
    where got is distinct from want),
  null, 'the roster''s figures count exactly the rows each reader may see');
select is(
  (select array[count(*) filter (where (got ->> 'unheard')::int > 0), count(*) filter (where got ->> 'last' is not null),
                count(*) filter (where (got ->> 'moods')::int > 0), count(distinct kind)] >= array[1, 2, 1, 2]::bigint[]
     from fuzz_figures),
  true, 'control: the roster''s figures were compared on rows with voice notes, activity and feelings, for coaches and clients');
select is(
  (select array[count(*) filter (where kind = 'coach' and (got ->> 'unread')::int > 0),
                count(*) filter (where kind = 'client' and (got ->> 'unread')::int > 0)] >= array[2, 2]::bigint[]
     from fuzz_figures),
  true, 'control: the roster''s unread messages were compared where there are some, for coaches and clients');
select is(
  (select array_agg(format('%s %s %s: got %s, want %s', kind, actor, client, got, want)) from fuzz_progress
    where got -> 'rest' is distinct from want -> 'rest'
       or (got ->> 'feelings')::int > (want ->> 'feedback')::int or (got ->> 'notes')::int > (want ->> 'notes')::int),
  null, 'progress_days flags exactly the rest days each reader may see, and counts no more feelings or notes');
select is(
  (select array[count(*) filter (where kind = 'coach' and jsonb_array_length(got -> 'rest') > 0),
                count(*) filter (where kind = 'client' and jsonb_array_length(got -> 'rest') > 0),
                count(*) filter (where kind = 'coach' and (got ->> 'feelings')::int > 0),
                count(*) filter (where kind = 'client' and (got ->> 'feelings')::int > 0),
                count(*) filter (where (got ->> 'notes')::int > 0)] >= array[1, 1, 1, 1, 1]::bigint[]
     from fuzz_progress),
  true, 'control: progress_days was compared on rest days and feelings for coaches and for clients, and on notes');
select is(
  (select array_agg(pg_temp.spoken_day_notes(a, 'aal1') order by a.id) from fuzz_actor a
    where a.id = '11111111-1111-4111-8111-000000000101' and coalesce(a.aal, 'aal1') = 'aal1')
  || (select array_agg(pg_temp.spoken_day_notes(a, 'aal2') order by a.id) from fuzz_actor a
       where a.id = '11111111-1111-4111-8111-000000000001' and a.aal = 'aal2'),
  array[1, 1],
  'control: a feeling saying a recording went with it, and no words, is that day''s note, for Ana and her coach');
select is(
  (select array_agg(format('%s %s %s %s: got %s, want %s', kind, actor, aal, client, got, want)) from fuzz_supplements
    where got is distinct from want),
  null, 'supplement_days says taken on exactly the supplement ticks each reader may see');
select is(
  (select array[count(*) filter (where kind = 'coach' and client = '11111111-1111-4111-8111-000000000102' and got <> '[]'),
                count(*) filter (where kind = 'client' and actor = '11111111-1111-4111-8111-000000000105' and got <> '[]'),
                count(*) filter (where kind = 'coach' and client = '11111111-1111-4111-8111-000000000105' and got <> '[]'),
                count(*) filter (where kind = 'coach' and actor = '00000000-0000-4000-8000-0000000030c2'
                                   and client = '11111111-1111-4111-8111-000000000103')]
     from fuzz_supplements),
  array[1, 1, 1, 0]::bigint[],
  'control: supplement_days was compared under a paused link, for a client after the link ended, for the coach within an ended link''s window, and never for a withdrawn invite');
select set_eq(
  $$ select column_name::text from information_schema.column_privileges
      where table_schema = 'public' and table_name = 'client_settings' and grantee = 'authenticated'
        and privilege_type in ('INSERT', 'UPDATE') $$,
  array['reminders_enabled', 'theme'], 'clients may write only reminders and theme in their settings (game settings are the coach''s)');
select is(
  (select array_agg(r.rel order by r.rel) from fuzz_rel r
    where (select count(distinct coalesce(f.owner, f.coach)) from fuzz_row f where f.rel = r.rel) < 2),
  null, 'every relation has rows of at least two people, so the checks mean something');

select is(
  (select array_agg(r.rel order by r.rel) from fuzz_rel r
    where r.rel <> 'storage.objects' -- the coach reads no file (they play through voice_note_to_play)
      and not exists (select 1 from fuzz_row f join fuzz_actor x on x.id = '11111111-1111-4111-8111-000000000001'
                                                                and x.aal = 'aal2'
                       where f.rel = r.rel and pg_temp.may_see(x, f))
       or r.rel <> 'storage.objects' and not exists (select 1 from fuzz_row f join fuzz_actor x on x.id = '11111111-1111-4111-8111-000000000001'
                                                                and x.aal = 'aal2'
                       where f.rel = r.rel and not pg_temp.may_see(x, f))),
  null, 'in every relation the coach (AAL2) may read some rows and not others, so a coach rule can be tested');

select set_eq(
  $$ select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'v', 'p', 'm', 'f')
        and exists (select 1 from unnest(array['anon', 'authenticated']) r(role),
                                  unnest(array['select', 'insert', 'update', 'delete']) p(priv)
                     where has_table_privilege(r.role, c.oid, p.priv)) $$,
  $$ select rel from fuzz_rel where rel like 'public.%' $$,
  'every public relation the API roles can touch is fuzzed');
select set_eq($$ select id from storage.buckets $$, array['practice-audio', 'voice-notes', 'video-notes', 'profile-photos',
                                                           'practice-video'],
  'every storage bucket is fuzzed (a file''s owner is the first folder of its name)');

select ok(
  (select count(distinct s.actor) from fuzz_seen s join fuzz_row f on f.rel = s.rel and f.key = s.key
    where s.rel = 'storage.objects' and f.row_data ->> 'bucket_id' = 'practice-audio'
      and s.kind = 'coach' and s.allowed) >= 2,
  'controls: coaches read their own practice recordings through the same queries');
select ok(
  (select count(distinct s.actor) from fuzz_seen s join fuzz_row f on f.rel = s.rel and f.key = s.key
    where s.rel = 'storage.objects' and f.row_data ->> 'bucket_id' = 'practice-video'
      and s.kind = 'coach' and s.allowed) >= 2,
  'controls: coaches read their own demo videos through the same queries');
select ok(
  (select count(distinct s.actor) filter (where s.kind = 'coach') >= 2
      and count(distinct s.actor) filter (where s.kind = 'client') >= 3
     from fuzz_seen s join fuzz_row f on f.rel = s.rel and f.key = s.key
    where s.rel = 'storage.objects' and f.row_data ->> 'bucket_id' = 'profile-photos' and s.allowed),
  'controls: coaches read their clients'' photos, and clients their own, through the same queries');

select ok((select count(*) from fuzz_result) >=
          3 * (select count(*) from fuzz_actor) * (select count(*) from fuzz_rel where writable) * 3 * 9 / 10,
  'writes: every actor tried every operation on (nearly) every relation, three times over');

select is(
  (select array_agg(format('%s %s (%s) sees %s %s', kind, actor, aal, rel, key) order by rel, kind)
     from fuzz_seen where not allowed),
  null, 'reads: no actor sees a row it may not (every row of every relation, as every actor)');

select is(
  (select array_agg(format('%s %s (%s) %s %s %s: %s', kind, actor, aal, op, rel, key, reached) order by rel, kind)
     from fuzz_result where op = o.op and reached > 0 and not allowed),
  null, format('writes: nobody can %s what isn''t theirs', o.op))
  from (values ('update'), ('delete'), ('insert')) o(op);

select is(
  (select array_agg(format('%s %s (%s) %s %s: %s', kind, actor, aal, op, rel, coalesce(touched::text, state))
                    order by rel, kind)
     from fuzz_blind where case when allowed = 0 then touched is distinct from 0 else touched > allowed end),
  null, 'blind writes (no WHERE): nobody touches more rows than they may write (most: none)');

select is(
  (select array_agg(format('%s %s (%s) forged %s for %s: %s', akind, actor, aal, kind, target, reached) order by kind, akind)
     from fuzz_forge where reached > 0 and not allowed),
  null, 'forged inserts (own ids against others'' clients and parents, rows that pass the guards) never land');
select is(
  (select array_agg(kind order by kind) from (select kind from fuzz_forge group by kind
                                               having bool_or(allowed) and not bool_or(allowed and reached > 0)) k),
  null, 'controls: each forged row lands for whoever may write it');

select is(
  (select array_agg(format('%s %s on %s: %s', kind, actor, other, outcome) order by actor)
     from fuzz_rpc where what = 'read'
      and outcome not in (case when kind = 'client' then '0 0 0 0 0 false' else '0 0 0 0 0' end, 'refused 42501')),
  null, 'read RPCs say nothing about a client to anyone else, and export_my_data names nobody else');
select is(
  (select array_agg(format('%s %s (%s) %s on %s', kind, actor, aal, what, other) order by what, actor)
     from fuzz_rpc where what like 'write%' and outcome = 'done' and not allowed),
  null, 'write RPCs refuse every client who isn''t the caller''s to change');
select is(
  (select array_agg(format('%s %s (%s) %s on %s: %s', kind, actor, aal, what, other, outcome) order by what, actor)
     from fuzz_rpc where what like 'write%' and outcome <> 'done' and allowed),
  null, 'controls: and succeed for every client who is');
-- voice_note_to_play, by every actor on every voice note (not only each client's latest): the
-- note's own file exactly when a coach may read the note, a refusal otherwise.
create function pg_temp.play_as(a fuzz_actor, note bigint) returns text language plpgsql as $$
declare got text;
begin
  begin
    perform pg_temp.act_as(a, a.aal);
    got := coalesce(public.voice_note_to_play(note), 'null');
    raise exception using errcode = 'FZ005', message = got;
  exception
    when sqlstate 'FZ005' then got := sqlerrm;
    when others then got := 'refused ' || sqlstate;
  end;
  return got;
end $$;
select is(
  (select array_agg(format('%s %s (%s) note %s: %s', x.kind, x.id, x.aal, f.row_data ->> 'id', r.got)
                    order by x.kind, x.id, x.aal, f.row_data ->> 'id')
     from fuzz_actor x join fuzz_row f on f.rel = 'public.voice_notes'
     cross join lateral (select pg_temp.play_as(x, (f.row_data ->> 'id')::bigint) as got) r
    where r.got is distinct from
          case when x.kind = 'coach' and pg_temp.may_see(x, f) then f.row_data ->> 'storage_path' else 'refused 42501' end),
  null, 'voice_note_to_play gives every note''s own file exactly to the coaches who may read it');
-- note_file_to_play (what voice-note-url signs), the same way: the note's bucket and file.
create function pg_temp.file_as(a fuzz_actor, note bigint) returns text language plpgsql as $$
declare got text;
begin
  begin
    perform pg_temp.act_as(a, a.aal);
    got := coalesce((select f.bucket || ' ' || f.path from public.note_file_to_play(note) f), 'none');
    raise exception using errcode = 'FZ009', message = got;
  exception
    when sqlstate 'FZ009' then got := sqlerrm;
    when others then got := 'refused ' || sqlstate;
  end;
  return got;
end $$;
select is(
  (select array_agg(format('%s %s (%s) note %s: %s', x.kind, x.id, x.aal, f.row_data ->> 'id', r.got)
                    order by x.kind, x.id, x.aal, f.row_data ->> 'id')
     from fuzz_actor x join fuzz_row f on f.rel = 'public.voice_notes'
     cross join lateral (select pg_temp.file_as(x, (f.row_data ->> 'id')::bigint) as got) r
    where r.got is distinct from
          case when x.kind = 'coach' and pg_temp.may_see(x, f)
               then app.note_bucket(f.row_data ->> 'mime_type') || ' ' || (f.row_data ->> 'storage_path')
               else 'refused 42501' end),
  null, 'note_file_to_play gives every note''s bucket and file exactly to the coaches who may read it');

-- practice_audio_to_play, by every actor on every practice with a recording: the file exactly when
-- the actor may read the practice, a refusal otherwise (a practice under a withdrawn invite or a
-- deleted link included).
create function pg_temp.hear_as(a fuzz_actor, practice uuid, aal text) returns text language plpgsql as $$
declare got text;
begin
  begin
    perform pg_temp.act_as(a, aal);
    got := coalesce(public.practice_audio_to_play(practice), 'null');
    raise exception using errcode = 'FZ008', message = got;
  exception
    when sqlstate 'FZ008' then got := sqlerrm;
    when others then got := 'refused ' || sqlstate;
  end;
  return got;
end $$;
select is(
  (select array_agg(format('%s %s (%s) practice %s: %s', x.kind, x.id, l.aal, f.row_data ->> 'id', r.got)
                    order by x.kind, x.id, l.aal, f.row_data ->> 'id')
     from fuzz_actor x
     cross join lateral unnest(case when x.aal is null then array['aal1', 'aal2'] else array[x.aal] end) l(aal)
     join fuzz_row f on f.rel = 'public.practices' and f.row_data ->> 'audio_path' is not null
     cross join lateral (select pg_temp.hear_as(x, (f.row_data ->> 'id')::uuid, l.aal) as got) r
    where r.got is distinct from
          case when pg_temp.may_see(row(x.id, x.role, x.kind, coalesce(x.aal, l.aal))::fuzz_actor, f)
               then f.row_data ->> 'audio_path' else 'refused 42501' end),
  null, 'practice_audio_to_play gives a recording exactly to those who may read its practice');
select ok((select count(*) from fuzz_row f where f.rel = 'public.practices' and f.row_data ->> 'audio_path' is not null
             and exists (select 1 from fuzz_actor x where x.kind = 'client' and pg_temp.may_see(x, f))) >= 1
      and (select count(*) from fuzz_row f where f.rel = 'public.practices' and f.row_data ->> 'audio_path' is not null
             and exists (select 1 from public.coach_clients c join public.programmes p on p.client_id = c.client_id
                                and p.coach_id = c.coach_id
                           join public.programme_items i on i.programme_id = p.id
                          where i.practice_id = (f.row_data ->> 'id')::uuid and p.status <> 'draft'
                            and c.status = 'withdrawn')) >= 1,
  'controls: some client may hear a recording, and one is on a programme under a withdrawn invite');

-- practice_video_to_play, likewise, on every practice with a demo video.
create function pg_temp.watch_as(a fuzz_actor, practice uuid, aal text) returns text language plpgsql as $$
declare got text;
begin
  begin
    perform pg_temp.act_as(a, aal);
    got := coalesce(public.practice_video_to_play(practice), 'null');
    raise exception using errcode = 'FZ009', message = got;
  exception
    when sqlstate 'FZ009' then got := sqlerrm;
    when others then got := 'refused ' || sqlstate;
  end;
  return got;
end $$;
select is(
  (select array_agg(format('%s %s (%s) practice %s: %s', x.kind, x.id, l.aal, f.row_data ->> 'id', r.got)
                    order by x.kind, x.id, l.aal, f.row_data ->> 'id')
     from fuzz_actor x
     cross join lateral unnest(case when x.aal is null then array['aal1', 'aal2'] else array[x.aal] end) l(aal)
     join fuzz_row f on f.rel = 'public.practices' and f.row_data ->> 'video_path' is not null
     cross join lateral (select pg_temp.watch_as(x, (f.row_data ->> 'id')::uuid, l.aal) as got) r
    where r.got is distinct from
          case when pg_temp.may_see(row(x.id, x.role, x.kind, coalesce(x.aal, l.aal))::fuzz_actor, f)
               then f.row_data ->> 'video_path' else 'refused 42501' end),
  null, 'practice_video_to_play gives a demo video exactly to those who may read its practice');
select ok((select count(*) from fuzz_row f where f.rel = 'public.practices' and f.row_data ->> 'video_path' is not null
             and exists (select 1 from fuzz_actor x where x.kind = 'client' and pg_temp.may_see(x, f))) >= 1
      and (select count(*) from fuzz_row f where f.rel = 'public.practices' and f.row_data ->> 'video_path' is not null
             and exists (select 1 from public.coach_clients c join public.programmes p on p.client_id = c.client_id
                                and p.coach_id = c.coach_id
                           join public.programme_items i on i.programme_id = p.id
                          where i.practice_id = (f.row_data ->> 'id')::uuid and p.status <> 'draft'
                            and c.status = 'withdrawn')) >= 1,
  'controls: some client may watch a demo video, and one is on a programme under a withdrawn invite');

select set_eq(
  $$ select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and (has_function_privilege('authenticated', p.oid, 'execute')
                                      or has_function_privilege('anon', p.oid, 'execute')) $$,
  array['todays_items', 'week_items', 'consistency', 'progress_days', 'supplement_days', 'export_my_data', 'set_client_status',
        'set_rest_allowance', 'set_game_settings', 'mark_health_seen', 'mark_voice_note_heard', 'voice_note_to_play',
        'note_file_to_play', 'practice_audio_to_play', 'practice_video_to_play',
        'record_completion', 'revise_programme_item', 'end_programme_item', 'start_programme', 'set_app_member', -- fuzzed here
        'mark_messages_read', -- fuzzed here (write RPCs) and in 065
        'activate_my_membership', 'my_account', 'keepalive', 'invite_client', -- caller-only: 012, 022, 015
        'save_push_subscription', 'forget_push_subscription', -- caller's own browser only: 042
        'set_booking_link', 'coach_booking_link', 'calendly_unmatched_bookings', -- the calling coach's own: 044
        'my_booking_link', -- the caller's own coach's link, while coaching is open: 044
        'create_my_calendar_feed', 'revoke_my_calendar_feed', 'my_calendar_feed', -- the caller's own feed: 047
        'coach_email_settings', 'set_coach_email_settings',
        'request_coach_email_code', 'confirm_coach_email', 'coach_test_email', -- the calling coach's own: 062
        'set_coach_message_alerts', -- the calling coach's own: 065
        'set_my_photo', -- the caller's own photo, a file in their own folder: 063
        'practice_video_space', -- the calling coach's own folder: 064
        'download_summary', -- project-wide download estimate, whole MiB, accepted with one coach: 067, DECISIONS
        'usage_summary'], -- project-wide figures, sizes in whole MiB, accepted with one coach: 039, DECISIONS
  'every RPC the API roles can call is fuzzed here or acts only on the caller');

-- Controls.
select is(
  (select array_agg(format('%s: %s', p.id, r.rel) order by p.id, r.rel)
     from public.profiles p join fuzz_rel r on true
    where p.role = 'client'
      and exists (select 1 from public.coach_clients cc where cc.client_id = p.id and cc.status = 'active')
      and exists (select 1 from fuzz_row f join fuzz_actor x on x.id = p.id
                   where f.rel = r.rel and f.owner = p.id and pg_temp.may_see(x, f))
      and not exists (select 1 from fuzz_seen s where s.actor = p.id and s.rel = r.rel and s.allowed)),
  null, 'controls: each coached client reads their own rows through the same queries');
select is(
  (select array_agg(r.rel order by r.rel) from fuzz_rel r
    where r.rel <> 'storage.objects' -- files: through voice_note_to_play only (the RPC checks)
      and not exists (select 1 from fuzz_seen s where s.kind = 'coach' and s.aal = 'aal2'
                       and s.actor = '11111111-1111-4111-8111-000000000001' and s.rel = r.rel and s.allowed)),
  null, 'controls: the coach (AAL2) reads their clients'' rows in every relation through the same queries');
-- Everything writable lands for its owner or coach, except what goes only through an RPC or the
-- sign-up trigger, or is append-only by design.
select is(
  (select array_agg(format('%s %s', rel, op) order by rel, op) from fuzz_control where reached = 0),
  array[
    'public.client_settings delete', 'public.client_settings insert', -- made at sign-up; rest days by RPC
    'public.coach_clients delete', 'public.coach_clients insert', 'public.coach_clients update', -- RPCs only
    'public.coach_health_reviews delete', 'public.coach_health_reviews insert', 'public.coach_health_reviews update',
    'public.consents delete', 'public.consents update', -- append-only
    'public.messages delete', 'public.messages update', -- written once; read through an RPC
    'public.profiles delete', 'public.profiles insert', -- made at sign-up, deleted with the account
    'public.rest_days update', -- taken or given back, never edited
    'public.screenings delete', 'public.screenings update', -- append-only versions
    'public.sessions delete', -- cancelled, completed or superseded, never deleted
    'public.voice_notes delete', 'public.voice_notes update', -- heard by RPC; a row goes only with its file
    'storage.objects update'], -- files are written once
  'controls: owners and the coach write what is theirs through the same statements');
select ok((select count(*) from fuzz_result where allowed and reached > 0) > 0,
  'controls: the coach''s writes to their own programmes land');

select is(
  (select array_agg(distinct refused order by refused) from fuzz_result
    where refused is not null and refused not in ('42501', '23505', '23503', '23514', '23502', 'P0001', 'PT409', '22023')),
  null, 'every refusal is a refusal (permission, constraint or guard), not a broken query');

-- A coach who no longer has the person (a withdrawn invite, a deleted link) still reads the days
-- their own programmes had due, but nothing the client did: no ticks, no rest days, no progress.
create function pg_temp.schedule_says(coach uuid) returns text language plpgsql as $$
declare
  a fuzz_actor;
  said text;
begin
  select * into a from fuzz_actor x where x.id = coach and x.aal = 'aal2';
  begin
    perform pg_temp.act_as(a, 'aal2');
    select string_agg(c::text, ' ' order by c) into said
      from unnest(array['11111111-1111-4111-8111-000000000103', '00000000-0000-4000-8000-0000000030b0']::uuid[]) c
     where exists (select 1 from public.week_items(c, '2025-02-01', '2025-02-10') w where w.status is not null or w.rest_day)
        or exists (select 1 from public.todays_items(c, '2025-02-04') t where t.status is not null or t.rest_day)
        or exists (select 1 from public.progress_days(c, '2025-01-01', '2025-03-31'))
        or exists (select 1 from public.consistency(c, '2025-02-01', '2025-02-10') k where k.practised_days > 0)
        or exists (select 1 from public.supplement_days(c, '2025-02-01', '2025-02-10') s where s.taken is not null);
    raise exception using errcode = 'FZ007', message = coalesce(said, '');
  exception
    when sqlstate 'FZ007' then said := nullif(sqlerrm, '');
  end;
  return said;
end $$;
select is(pg_temp.schedule_says('00000000-0000-4000-8000-0000000030c2'), null,
  'a coach who no longer has the person reads their own schedule for them, with no ticks or rest days');
reset role;

select * from finish();
rollback;
