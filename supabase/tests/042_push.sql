-- Push subscriptions and the reminder log (brief §9): saved and forgotten only through the caller's
-- own RPCs, never read through the API, limited to the browsers' push services; one log row per
-- person, kind, day and session. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000042a1', 'a@push.example.test'),
  ('00000000-0000-4000-8000-0000000042a2', 'b@push.example.test'),
  ('00000000-0000-4000-8000-0000000042c0', 'c@push.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000042a1', 'client', 'A', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000042a2', 'client', 'B', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000042c0', 'coach', 'C', 'Europe/London');

-- Valid keys: 87 and 22 base64url characters.
create function pg_temp.key(n int, c text default 'A') returns text language sql as $$ select repeat(c, n) $$;
create function pg_temp.login(who uuid) returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
end $$;
-- Runs a statement as `who` (null: no user, as anon) and returns 'ok' or the error code.
create function pg_temp.try(stmt text, who uuid) returns text language plpgsql as $$
begin
  reset role;
  if who is null then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
  else
    perform pg_temp.login(who);
  end if;
  execute stmt;
  reset role;
  return 'ok';
exception when others then
  reset role;
  return sqlstate;
end $$;
create function pg_temp.save(endpoint text, ua text default 'Test') returns text language sql as $$
  select format('select public.save_push_subscription(%L, %L, %L, %L)', endpoint, pg_temp.key(87), pg_temp.key(22), ua)
$$;
create function pg_temp.owner(endpoint text) returns uuid language sql as $$
  select user_id from public.push_subscriptions where push_subscriptions.endpoint = owner.endpoint
$$;

-- The API roles reach neither table.
select ok(not exists (select 1 from unnest(array['anon', 'authenticated']) r(role),
                                    unnest(array['public.push_subscriptions', 'public.notification_log']) t(tab),
                                    unnest(array['select', 'insert', 'update', 'delete']) p(priv)
                       where has_table_privilege(r.role, t.tab, p.priv)),
  'anon and authenticated can''t read or write either table');
select ok((select relrowsecurity from pg_class where oid = 'public.push_subscriptions'::regclass)
          and (select relrowsecurity from pg_class where oid = 'public.notification_log'::regclass),
  'both tables have RLS on');
select ok(has_table_privilege('service_role', 'public.push_subscriptions', 'select')
          and has_table_privilege('service_role', 'public.push_subscriptions', 'delete')
          and not has_table_privilege('service_role', 'public.push_subscriptions', 'insert')
          and has_column_privilege('service_role', 'public.push_subscriptions', 'last_success_at', 'update')
          and not has_column_privilege('service_role', 'public.push_subscriptions', 'endpoint', 'update'),
  'server code reads subscriptions, notes a success and deletes gone ones; nothing else');
select ok(has_table_privilege('service_role', 'public.notification_log', 'insert')
          and not has_table_privilege('service_role', 'public.notification_log', 'update'),
  'server code writes the log and never rewrites it');
select ok(not has_function_privilege('anon', 'public.save_push_subscription(text, text, text, text)', 'execute')
          and not has_function_privilege('anon', 'public.forget_push_subscription(text)', 'execute'),
  'anon can call neither RPC');

-- Saving.
select is(pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/a1'), '00000000-0000-4000-8000-0000000042a1'),
  'ok', 'a client saves their browser');
select is(pg_temp.owner('https://fcm.googleapis.com/fcm/send/a1'), '00000000-0000-4000-8000-0000000042a1'::uuid, 'as theirs');
select is(pg_temp.try(format('select public.save_push_subscription(%L, %L, %L)', 'https://fcm.googleapis.com/fcm/send/a1',
                             pg_temp.key(87, 'B'), pg_temp.key(22, 'B')), '00000000-0000-4000-8000-0000000042a1'),
  'ok', 'saving it again (new keys) is fine');
select is((select row(count(*), min(p256dh) = pg_temp.key(87, 'B'))::text from public.push_subscriptions
            where endpoint = 'https://fcm.googleapis.com/fcm/send/a1'),
  '(1,t)', 'one row, with the new keys');
select is(pg_temp.try(pg_temp.save('https://web.push.apple.com/QWxs'), '00000000-0000-4000-8000-0000000042c0'),
  'ok', 'the coach saves theirs too (session reminders)');
select is(pg_temp.try(pg_temp.save('https://updates.push.services.mozilla.com/wpush/v2/x'), '00000000-0000-4000-8000-0000000042a2'),
  'ok', 'Firefox''s push service is accepted');
select is(pg_temp.try(pg_temp.save('https://wns2-par02p.notify.windows.com/w/?token=x'), '00000000-0000-4000-8000-0000000042a2'),
  'ok', 'and Windows''');

