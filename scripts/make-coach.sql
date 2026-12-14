-- Make one existing Auth user the coach (brief §5). Run once per project in the Supabase SQL
-- editor, after creating the user in Authentication → Users. Change the email on the line marked
-- below. Then sign in and enrol TOTP: every coach view requires it.
do $$
declare
  coach_email constant text := 'coach@example.com'; -- ← your email
  uid uuid;
begin
  select id into uid from auth.users where email = lower(coach_email);
  if uid is null then
    raise exception 'No Auth user with email %: create it first in Authentication → Users', coach_email;
  end if;
  if exists (select 1 from public.profiles where id = uid and role = 'client') then
    raise exception '% is a client: use a separate email for the coach account', coach_email;
  end if;
  insert into public.profiles (id, role, full_name, locale, timezone)
  values (uid, 'coach', 'Grant Rogers', 'en', 'Europe/London')
  on conflict (id) do nothing;
  raise notice 'Coach set: %', uid;
end
$$;
