-- Downloads this month, estimated (DECISIONS 2026-12-30): the functions that sign a file add its
-- size through note_download (service role only); a coach at AAL2 reads the month through
-- download_summary; the daily summary carries the same figure. Only sizes, per day and bucket:
-- never which file or who. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(42);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000067c0', 'c@downloads.example.test'),
  ('00000000-0000-4000-8000-0000000067a1', 'a@downloads.example.test'),
  ('00000000-0000-4000-8000-0000000067c2', 'c2@downloads.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000067c0', 'coach', 'C', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000067c2', 'coach', 'C Two', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000067a1', 'client', 'Ada Seven', 'Europe/London');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000067c0', '00000000-0000-4000-8000-0000000067a1', 'active', current_date - 3);

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(uuid, text) to public;
create function pg_temp.utc() returns date language sql as $$ select (now() at time zone 'UTC')::date $$;
grant execute on function pg_temp.utc() to public;
create function pg_temp.month() returns date language sql as $$ select date_trunc('month', pg_temp.utc())::date $$;
grant execute on function pg_temp.month() to public;

-- Known counts: a download last month, one earlier this month (when today isn't the 1st), one past
-- the 400 days kept, and today's calls.
delete from app.usage_counts;
insert into app.usage_counts (day, kind, name, count, bytes) values
  (pg_temp.month() - 1, 'download', 'practice-audio', 4, 900 * 1048576),
  (pg_temp.utc() - 401, 'download', 'voice-notes', 1, 5000),
  (pg_temp.utc(), 'function', 'practice-audio-url', 7, 0);
insert into app.usage_counts (day, kind, name, count, bytes)
  select pg_temp.month(), 'download', 'practice-video', 2, 3 * 1048576
   where pg_temp.month() < pg_temp.utc();
-- Files: a 9 MB recording and a 300 kB video note, a file Storage never sized.
insert into storage.objects (bucket_id, name, metadata) values
  ('practice-audio', '00000000-0000-4000-8000-0000000067c0/00000000-0000-4000-8000-0000000067f1.m4a',
   '{"size": 9437184}'),
  ('video-notes', '00000000-0000-4000-8000-0000000067a1/00000000-0000-4000-8000-0000000067f2.mp4',
   '{"size": 307200}'),
  ('voice-notes', '00000000-0000-4000-8000-0000000067a1/odd.webm', '{"size": "unknown"}');

-- Nobody but the service role counts.
set local role anon;
select throws_ok($$ select public.note_download('practice-audio', 'x') $$, '42501', null, 'anon cannot count a download');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000067a1', 'aal2');
select throws_ok($$ select public.note_download('practice-audio', 'x') $$, '42501', null, 'a client cannot');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000067c0', 'aal2');
select throws_ok($$ select public.note_download('practice-audio', 'x') $$, '42501', null, 'nor the coach');
select throws_ok($$ select count(*) from app.usage_counts $$, '42501', null, 'and the coach reads no counts directly');
reset role;

set local role service_role;
select is(public.note_download('practice-audio',
                               '00000000-0000-4000-8000-0000000067c0/00000000-0000-4000-8000-0000000067f1.m4a'),
          9437184::bigint, 'the service role counts a recording signed: its size as Storage recorded it');
select is(public.note_download('practice-audio',
                               '00000000-0000-4000-8000-0000000067c0/00000000-0000-4000-8000-0000000067f1.m4a'),
          9437184::bigint, 'and again for the next download');
select is(public.note_download('video-notes',
                               '00000000-0000-4000-8000-0000000067a1/00000000-0000-4000-8000-0000000067f2.mp4'),
          307200::bigint, 'a video note too');
select is(public.note_download('practice-video', '00000000-0000-4000-8000-0000000067c0/gone.mp4'), 0::bigint,
  'a file Storage doesn''t have adds nothing');
select is(public.note_download('voice-notes', '00000000-0000-4000-8000-0000000067a1/odd.webm'), 0::bigint,
  'nor does one it never sized');
select is(public.note_download('practice-audio',
                               '00000000-0000-4000-8000-0000000067a1/00000000-0000-4000-8000-0000000067f2.mp4'),
          0::bigint, 'a file is looked for in the bucket named, not another');
select throws_ok($$ select public.note_download('profile-photos', 'x') $$, '22023', null,
  'only the buckets whose files are signed are counted');
select throws_ok($$ select public.note_download('Ada Seven', 'x') $$, '22023', null, 'so no name fits');
select throws_ok($$ select public.note_download(null, 'x') $$, '22023', null, 'nor nothing');
select throws_ok($$ select count(*) from app.usage_counts $$, '42501', null,
  'the service role counts only through note_download');
select throws_ok($$ select public.note_usage('download', 'practice-audio') $$, '23514', null,
  'and a download can''t be counted as a call or an email without its bytes');
reset role;

select is((select row(count, bytes)::text from app.usage_counts
            where day = pg_temp.utc() and kind = 'download' and name = 'practice-audio'),
          row(2::bigint, 2 * 9437184::bigint)::text, 'downloads add up per day and bucket: files and bytes');
select is((select row(count, bytes)::text from app.usage_counts
            where day = pg_temp.utc() and kind = 'download' and name = 'video-notes'),
          row(1::bigint, 307200::bigint)::text, 'each bucket on its own row');
select is((select count(*) from app.usage_counts where kind = 'download' and day = pg_temp.utc()), 2::bigint,
  'nothing added for files that weren''t there');
select is((select count(*) from app.usage_counts where day < pg_temp.utc() - 400), 0::bigint,
  'counts older than 400 days go');
select is((select array_agg(a.attname::text order by a.attnum) from pg_attribute a
            where a.attrelid = 'app.usage_counts'::regclass and a.attnum > 0 and not a.attisdropped),
          array['day', 'kind', 'name', 'count', 'bytes'], 'the counts hold no file, path or person');

-- The table's own rules.
select throws_ok($$ insert into app.usage_counts (day, kind, name, count, bytes)
                    values (current_date - 2, 'function', 'invite-client', 1, 10) $$, '23514', null,
  'only download rows carry bytes');
select throws_ok($$ insert into app.usage_counts (day, kind, name, count, bytes)
                    values (current_date - 2, 'download', 'practice-audio', 1, -1) $$, '23514', null,
  'and never fewer than none');
select throws_ok($$ insert into app.usage_counts (day, kind, name, count, bytes)
                    values (current_date - 2, 'download', 'practice-audio', 1, 0) $$, '23514', null,
  'a download row always carries its bytes');
select throws_ok($$ insert into app.usage_counts (day, kind, name, count, bytes)
                    values (current_date - 2, 'download', 'profile-photos', 1, 1) $$, '23514', null,
  'a download only from a bucket whose files are signed');

-- Reading the estimate: a coach at AAL2 only.
set local role anon;
select throws_ok($$ select * from public.download_summary() $$, '42501', null, 'anon cannot read the estimate');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000067a1', 'aal2');
select throws_ok($$ select * from public.download_summary() $$, '42501', null, 'a client cannot');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000067ff', 'aal2');
select throws_ok($$ select * from public.download_summary() $$, '42501', null, 'nor a token whose account is gone');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000067c0', 'aal1');
select throws_ok($$ select * from public.download_summary() $$, '42501', null, 'the coach needs AAL2');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000067c0', 'aal2');
select is(
  (select row(downloads_month, files_month, counted_since)::text from public.download_summary()),
  row(ceil((2 * 9437184 + 307200
            + case when pg_temp.month() < pg_temp.utc() then 3 * 1048576 else 0 end) / 1048576.0)::bigint * 1048576,
      3 + case when pg_temp.month() < pg_temp.utc() then 2 else 0 end::bigint,
      pg_temp.month() - 1)::text,
  'the coach reads this month''s bytes (in whole MiB, last month left out), the files, and since when');
-- Project-wide, as accepted with one coach (DECISIONS 2026-12-30, "Before a second coach account"):
-- another coach at AAL2, with no clients, reads the same figure. Limiting it to an owner coach has to
-- change this test on purpose.
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000067c2', 'aal2');
select is(
  (select row(downloads_month, files_month, counted_since)::text from public.download_summary()),
  row(ceil((2 * 9437184 + 307200
            + case when pg_temp.month() < pg_temp.utc() then 3 * 1048576 else 0 end) / 1048576.0)::bigint * 1048576,
      3 + case when pg_temp.month() < pg_temp.utc() then 2 else 0 end::bigint,
      pg_temp.month() - 1)::text,
  'a second coach at AAL2 reads the same project-wide figure (accepted with one coach)');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000067c0', 'aal2');
select is((select calls_today from public.usage_summary()), 7::bigint,
  'downloads aren''t counted as calls');
reset role;

-- The daily summary carries the estimate; an alert doesn't.
select is(
  app.coach_payload_now('00000000-0000-4000-8000-0000000067c0', 'digest',
                        jsonb_build_object('clients', jsonb_build_array(jsonb_build_object(
                          'client_id', '00000000-0000-4000-8000-0000000067a1', 'full_name', 'Ada Seven')),
                          'events', '[]'::jsonb), true, true) -> 'downloads_month',
  to_jsonb((select app.downloads_this_month())), 'the summary carries the month''s estimate');
-- The same summary still carries what 20270129100000_messages.sql added (unread figures per client):
-- this migration redefines the function after it, so a lost redefinition shows here.
select is(
  app.coach_payload_now('00000000-0000-4000-8000-0000000067c0', 'digest',
                        jsonb_build_object('clients', jsonb_build_array(jsonb_build_object(
                          'client_id', '00000000-0000-4000-8000-0000000067a1', 'full_name', 'Ada Seven')),
                          'events', '[]'::jsonb), true, true) -> 'clients' -> 0 -> 'unread_messages',
  '0'::jsonb, 'and each client''s unread messages, as the messages migration left it');
select is(app.downloads_this_month() % 1048576, 0::bigint, 'in whole MiB');
select ok(
  not (app.coach_payload_now('00000000-0000-4000-8000-0000000067c0', 'alert',
                             jsonb_build_object('events', jsonb_build_array(jsonb_build_object(
                               'client_id', '00000000-0000-4000-8000-0000000067a1', 'kind', 'first_signin',
                               'full_name', 'Ada Seven', 'occurred_at', now()))), true, true) ? 'downloads_month'),
  'an alert doesn''t');

-- What the figures are, and who holds what, pinned.
select is(pg_get_function_result('public.download_summary()'::regprocedure),
  'TABLE(downloads_month bigint, files_month bigint, counted_since date)',
  'download_summary returns project figures only');
select function_privs_are('public', 'note_download', array['text', 'text'], 'authenticated', array[]::text[],
  'authenticated cannot count downloads');
select function_privs_are('public', 'note_download', array['text', 'text'], 'service_role', array['EXECUTE'],
  'the service role can');
select function_privs_are('public', 'download_summary', array[]::text[], 'anon', array[]::text[],
  'anon cannot read the estimate');
select function_privs_are('public', 'download_summary', array[]::text[], 'authenticated', array['EXECUTE'],
  'authenticated may call the estimate (the function itself asks for a coach at AAL2)');
select function_privs_are('public', 'note_download', array['text', 'text'], 'anon', array[]::text[],
  'anon cannot count downloads');
select ok(not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r
                       where has_function_privilege(r, 'app.downloads_this_month()', 'execute')),
  'the month''s figure: no API role');

select * from finish();
rollback;