-- Another account on the same browser takes it over.
update public.push_subscriptions set last_success_at = now() - interval '1 day', created_at = now() - interval '5 days'
 where endpoint = 'https://fcm.googleapis.com/fcm/send/a1';
select is(pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/a1'), '00000000-0000-4000-8000-0000000042a2'),
  'ok', 'B signs in on A''s browser and turns reminders on');
select is((select row(user_id, last_success_at is null, created_at > now() - interval '1 minute')::text
             from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/a1'),
  '(00000000-0000-4000-8000-0000000042a2,t,t)', 'the browser is now B''s, starting afresh');

-- Refusals.
select is(pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/x'), null), '42501', 'anon is refused');
select is(pg_temp.try(pg_temp.save('http://fcm.googleapis.com/fcm/send/x'), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'plain http is refused');
select is(pg_temp.try(pg_temp.save('https://evil.example.test/fcm.googleapis.com/x'), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'an address that isn''t a browser push service is refused');
select is(pg_temp.try(pg_temp.save('https://fcm.googleapis.com.evil.example.test/x'), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'nor a look-alike host');
select is(pg_temp.try(pg_temp.save('https://127.0.0.1/x'), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'nor a local one');
select is(pg_temp.try(format('select public.save_push_subscription(%L, %L, %L)', 'https://fcm.googleapis.com/fcm/send/k',
                             'not a key', pg_temp.key(22)), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'a malformed public key is refused');
select is(pg_temp.try(format('select public.save_push_subscription(%L, %L, %L)', 'https://fcm.googleapis.com/fcm/send/k',
                             pg_temp.key(87), pg_temp.key(30)), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'a secret of the wrong length is refused');
select is(pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/ua', repeat('x', 900)), '00000000-0000-4000-8000-0000000042a1'),
  'ok', 'a long user agent is cut, not refused');
select is((select length(user_agent) from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/ua'),
  500, 'to 500 characters');

-- Ten devices at most: the oldest goes.
do $$ begin
  perform pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/many' || n), '00000000-0000-4000-8000-0000000042a1')
     from generate_series(1, 12) n;
end $$;
select is((select count(*) from public.push_subscriptions where user_id = '00000000-0000-4000-8000-0000000042a1'),
  10::bigint, 'A keeps ten devices');
select ok(not exists (select 1 from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/ua')
          and exists (select 1 from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/many12'),
  'the oldest went, the newest stayed');

-- Forgetting: only one's own.
do $d$ begin
  perform pg_temp.try($$ select public.forget_push_subscription('https://fcm.googleapis.com/fcm/send/a1') $$,
                      '00000000-0000-4000-8000-0000000042a1');
end $d$;
select is(pg_temp.owner('https://fcm.googleapis.com/fcm/send/a1'), '00000000-0000-4000-8000-0000000042a2'::uuid,
  'A can''t forget the browser that is now B''s');
do $d$ begin
  perform pg_temp.try($$ select public.forget_push_subscription('https://fcm.googleapis.com/fcm/send/a1') $$,
                      '00000000-0000-4000-8000-0000000042a2');
end $d$;
select is(pg_temp.owner('https://fcm.googleapis.com/fcm/send/a1'), null, 'B forgets it');

-- The log: once per person, kind, day and session.
insert into public.notification_log (user_id, kind, local_date) values ('00000000-0000-4000-8000-0000000042a1', 'daily', '2027-01-05');
select throws_ok($$ insert into public.notification_log (user_id, kind, local_date) values
  ('00000000-0000-4000-8000-0000000042a1', 'daily', '2027-01-05') $$, '23505', null,
  'a second daily reminder on the same day is refused (no session: nulls count as equal)');
insert into public.notification_log (user_id, kind, local_date, ref_id) values
  ('00000000-0000-4000-8000-0000000042a1', 'session_1h', '2027-01-05', '00000000-0000-4000-8000-0000000042e1'),
  ('00000000-0000-4000-8000-0000000042a1', 'session_1h', '2027-01-05', '00000000-0000-4000-8000-0000000042e2');
select is((select count(*) from public.notification_log where user_id = '00000000-0000-4000-8000-0000000042a1'),
  3::bigint, 'reminders for two sessions on one day are two rows');

-- Gone with the account.
delete from auth.users where id = '00000000-0000-4000-8000-0000000042a1';
select ok(not exists (select 1 from public.push_subscriptions where user_id = '00000000-0000-4000-8000-0000000042a1')
          and not exists (select 1 from public.notification_log where user_id = '00000000-0000-4000-8000-0000000042a1'),
  'a deleted account takes its devices and its log with it');

select * from finish();
rollback;
