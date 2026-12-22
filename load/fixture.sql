-- The load test's people (brief §19.2 layer 10): 500 active clients, 50 each with ten coaches (a one-person
-- practice's realistic roster; DECISIONS 2026-12-22), each client consenting and screened, with three
-- practices due every day in Europe/London. Fake people only. Applied as postgres to local Supabase
-- before `k6 run load/today.js`; safe to run again (dates are set afresh, the day's ticks cleared).
-- `pnpm db:reset` removes it. Ids: clients aaaaaaaa-0000-4000-8000-000000000001 to …000000000500,
-- coaches aaaaaaaa-0000-4000-9000-000000000001 to …000000000010 (client n is coach ⌈n / 50⌉'s).
create temp table load_people as
select n, ('aaaaaaaa-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid as id,
       ('aaaaaaaa-0000-4000-9000-' || lpad(((n - 1) / 50 + 1)::text, 12, '0'))::uuid as coach
  from generate_series(1, 500) n;
create temp table load_coaches as
select k, ('aaaaaaaa-0000-4000-9000-' || lpad(k::text, 12, '0'))::uuid as id from generate_series(1, 10) k;

-- Sign-in accounts as Auth writes them (empty token columns, which Auth can't read as null).
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data,
  raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change,
  email_change_token_new, email_change_token_current, reauthentication_token, phone_change, phone_change_token)
select '00000000-0000-0000-0000-000000000000', x.id, 'authenticated', 'authenticated', x.email, now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', '', '', '', ''
  from (select id, 'load-' || n || '@load.example.test' as email from load_people
        union all select id, 'load-coach-' || k || '@load.example.test' from load_coaches) x
on conflict (id) do nothing;

insert into public.profiles (id, role, full_name, locale, timezone)
select id, 'client', 'Load ' || n, 'en', 'Europe/London' from load_people
union all select id, 'coach', 'Load coach ' || k, 'en', 'Europe/London' from load_coaches
on conflict (id) do nothing;

insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on)
select coach, id, 'active', now() - interval '6 weeks', current_date - 30 from load_people
on conflict (coach_id, client_id) do update set status = 'active', started_on = excluded.started_on;

insert into public.client_settings (client_id) select id from load_people on conflict do nothing;

insert into public.consents (user_id, kind, granted, policy_version)
select p.id, 'health_data', true, '2026-12' from load_people p
 where not exists (select 1 from public.consents c where c.user_id = p.id and c.kind = 'health_data');

insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
select p.id, false, false, false, '2026-12' from load_people p
 where not exists (select 1 from public.screenings s where s.client_id = p.id);

-- Three practices for each coach: client n's item i is aaaaaaaa-3333-4i00-8000-<n>.
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min)
select ('aaaaaaaa-1111-4000-8000-' || lpad((k * 10 + i)::text, 12, '0'))::uuid, c.id,
       (array['breathwork', 'mobility', 'meditation'])[i], 'Practice ' || i, 'Práctica ' || i, 10
  from load_coaches c, generate_series(1, 3) i
on conflict (id) do nothing;

insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status)
select ('aaaaaaaa-2222-4000-8000-' || lpad(n::text, 12, '0'))::uuid, coach, id, 'Load', current_date - 30,
       current_date + 60, 'active'
  from load_people
on conflict (id) do update set starts_on = excluded.starts_on, ends_on = excluded.ends_on, status = 'active';

insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, sort_order, valid_from)
select ('aaaaaaaa-3333-4' || i || '00-8000-' || lpad(p.n::text, 12, '0'))::uuid,
       ('aaaaaaaa-2222-4000-8000-' || lpad(p.n::text, 12, '0'))::uuid,
       ('aaaaaaaa-1111-4000-8000-' || lpad((((p.n - 1) / 50 + 1) * 10 + i)::text, 12, '0'))::uuid, 'daily',
       (array['morning', 'afternoon', 'evening'])[i], i, current_date - 30
  from load_people p, generate_series(1, 3) i
on conflict (id) do update set valid_from = excluded.valid_from, valid_to = null;

-- Four weeks of history, as a practice four weeks in would have (the roster and the week read it):
-- about seven in ten practices done each day, with a feeling on the first one done. Set afresh each
-- run, which also clears the day the test ticks.
-- History goes in with triggers and foreign-key checks off (replica mode): the tick guard runs per
-- row and takes minutes for 29,000 rows. The rows are valid for the guards and the keys alike.
delete from public.completions where client_id in (select id from load_people);
set session_replication_role = replica;
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at,
                                client_generated_id)
select p.id, ('aaaaaaaa-3333-4' || i || '00-8000-' || lpad(p.n::text, 12, '0'))::uuid, t.today - d, 'Europe/London',
       'done', ((t.today - d) + make_interval(hours => 7 + 4 * i)) at time zone 'Europe/London',
       md5('load-tick-' || p.n || '-' || i || '-' || d)::uuid
  from load_people p, generate_series(1, 3) i, generate_series(1, 28) d,
       (select (now() at time zone 'Europe/London')::date as today) t
 where (p.n * 7 + i * 3 + d * 5) % 10 < 7;
insert into public.feedback (completion_id, client_id, mood, note, client_generated_id, created_at)
select distinct on (c.client_id, c.scheduled_for) c.id, c.client_id, 2 + (c.id % 4)::int, null,
       md5('load-feel-' || c.id)::uuid, c.completed_at + interval '2 minutes'
  from public.completions c
 where c.client_id in (select id from load_people)
 order by c.client_id, c.scheduled_for, c.completed_at;
set session_replication_role = origin;

-- Fresh planner statistics, as a database that grew to this size would have.
analyze public.profiles, public.coach_clients, public.client_settings, public.consents, public.practices,
  public.programmes, public.programme_items, public.completions, public.feedback;
