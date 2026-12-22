-- Fixture for tests/retention_test.ts (applied as postgres after `supabase db reset`, before the
-- integration tests; CI does this in the integration step). Two people past retention, coached by a
-- fixture coach of their own so no seeded roster changes:
-- - R1 never signed in; their invite was withdrawn 13 months ago: due, no reminder needed. The test
--   gives them a voice-note file, and one run removes it and deletes the account.
-- - R2 signed in; their coaching ended 400 days ago: due, so the run emails the export reminder and
--   confirms it, and keeps the account for 30 days.
-- Every column Auth reads set as the seed does, so its admin API finds them.
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                        created_at, updated_at, last_sign_in_at, confirmation_token, recovery_token, email_change,
                        email_change_token_new, email_change_token_current, reauthentication_token, phone_change,
                        phone_change_token)
select '00000000-0000-0000-0000-000000000000', p.id, 'authenticated', 'authenticated', p.email, p.made,
       '{"provider":"email","providers":["email"]}', '{}', p.made, p.made, p.signed_in, '', '', '', '', '', '', '', ''
  from (values
    ('00000000-0000-4000-8000-000000009902'::uuid, 'retention-coach@example.test', now() - interval '3 years', null::timestamptz),
    ('00000000-0000-4000-8000-0000000099a1', 'retention-r1@example.test', now() - interval '14 months', null),
    ('00000000-0000-4000-8000-0000000099a2', 'retention-r2@example.test', now() - interval '3 years', now() - interval '2 years')
  ) as p (id, email, made, signed_in);
insert into public.profiles (id, role, full_name, created_at) values
  ('00000000-0000-4000-8000-000000009902', 'coach', 'Retention Fixture Coach', now() - interval '3 years');

insert into public.profiles (id, role, full_name, timezone, locale, created_at) values
  ('00000000-0000-4000-8000-0000000099a1', 'client', 'Rhea Fixture', 'Europe/London', 'en', now() - interval '14 months'),
  ('00000000-0000-4000-8000-0000000099a2', 'client', 'Ramón Fixture', 'Europe/Madrid', 'es', now() - interval '3 years');

insert into public.coach_clients (coach_id, client_id, status, invited_at) values
  ('00000000-0000-4000-8000-000000009902', '00000000-0000-4000-8000-0000000099a1', 'withdrawn', now() - interval '13 months');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on) values
  ('00000000-0000-4000-8000-000000009902', '00000000-0000-4000-8000-0000000099a2', 'ended', now() - interval '700 days',
   current_date - 680, current_date - 400);
