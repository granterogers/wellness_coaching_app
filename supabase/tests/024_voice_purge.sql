-- Voice notes go within 24 hours of voice-note consent being withdrawn (brief §15): which notes
-- are due, who may ask, and the hourly job that calls purge-voice-notes. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

-- Client A (coached, health data agreed) agreed to voice notes, recorded three notes (one half an
-- hour before), withdrew, agreed again and recorded a fourth. Client B agreed, never withdrew voice
-- notes, and withdrew reminders. Consent times are the transaction's (the stamp trigger), so notes are dated
-- around it.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000024c0', 'coach@purge.example.test'),
  ('00000000-0000-4000-8000-0000000024a1', 'a@purge.example.test'),
  ('00000000-0000-4000-8000-0000000024b2', 'b@purge.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000024c0', 'coach', 'Coach'),
  ('00000000-0000-4000-8000-0000000024a1', 'client', 'Ana'),
  ('00000000-0000-4000-8000-0000000024b2', 'client', 'Bo');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000024c0', '00000000-0000-4000-8000-0000000024a1', 'active', current_date - 30);
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000024a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000024b2', 'reminders', false, '2026-12'),
  ('00000000-0000-4000-8000-0000000024a1', 'voice_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000024b2', 'voice_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000024a1', 'voice_notes', false, '2026-12'),
  ('00000000-0000-4000-8000-0000000024a1', 'voice_notes', true, '2026-12');
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at) values
  ('00000000-0000-4000-8000-0000000024a1', '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000001.m4a', 5, 'audio/mp4', gen_random_uuid(), now() - interval '2 days'),
  ('00000000-0000-4000-8000-0000000024a1', '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000002.webm', 9, 'audio/webm;codecs=opus', gen_random_uuid(), now() - interval '1 hour'),
  ('00000000-0000-4000-8000-0000000024a1', '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000003.m4a', 4, 'audio/mp4', gen_random_uuid(), now() + interval '1 minute'),
  ('00000000-0000-4000-8000-0000000024b2', '00000000-0000-4000-8000-0000000024b2/00000000-0000-4000-8000-000000000004.m4a', 7, 'audio/mp4', gen_random_uuid(), now() - interval '2 days'),
  ('00000000-0000-4000-8000-0000000024a1', '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000005.m4a', 3, 'audio/mp4', gen_random_uuid(), now() - interval '30 minutes');

select is(
  (select array_agg(storage_path order by id) from public.voice_notes_to_purge(200)),
  array['00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000001.m4a',
        '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000002.webm',
        '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000005.m4a'],
  'due: every note recorded before the client''s latest withdrawal, even though they agreed again');
select is((select count(*) from public.voice_notes_to_purge(200) where client_id = '00000000-0000-4000-8000-0000000024b2'),
  0::bigint, 'not due: a client who never withdrew voice notes (withdrawing reminders leaves them alone)');
select is((select count(*) from public.voice_notes_to_purge(1)), 1::bigint, 'at most max_rows at a time');
select is((select min(id) from public.voice_notes_to_purge(1)),
  (select min(id) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000024a1'),
  'oldest first');
select is((select count(*) from public.voice_notes_to_purge(0)), 1::bigint, 'max_rows below 1 counts as 1');
select is((select count(*) from public.voice_notes_to_purge(null)), 3::bigint, 'no max_rows: the default batch');
select ok(app.note_withdrawn('00000000-0000-4000-8000-0000000024a1', now(), 'voice_notes')
      and not app.note_withdrawn('00000000-0000-4000-8000-0000000024a1', now() + interval '1 microsecond', 'voice_notes'),
  'a note recorded at the very moment of the withdrawal is due; one just after is not');
select ok(not app.note_withdrawn('00000000-0000-4000-8000-0000000024b2', now() - interval '1 year', 'voice_notes'),
  'nothing is due for a client who never withdrew');

-- Who may ask.
select ok(has_function_privilege('service_role', 'public.voice_notes_to_purge(integer)', 'execute'),
  'the service role may list due notes');
select ok(not has_function_privilege('authenticated', 'public.voice_notes_to_purge(integer)', 'execute')
      and not has_function_privilege('anon', 'public.voice_notes_to_purge(integer)', 'execute'),
  'signed-in and anonymous callers may not');
select ok(not has_function_privilege('anon', 'app.note_withdrawn(uuid, timestamptz, text)', 'execute')
      and not has_function_privilege('authenticated', 'app.note_withdrawn(uuid, timestamptz, text)', 'execute'),
  'callers may not use the withdrawal rule directly');
set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-0000000024b2', 'role', 'authenticated')::text, true);
select throws_ok($$ select app.note_withdrawn('00000000-0000-4000-8000-0000000024a1', now(), 'voice_notes') $$,
  '42501', null, 'client B can''t probe when client A withdrew voice notes');
select ok(not app.coach_hears_note('00000000-0000-4000-8000-0000000024a1', now() + interval '1 minute', 'audio/mp4'),
  'nor learn anything through the coach''s helper (B coaches nobody)');
reset role;
select ok(not (select prosecdef from pg_proc where oid = 'app.call_purge_voice_notes()'::regprocedure),
  'the job runs with its caller''s rights (pg_cron, as postgres)');
select ok(not has_function_privilege('authenticated', 'app.call_purge_voice_notes()', 'execute')
      and not has_function_privilege('anon', 'app.call_purge_voice_notes()', 'execute')
      and not has_function_privilege('service_role', 'app.call_purge_voice_notes()', 'execute'),
  'only the job itself (as postgres) can make the call');

set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-0000000024a1', 'role', 'authenticated')::text, true);
select throws_ok($$ select * from public.voice_notes_to_purge(10) $$, '42501', null,
  'a client calling it directly is refused');
reset role;
set local role anon;
select throws_ok($$ select * from public.voice_notes_to_purge(10) $$, '42501', null,
  'an anonymous caller is refused');
reset role;
set local role service_role;
select is((select count(*) from public.voice_notes_to_purge(200)), 3::bigint,
  'the service role, by its own grants, gets the due notes');
reset role;

-- Agreeing again covers new notes only: nobody reaches a due note while it waits for the purge
-- (or if the purge is failing).
set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-0000000024a1', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok($$ insert into storage.objects (bucket_id, name, owner_id) values ('voice-notes',
    '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000005.m4a',
    '00000000-0000-4000-8000-0000000024a1') $$, '42501', null,
  'the client can''t upload the file of a note recorded before withdrawing, even after agreeing again');
