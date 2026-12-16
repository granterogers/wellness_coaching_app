-- The live e2e client: active with the seed coach, consenting, with exactly three practices due
-- every day (the seed clients' practices change with the weekday). Fake person only. Applied as
-- postgres before the live tests; safe to run again (dates and statuses are set afresh each time).
-- `pnpm db:reset` removes it.
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data,
  raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change,
  email_change_token_new, email_change_token_current, reauthentication_token, phone_change, phone_change_token)
values ('00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-00000000e2e1', 'authenticated',
  'authenticated', 'live.e2e@example.test', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(),
  '', '', '', '', '', '', '', '')
on conflict (id) do nothing;

insert into public.profiles (id, role, full_name, locale, timezone)
values ('11111111-1111-4111-8111-00000000e2e1', 'client', 'Live Test', 'en', 'Europe/London')
on conflict (id) do nothing;

insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on)
values ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-00000000e2e1', 'active',
  now() - interval '2 weeks', current_date - 7)
on conflict (coach_id, client_id) do update set status = 'active', started_on = excluded.started_on;

insert into public.client_settings (client_id) values ('11111111-1111-4111-8111-00000000e2e1')
on conflict do nothing;

insert into public.consents (user_id, kind, granted, policy_version)
select '11111111-1111-4111-8111-00000000e2e1', kind, true, '2026-12'
from unnest(array['health_data', 'voice_notes', 'reminders']) as kind
where not exists (select 1 from public.consents where user_id = '11111111-1111-4111-8111-00000000e2e1');

insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
select '11111111-1111-4111-8111-00000000e2e1', false, false, false, '2026-12'
where not exists (select 1 from public.screenings where client_id = '11111111-1111-4111-8111-00000000e2e1');

insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status)
values ('33333333-3333-4333-8333-00000000e2e1', '11111111-1111-4111-8111-000000000001',
  '11111111-1111-4111-8111-00000000e2e1', 'Live test', current_date - 7, current_date + 60, 'active')
on conflict (id) do update set starts_on = excluded.starts_on, ends_on = excluded.ends_on, status = 'active';

insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, sort_order, valid_from)
select ('44444444-4444-4444-8444-00000000e2e' || n)::uuid, '33333333-3333-4333-8333-00000000e2e1',
       ('22222222-2222-4222-8222-0000000000' || practice)::uuid, 'daily', slot, 1, current_date - 7
from (values (1, '03', 'morning'), (2, '10', 'afternoon'), (3, '08', 'evening')) as i(n, practice, slot)
on conflict (id) do update set valid_from = excluded.valid_from, valid_to = null;
