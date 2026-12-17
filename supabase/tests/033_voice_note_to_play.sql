-- voice_note_to_play (voice-note-url's question to Postgres): the file only for a coach at AAL2
-- who may hear the note then; a missing note answers exactly as a forbidden one. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000033c1', 'c1@play.test'), ('00000000-0000-4000-8000-0000000033c2', 'c2@play.test'),
  ('00000000-0000-4000-8000-0000000033a1', 'a@play.test'),  ('00000000-0000-4000-8000-0000000033b1', 'b@play.test'),
  ('00000000-0000-4000-8000-0000000033e1', 'i@play.test'),  ('00000000-0000-4000-8000-0000000033d1', 'h@play.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000033c1', 'coach', 'C1'), ('00000000-0000-4000-8000-0000000033c2', 'coach', 'C2'),
  ('00000000-0000-4000-8000-0000000033a1', 'client', 'A'), ('00000000-0000-4000-8000-0000000033b1', 'client', 'B'),
  ('00000000-0000-4000-8000-0000000033e1', 'client', 'Invited'), ('00000000-0000-4000-8000-0000000033d1', 'client', 'Withdrew health');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on) values
  ('00000000-0000-4000-8000-0000000033c1', '00000000-0000-4000-8000-0000000033a1', 'active', now(), current_date - 30),
  ('00000000-0000-4000-8000-0000000033c1', '00000000-0000-4000-8000-0000000033b1', 'active', now(), current_date - 30),
  ('00000000-0000-4000-8000-0000000033c1', '00000000-0000-4000-8000-0000000033d1', 'active', now(), current_date - 30),
  ('00000000-0000-4000-8000-0000000033c1', '00000000-0000-4000-8000-0000000033e1', 'invited', now(), null);
insert into public.consents (user_id, kind, granted, policy_version)
select u, k, true, '2026-12' from unnest(array['00000000-0000-4000-8000-0000000033a1', '00000000-0000-4000-8000-0000000033b1',
  '00000000-0000-4000-8000-0000000033e1', '00000000-0000-4000-8000-0000000033d1']::uuid[]) u, unnest(array['health_data', 'voice_notes']) k;
insert into public.voice_notes (id, client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at) overriding system value
select 33000 + n, c, c || '/00000000-0000-4000-8000-0000000330' || lpad(n::text, 2, '0') || '.m4a', 3, 'audio/mp4', gen_random_uuid(), now() - interval '1 day'
  from (values (1, '00000000-0000-4000-8000-0000000033a1'::uuid), (2, '00000000-0000-4000-8000-0000000033e1'::uuid),
               (3, '00000000-0000-4000-8000-0000000033d1'::uuid)) v(n, c);
insert into storage.objects (bucket_id, name) select 'voice-notes', storage_path from public.voice_notes where id between 33001 and 33003;
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000033d1', 'health_data', false, '2026-12');

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  set local role authenticated;
$$;

select pg_temp.as_('00000000-0000-4000-8000-0000000033c1', 'aal2');
select is(public.voice_note_to_play(33001), '00000000-0000-4000-8000-0000000033a1/00000000-0000-4000-8000-000000033001.m4a',
  'control: the linked coach (AAL2) gets the file');
select throws_ok('select public.voice_note_to_play(33002)', '42501', null, 'not an invited client''s note (profile and status only)');
select throws_ok('select public.voice_note_to_play(33003)', '42501', null, 'not after health-data consent was withdrawn');
select throws_ok('select public.voice_note_to_play(-1)', '42501', 'not allowed', 'a missing note answers exactly as a forbidden one');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000033c1', 'aal1');
select throws_ok('select public.voice_note_to_play(33001)', '42501', null, 'not the coach at AAL1');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000033c2', 'aal2');
select throws_ok('select public.voice_note_to_play(33001)', '42501', null, 'not an unlinked coach');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000033a1', 'aal2');
select throws_ok('select public.voice_note_to_play(33001)', '42501', null, 'not the client who recorded it');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000033b1', 'aal2');
select throws_ok('select public.voice_note_to_play(33001)', '42501', null, 'not client B');
reset role;
select ok(not has_function_privilege('anon', 'public.voice_note_to_play(bigint)', 'execute'), 'anon may not call it');
select is((select proconfig from pg_proc where oid = 'public.voice_note_to_play(bigint)'::regprocedure),
  array['search_path=""'], 'definer with an empty search_path');
select * from finish();
rollback;
