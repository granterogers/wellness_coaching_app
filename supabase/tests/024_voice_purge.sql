-- Voice notes go within 24 hours of voice-note consent being withdrawn (brief §15): which notes
-- are due, who may ask, and the hourly job that calls purge-voice-notes. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

-- Client A agreed, recorded two notes, withdrew, agreed again and recorded a third. Client B agreed
-- and never withdrew. Consent times are the transaction's (the stamp trigger), so notes are dated
-- around it.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000024a1', 'a@purge.example.test'),
  ('00000000-0000-4000-8000-0000000024b2', 'b@purge.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000024a1', 'client', 'Ana'),
  ('00000000-0000-4000-8000-0000000024b2', 'client', 'Bo');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000024a1', 'voice_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000024b2', 'voice_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000024a1', 'voice_notes', false, '2026-12'),
  ('00000000-0000-4000-8000-0000000024a1', 'voice_notes', true, '2026-12');
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at) values
  ('00000000-0000-4000-8000-0000000024a1', '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000001.m4a', 5, 'audio/mp4', gen_random_uuid(), now() - interval '2 days'),
  ('00000000-0000-4000-8000-0000000024a1', '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000002.webm', 9, 'audio/webm;codecs=opus', gen_random_uuid(), now() - interval '1 hour'),
  ('00000000-0000-4000-8000-0000000024a1', '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000003.m4a', 4, 'audio/mp4', gen_random_uuid(), now() + interval '1 minute'),
  ('00000000-0000-4000-8000-0000000024b2', '00000000-0000-4000-8000-0000000024b2/00000000-0000-4000-8000-000000000004.m4a', 7, 'audio/mp4', gen_random_uuid(), now() - interval '2 days');

select is(
  (select array_agg(storage_path order by id) from public.voice_notes_to_purge(200)),
  array['00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000001.m4a',
        '00000000-0000-4000-8000-0000000024a1/00000000-0000-4000-8000-000000000002.webm'],
  'due: every note recorded before the client''s latest withdrawal, even though they agreed again');
select is((select count(*) from public.voice_notes_to_purge(200) where client_id = '00000000-0000-4000-8000-0000000024b2'),
  0::bigint, 'not due: a client who never withdrew');
select is((select count(*) from public.voice_notes_to_purge(1)), 1::bigint, 'at most max_rows at a time');
select is((select min(id) from public.voice_notes_to_purge(1)),
  (select min(id) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000024a1'),
  'oldest first');
select is((select count(*) from public.voice_notes_to_purge(0)), 1::bigint, 'max_rows below 1 counts as 1');
select is((select count(*) from public.voice_notes_to_purge(null)), 2::bigint, 'no max_rows: the default batch');

-- Who may ask.
select ok(has_function_privilege('service_role', 'public.voice_notes_to_purge(integer)', 'execute'),
  'the service role may list due notes');
select ok(not has_function_privilege('authenticated', 'public.voice_notes_to_purge(integer)', 'execute')
      and not has_function_privilege('anon', 'public.voice_notes_to_purge(integer)', 'execute'),
  'signed-in and anonymous callers may not');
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
