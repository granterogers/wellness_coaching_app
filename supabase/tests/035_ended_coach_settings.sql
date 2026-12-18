-- A coach whose link has ended reads the client's health-data and voice-note consents (which decide
-- what they still see), not reminders, and the game settings kept on the link when it ended, not
-- the client's settings row. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

-- Coach E coached K in the first half of 2025; coach N has coached K since August 2025.
-- E coaches L now; the link ends below. N invited P, who never accepted, then withdrew it.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000035e0', 'e@settings.example.test'),
  ('00000000-0000-4000-8000-0000000035c0', 'n@settings.example.test'),
  ('00000000-0000-4000-8000-0000000035a1', 'k@settings.example.test'),
  ('00000000-0000-4000-8000-0000000035a2', 'l@settings.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000035e0', 'coach', 'E'),
  ('00000000-0000-4000-8000-0000000035c0', 'coach', 'N'),
  ('00000000-0000-4000-8000-0000000035a1', 'client', 'K'),
  ('00000000-0000-4000-8000-0000000035a2', 'client', 'L');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000035e0', '00000000-0000-4000-8000-0000000035a1', 'ended', '2025-01-01', '2025-01-06', '2025-06-30'),
  ('00000000-0000-4000-8000-0000000035c0', '00000000-0000-4000-8000-0000000035a1', 'active', '2025-07-15', '2025-08-01', null),
  ('00000000-0000-4000-8000-0000000035e0', '00000000-0000-4000-8000-0000000035a2', 'active', now() - interval '40 days', current_date - 30, null);
insert into public.client_settings (client_id) values
  ('00000000-0000-4000-8000-0000000035a1'), ('00000000-0000-4000-8000-0000000035a2')
on conflict (client_id) do nothing;
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000035a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000035a1', 'voice_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000035a1', 'reminders', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000035a2', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000035a2', 'reminders', true, '2026-12');

-- L's coaching with E: E chooses a protected streak, then the link ends; afterwards the client
-- turns reminders off, and the settings change (as a later coach could).
update public.client_settings set streak_mode = 'protected', weekly_target = 3, pause_days = 1
 where client_id = '00000000-0000-4000-8000-0000000035a2';
update public.coach_clients set status = 'ended', ends_on = current_date
 where coach_id = '00000000-0000-4000-8000-0000000035e0' and client_id = '00000000-0000-4000-8000-0000000035a2';
update public.client_settings set streak_mode = 'daily', weekly_target = 7, pause_days = 4, reminders_enabled = false
 where client_id = '00000000-0000-4000-8000-0000000035a2';
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000035a2', 'reminders', false, '2026-12');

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

-- What the link kept as it ended: the settings in force then, or the defaults when nobody chose any.
select is((select concat_ws(',', ended_streak_mode, ended_weekly_target, ended_pause_days) from public.coach_clients
            where coach_id = '00000000-0000-4000-8000-0000000035e0' and client_id = '00000000-0000-4000-8000-0000000035a2'),
  'protected,3,1', 'ending a link keeps the game settings in force, whatever changes after');
select is((select concat_ws(',', ended_streak_mode, ended_weekly_target, ended_pause_days) from public.coach_clients
            where coach_id = '00000000-0000-4000-8000-0000000035e0' and client_id = '00000000-0000-4000-8000-0000000035a1'),
  'weekly,5,2', 'a link written as ended keeps the client''s settings then (here the defaults)');
select is((select count(*)::int from public.coach_clients
            where client_id in ('00000000-0000-4000-8000-0000000035a1', '00000000-0000-4000-8000-0000000035a2')
              and status <> 'ended' and ended_streak_mode is not null), 0, 'an open link keeps none');
update public.coach_clients set ended_streak_mode = 'none'
 where coach_id = '00000000-0000-4000-8000-0000000035c0' and client_id = '00000000-0000-4000-8000-0000000035a1';
select is((select ended_streak_mode from public.coach_clients
            where coach_id = '00000000-0000-4000-8000-0000000035c0' and client_id = '00000000-0000-4000-8000-0000000035a1'),
  null, 'an open link can''t be given kept settings, even as postgres');
-- With triggers off the constraint still holds: kept settings belong to ended links only.
set local session_replication_role = replica;
select throws_ok($$ update public.coach_clients set ended_streak_mode = 'none', ended_weekly_target = 5, ended_pause_days = 2
                     where coach_id = '00000000-0000-4000-8000-0000000035c0' and client_id = '00000000-0000-4000-8000-0000000035a1' $$,
  '23514', null, 'the constraint, not only the trigger, keeps kept settings to ended links');
