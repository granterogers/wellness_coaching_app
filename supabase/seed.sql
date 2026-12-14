-- Seed data for local development and CI: fake people only (brief §18). Practices and six weeks of
-- history arrive with Phase 4. Sign in locally with any of these emails; codes land in Mailpit
-- (http://127.0.0.1:54324).
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data,
  raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change,
  email_change_token_new, email_change_token_current, reauthentication_token, phone_change, phone_change_token)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email, now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', '', '', '', ''
from (values
  ('11111111-1111-4111-8111-000000000001'::uuid, 'coach@example.test'),
  ('11111111-1111-4111-8111-000000000101'::uuid, 'ana.london@example.test'),
  ('11111111-1111-4111-8111-000000000102'::uuid, 'lucia.madrid@example.test'),
  ('11111111-1111-4111-8111-000000000103'::uuid, 'invited@example.test'),
  ('11111111-1111-4111-8111-000000000104'::uuid, 'priya.goa@example.test'),
  ('11111111-1111-4111-8111-000000000105'::uuid, 'nuno.mindelo@example.test')
) as people(id, email);

insert into auth.identities (id, user_id, provider, provider_id, identity_data, created_at, updated_at, last_sign_in_at)
select gen_random_uuid(), id, 'email', id::text, json_build_object('sub', id::text, 'email', email), now(), now(), null
from auth.users where email like '%@example.test';

insert into public.profiles (id, role, full_name, locale, timezone) values
  ('11111111-1111-4111-8111-000000000001', 'coach', 'Coach (seed)', 'en', 'Europe/London'),
  ('11111111-1111-4111-8111-000000000101', 'client', 'Ana Hughes', 'en', 'Europe/London'),
  ('11111111-1111-4111-8111-000000000102', 'client', 'Lucía Martín', 'es', 'Europe/Madrid'),
  ('11111111-1111-4111-8111-000000000103', 'client', 'Sam Invited', 'en', 'Europe/London'),
  ('11111111-1111-4111-8111-000000000104', 'client', 'Priya Naik', 'en', 'Asia/Kolkata'),
  ('11111111-1111-4111-8111-000000000105', 'client', 'Nuno Lopes', 'es', 'Atlantic/Cape_Verde');

insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on)
select '11111111-1111-4111-8111-000000000001', id,
       case when id = '11111111-1111-4111-8111-000000000103' then 'invited' else 'active' end,
       now() - interval '7 weeks',
       case when id = '11111111-1111-4111-8111-000000000103' then null else current_date - 42 end
from public.profiles where role = 'client';

insert into public.client_settings (client_id) select id from public.profiles where role = 'client';

insert into public.consents (user_id, kind, granted, policy_version)
select id, kind, true, '2026-12'
from public.profiles, unnest(array['health_data', 'voice_notes', 'reminders']) as kind
where role = 'client' and id <> '11111111-1111-4111-8111-000000000103';

insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, details, policy_version, created_at)
select id, id = '11111111-1111-4111-8111-000000000104', false, false,
       case when id = '11111111-1111-4111-8111-000000000104' then 'Old knee injury, fine for gentle work.' end, '2026-12',
       now() - interval '6 weeks'
from public.profiles where role = 'client' and id <> '11111111-1111-4111-8111-000000000103';

-- Priya updated her screening later (a second version), so the "Health info updated" roster flag
-- has something to show.
insert into public.screenings (client_id, based_on_id, has_injury, has_condition, is_pregnant, details, policy_version, created_at)
values ('11111111-1111-4111-8111-000000000104',
        (select max(id) from public.screenings where client_id = '11111111-1111-4111-8111-000000000104'), true, false, false,
        'Old knee injury, fine for gentle work. Tweaked it again running; no jumping for two weeks.',
        '2026-12', now() - interval '2 days');
