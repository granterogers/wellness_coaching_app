-- A coach whose link has ended reads the client's consent events stamped while they coached, and
-- the client's settings only while no later coach has taken the client on. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

-- Coach E coached K in the first half of 2025; coach N has coached K since August 2025.
-- E coached M until March 2025, then N until September 2025; nobody since.
-- E's link with L ended 90 minutes ago; N invited L an hour ago (not yet accepted).
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000035e0', 'e@settings.example.test'),
  ('00000000-0000-4000-8000-0000000035c0', 'n@settings.example.test'),
  ('00000000-0000-4000-8000-0000000035a1', 'k@settings.example.test'),
  ('00000000-0000-4000-8000-0000000035a2', 'l@settings.example.test'),
  ('00000000-0000-4000-8000-0000000035a3', 'm@settings.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000035e0', 'coach', 'E'),
  ('00000000-0000-4000-8000-0000000035c0', 'coach', 'N'),
  ('00000000-0000-4000-8000-0000000035a1', 'client', 'K'),
  ('00000000-0000-4000-8000-0000000035a2', 'client', 'L'),
  ('00000000-0000-4000-8000-0000000035a3', 'client', 'M');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000035e0', '00000000-0000-4000-8000-0000000035a1', 'ended', '2025-01-01', '2025-01-06', '2025-06-30'),
  ('00000000-0000-4000-8000-0000000035c0', '00000000-0000-4000-8000-0000000035a1', 'active', '2025-07-15', '2025-08-01', null),
  ('00000000-0000-4000-8000-0000000035e0', '00000000-0000-4000-8000-0000000035a3', 'ended', '2025-01-01', '2025-01-06', '2025-03-31'),
  ('00000000-0000-4000-8000-0000000035c0', '00000000-0000-4000-8000-0000000035a3', 'ended', '2025-04-01', '2025-04-07', '2025-09-30'),
  ('00000000-0000-4000-8000-0000000035c0', '00000000-0000-4000-8000-0000000035a2', 'invited', now() - interval '1 hour', null, null);
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on, ended_at) values
  ('00000000-0000-4000-8000-0000000035e0', '00000000-0000-4000-8000-0000000035a2', 'ended', now() - interval '30 days',
   current_date - 30, current_date, now() - interval '90 minutes');
insert into public.client_settings (client_id) values
  ('00000000-0000-4000-8000-0000000035a1'), ('00000000-0000-4000-8000-0000000035a2'), ('00000000-0000-4000-8000-0000000035a3')
on conflict (client_id) do nothing;

-- K's consent events: health data and reminders granted before E's link ended (2025-06-30 23:00
-- UTC, the end of its last day in London's summer time), one stamped at that very moment, and
-- reminders withdrawn while with N. Stamped by hand (consents_stamp stamps now()).
insert into public.consents (id, user_id, kind, granted, policy_version) overriding system value values
  (3501, '00000000-0000-4000-8000-0000000035a1', 'health_data', true, '2026-12'),
  (3502, '00000000-0000-4000-8000-0000000035a1', 'reminders', true, '2026-12'),
  (3503, '00000000-0000-4000-8000-0000000035a1', 'voice_notes', true, '2026-12'),
  (3504, '00000000-0000-4000-8000-0000000035a1', 'reminders', false, '2026-12');
set local session_replication_role = replica;
update public.consents set granted_at = '2025-01-05 09:00Z' where id in (3501, 3502);
update public.consents set granted_at = '2025-06-30 23:00Z' where id = 3503;
update public.consents set withdrawn_at = '2025-10-01 09:00Z' where id = 3504;
set local session_replication_role = origin;

create function pg_temp.as_coach(coach uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', coach, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
create function pg_temp.as_client(client uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', client, 'role', 'authenticated', 'aal', 'aal1')::text, true),
         set_config('role', 'authenticated', true);
$$;
-- pg_temp functions are private to their creator unless granted.
grant execute on function pg_temp.as_coach(uuid, text) to public;
grant execute on function pg_temp.as_client(uuid) to public;

-- Coach E, whose link with K ended.
select pg_temp.as_coach('00000000-0000-4000-8000-0000000035e0', 'aal2');
select is((select array_agg(id order by id) from public.consents where user_id = '00000000-0000-4000-8000-0000000035a1'),
  array[3501, 3502]::bigint[],
  'a former coach reads the consent events from their time: not one stamped as the link ended, nor after');
select is((select array_agg(kind || ':' || granted order by kind) from public.current_consents
            where user_id = '00000000-0000-4000-8000-0000000035a1'),
  array['health_data:true', 'reminders:true'],
  'their current consents are as they stood when the link ended');
select is((select health_consent from public.coach_client_summary
            where coach_id = '00000000-0000-4000-8000-0000000035e0' and client_id = '00000000-0000-4000-8000-0000000035a1'),
  true, 'and so is the roster''s consent');
select is((select count(*)::int from public.client_settings where client_id = '00000000-0000-4000-8000-0000000035a1'), 0,
  'no settings for a client another coach has taken on since (they could have changed them)');
select is((select count(*)::int from public.client_settings where client_id = '00000000-0000-4000-8000-0000000035a3'), 0,
  'nor for one whose next coaching has ended too');
select is((select count(*)::int from public.client_settings where client_id = '00000000-0000-4000-8000-0000000035a2'), 1,
  'but the settings of a client only invited by another coach since (an invite changes nothing)');
select is(app.coach_reads_settings('00000000-0000-4000-8000-0000000035a2'), true, 'the helper agrees');
select is(app.coach_reads_consent('00000000-0000-4000-8000-0000000035a1', '2025-06-30 22:59:59Z'), true,
  'a consent stamped a second before the end is from their time');

-- At AAL1, nothing.
select pg_temp.as_coach('00000000-0000-4000-8000-0000000035e0', 'aal1');
select is((select count(*)::int from public.consents where user_id = '00000000-0000-4000-8000-0000000035a1'), 0,
  'a former coach at AAL1 reads no consents');
select is((select count(*)::int from public.client_settings
            where client_id in ('00000000-0000-4000-8000-0000000035a2', '00000000-0000-4000-8000-0000000035a3')), 0,
  'nor settings');

-- Coach N: K now, and M's coaching that ended later than E's.
select pg_temp.as_coach('00000000-0000-4000-8000-0000000035c0', 'aal2');
select is((select array_agg(id order by id) from public.consents where user_id = '00000000-0000-4000-8000-0000000035a1'),
  array[3501, 3502, 3503, 3504]::bigint[], 'the coach now reads every consent event');
select is((select granted from public.current_consents
            where user_id = '00000000-0000-4000-8000-0000000035a1' and kind = 'reminders'), false,
  'and the reminders withdrawal as current');
select is((select count(*)::int from public.client_settings where client_id = '00000000-0000-4000-8000-0000000035a1'), 1,
  'and the settings');
select is((select count(*)::int from public.client_settings where client_id = '00000000-0000-4000-8000-0000000035a3'), 1,
  'the latest coach to end reads the settings while nobody has come after');
select is((select count(*)::int from public.client_settings where client_id = '00000000-0000-4000-8000-0000000035a2'), 0,
  'an invite not yet accepted reads no settings');

-- The client still reads all of their own.
select pg_temp.as_client('00000000-0000-4000-8000-0000000035a1');
select is((select count(*)::int from public.consents where user_id = '00000000-0000-4000-8000-0000000035a1'), 4,
  'the client reads every consent event of their own');

select * from finish();
rollback;