set local session_replication_role = origin;

-- Coach E, both links ended.
select pg_temp.as_coach('00000000-0000-4000-8000-0000000035e0', 'aal2');
select is((select array_agg(kind order by kind) from public.consents where user_id = '00000000-0000-4000-8000-0000000035a1'),
  array['health_data', 'voice_notes'], 'a former coach reads the health-data and voice-note consents, not reminders');
select is((select array_agg(kind order by kind) from public.current_consents where user_id = '00000000-0000-4000-8000-0000000035a2'),
  array['health_data'], 'nor a reminders change after the end');
select is((select count(*)::int from public.client_settings
            where client_id in ('00000000-0000-4000-8000-0000000035a1', '00000000-0000-4000-8000-0000000035a2')), 0,
  'nor the client''s settings, whoever coaches them now');
select is((select concat_ws(',', ended_streak_mode, ended_weekly_target, ended_pause_days) from public.coach_clients
            where coach_id = '00000000-0000-4000-8000-0000000035e0' and client_id = '00000000-0000-4000-8000-0000000035a2'),
  'protected,3,1', 'but the settings kept on their own link');
select is(app.coach_reads_consent('00000000-0000-4000-8000-0000000035a1', 'reminders'), false, 'the helper agrees');
select is(app.coach_reads_consent('00000000-0000-4000-8000-0000000035a1', 'voice_notes'), true, 'both ways');
reset role;

-- L withdraws health-data consent after the link ended: the former coach sees the withdrawal, as
-- the logs it hides.
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000035a2', 'health_data', false, '2026-12');
select pg_temp.as_coach('00000000-0000-4000-8000-0000000035e0', 'aal2');
select is((select array[health_consent, sees_logs] from public.coach_client_summary
            where coach_id = '00000000-0000-4000-8000-0000000035e0' and client_id = '00000000-0000-4000-8000-0000000035a2'),
  array[false, false], 'a withdrawal after the link ended reads as withdrawn, like the logs it hides');

-- At AAL1, nothing.
select pg_temp.as_coach('00000000-0000-4000-8000-0000000035e0', 'aal1');
select is((select count(*)::int from public.consents
            where user_id in ('00000000-0000-4000-8000-0000000035a1', '00000000-0000-4000-8000-0000000035a2')), 0,
  'a former coach at AAL1 reads no consents');
select is((select count(*)::int from public.coach_clients where coach_id = '00000000-0000-4000-8000-0000000035e0'), 0,
  'nor their links');

-- Coach N: K now, and an invite to L that N withdrew.
reset role;
insert into public.coach_clients (coach_id, client_id, status, invited_at) values
  ('00000000-0000-4000-8000-0000000035c0', '00000000-0000-4000-8000-0000000035a2', 'invited', now());
update public.coach_clients set status = 'withdrawn'
 where coach_id = '00000000-0000-4000-8000-0000000035c0' and client_id = '00000000-0000-4000-8000-0000000035a2';
select pg_temp.as_coach('00000000-0000-4000-8000-0000000035c0', 'aal2');
select is((select array_agg(kind order by kind) from public.consents where user_id = '00000000-0000-4000-8000-0000000035a1'),
  array['health_data', 'reminders', 'voice_notes'], 'the coach now reads every kind of consent');
select is((select concat_ws(',', streak_mode, weekly_target, pause_days) from public.client_settings
            where client_id = '00000000-0000-4000-8000-0000000035a1'), 'weekly,5,2', 'and the client''s settings');
select is((select count(*)::int from public.client_settings where client_id = '00000000-0000-4000-8000-0000000035a2'), 0,
  'a withdrawn invite reads no settings');
select is((select count(*)::int from public.consents where user_id = '00000000-0000-4000-8000-0000000035a2'), 0,
  'nor consents');
select is((select ended_streak_mode from public.coach_clients
            where coach_id = '00000000-0000-4000-8000-0000000035c0' and client_id = '00000000-0000-4000-8000-0000000035a2'),
  null, 'and keeps no settings');

-- The client still reads all of their own, and their own link's kept settings.
select pg_temp.as_client('00000000-0000-4000-8000-0000000035a2');
select is((select count(*)::int from public.consents where user_id = '00000000-0000-4000-8000-0000000035a2'), 4,
  'the client reads every consent event of their own');
select is((select concat_ws(',', streak_mode, reminders_enabled) from public.client_settings
            where client_id = '00000000-0000-4000-8000-0000000035a2'), 'daily,f', 'and their settings as they are now');

select * from finish();
rollback;