select lives_ok($$ insert into storage.objects (bucket_id, name, owner_id) values ('voice-notes',
    '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000003.m4a',
    '00000000-0000-4000-8000-0000000024a1') $$,
  'but uploads the file of a note recorded since');
reset role;
-- A due note whose file arrived before the withdrawal.
insert into storage.objects (bucket_id, name, owner_id) values ('voice-notes',
  '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000002.webm', '00000000-0000-4000-8000-0000000024a1');
create temp table notes_of_a as
  select id, storage_path from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000024a1';
grant select on notes_of_a to authenticated;

set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-0000000024c0', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is((select array_agg(storage_path) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000024a1'),
  array['00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000003.m4a'],
  'the coach (AAL2, linked) sees only the note recorded since agreeing again');
select is((select array_agg(public.voice_note_to_play(id)) from notes_of_a where storage_path like '%000000000003.m4a'),
  array['00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000003.m4a'],
  'and can play only its file');
select throws_ok($$ select public.voice_note_to_play((select id from notes_of_a where storage_path like '%000000000002.webm')) $$,
  '42501', null, 'not a note recorded before the withdrawal');
select throws_ok($$ select public.mark_voice_note_heard((select id from notes_of_a where storage_path like '%000000000002.webm')) $$,
  '42501', null, 'the coach can''t mark a due note heard');
select lives_ok($$ select public.mark_voice_note_heard((select id from notes_of_a where storage_path like '%000000000003.m4a')) $$,
  'but marks the newer one heard');
reset role;

-- Withdrawing is as easy as giving: the client still reads a due note, and removes it themselves.
set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-0000000024a1', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is((select count(*) from public.voice_notes
            where storage_path = '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000005.m4a'),
  1::bigint, 'the client still sees their own due note');
with d as (delete from public.voice_notes
            where storage_path = '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000005.m4a'
            returning 1)
select is((select count(*) from d), 1::bigint, 'and can delete it (it has no file)');
reset role;

-- The hourly job.
select is((select schedule || ' | ' || command from cron.job where jobname = 'purge-voice-notes'),
  '23 * * * * | select app.call_purge_voice_notes()', 'pg_cron calls it hourly');

create temp table queued_before as select coalesce(max(id), 0) as id from net.http_request_queue;
select app.call_purge_voice_notes();
select is((select count(*) from net.http_request_queue where id > (select id from queued_before)), 0::bigint,
  'without its address and secret in Vault, the job asks nothing');

select vault.create_secret('https://project.example.test/', 'project_url');
select vault.create_secret('a-shared-secret-of-at-least-thirty-two-characters', 'cron_secret');
select app.call_purge_voice_notes();
select is(
  (select method::text || ' ' || url from net.http_request_queue where id > (select id from queued_before)),
  'POST https://project.example.test/functions/v1/purge-voice-notes',
  'with them, it posts to the function');
select is(
  (select headers ->> 'x-cron-secret' from net.http_request_queue where id > (select id from queued_before)),
  'a-shared-secret-of-at-least-thirty-two-characters', 'and sends the shared secret');

select * from finish();
rollback;
