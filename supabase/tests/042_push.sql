-- Push subscriptions and the reminder log (brief §9): saved and forgotten only through the caller's
-- own RPCs, never read through the API, limited to the browsers' push services; one log row per
-- person, kind, day and session. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(51);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000042a1', 'a@push.example.test'),
  ('00000000-0000-4000-8000-0000000042a2', 'b@push.example.test'),
  ('00000000-0000-4000-8000-0000000042c0', 'c@push.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000042a1', 'client', 'A', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000042a2', 'client', 'B', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000042c0', 'coach', 'C', 'Europe/London');

-- Valid keys: 87 (starting B, a 65-byte point from 0x04) and 22 base64url characters.
create function pg_temp.key(n int, c text default 'A') returns text language sql as $$ select repeat(c, n) $$;
create function pg_temp.login(who uuid, aal text default 'aal1') returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated', 'aal', aal)::text, true);
  set local role authenticated;
end $$;
-- Runs a statement as `who` (null: no user, as anon) and returns 'ok' or the error code.
create function pg_temp.try(stmt text, who uuid, aal text default 'aal1') returns text language plpgsql as $$
begin
  reset role;
  if who is null then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
  else
    perform pg_temp.login(who, aal);
  end if;
  execute stmt;
  reset role;
  return 'ok';
exception when others then
  reset role;
  return sqlstate;
end $$;
-- The statement that saves `endpoint` with keys made of `k`.
create function pg_temp.save(endpoint text, k text default 'A') returns text language sql as $$
  select format('select public.save_push_subscription(%L, %L, %L)', endpoint, 'B' || pg_temp.key(86, k), pg_temp.key(22, k))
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
select ok(not has_function_privilege('anon', 'public.save_push_subscription(text, text, text)', 'execute')
          and not has_function_privilege('anon', 'public.forget_push_subscription(text)', 'execute'),
  'anon can call neither RPC');
select ok(not has_function_privilege('service_role', 'public.save_push_subscription(text, text, text)', 'execute')
          and not has_function_privilege('service_role', 'public.forget_push_subscription(text)', 'execute'),
  'nor the service role (they act for the signed-in caller only)');
select is((select array_agg(row(tablename, policyname, permissive, roles::text, cmd, qual, with_check)::text order by tablename)
             from pg_policies where schemaname = 'public' and tablename in ('push_subscriptions', 'notification_log')),
  array['(notification_log,notification_log_no_api,RESTRICTIVE,{authenticated},ALL,false,false)',
        '(push_subscriptions,push_subscriptions_no_api,RESTRICTIVE,{authenticated},ALL,false,false)'],
  'each table has exactly one policy, a restrictive deny-all');

-- Saving.
select is(pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/a1'), '00000000-0000-4000-8000-0000000042a1'),
  'ok', 'a client saves their browser');
select is(pg_temp.owner('https://fcm.googleapis.com/fcm/send/a1'), '00000000-0000-4000-8000-0000000042a1'::uuid, 'as theirs');
select is(pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/a1', 'B'), '00000000-0000-4000-8000-0000000042a1'),
  'ok', 'saving it again (new keys) is fine');
select is((select row(count(*), min(p256dh) = 'B' || pg_temp.key(86, 'B'))::text from public.push_subscriptions
            where endpoint = 'https://fcm.googleapis.com/fcm/send/a1'),
  '(1,t)', 'one row, with the new keys');
select is(pg_temp.try(pg_temp.save('https://web.push.apple.com/QWxs'), '00000000-0000-4000-8000-0000000042c0', 'aal2'),
  'ok', 'the coach saves theirs at AAL2 (session reminders)');
select is(pg_temp.try(pg_temp.save('https://web.push.apple.com/aal1'), '00000000-0000-4000-8000-0000000042c0', 'aal1'),
  '42501', 'but not at AAL1: their reminders name clients');
select is(pg_temp.try(pg_temp.save('https://web.push.apple.com/noaal'), '00000000-0000-4000-8000-0000000042c0', null),
  '42501', 'nor with no AAL in the token');
select is((select pg_temp.try(pg_temp.save('https://web.push.apple.com/QWxs'), '00000000-0000-4000-8000-0000000042c0', 'aal1')
                  || (select saved_at = (select saved_at from public.push_subscriptions where endpoint = 'https://web.push.apple.com/QWxs')
                        from public.push_subscriptions where endpoint = 'https://web.push.apple.com/QWxs')::text),
  '42501true', 'nor re-save at AAL1 a device saved at AAL2 (nothing changes)');
select is(pg_temp.try(pg_temp.save('https://updates.push.services.mozilla.com/wpush/v2/x'), '00000000-0000-4000-8000-0000000042a2'),
  'ok', 'Firefox''s push service is accepted');
select is(pg_temp.try(pg_temp.save('https://wns2-par02p.notify.windows.com/w/?token=x'), '00000000-0000-4000-8000-0000000042a2'),
  'ok', 'and Windows''');

-- Another account on the same browser takes it over; knowing the endpoint alone isn't enough.
update public.push_subscriptions set last_success_at = now() - interval '1 day', created_at = now() - interval '5 days'
 where endpoint = 'https://fcm.googleapis.com/fcm/send/a1';
select is(pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/a1', 'Z'), '00000000-0000-4000-8000-0000000042a2'),
  '42501', 'B can''t take A''s endpoint with other keys');
select is(pg_temp.owner('https://fcm.googleapis.com/fcm/send/a1'), '00000000-0000-4000-8000-0000000042a1'::uuid,
  'A still has it, keys untouched');
select is(pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/a1', 'B'), '00000000-0000-4000-8000-0000000042a2'),
  'ok', 'B signs in on A''s browser (the same subscription, same keys) and turns reminders on');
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
select is(pg_temp.try(pg_temp.save('https://fcm.googleapis.com@evil.example.test/x'), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'nor a push host as userinfo');
select is(pg_temp.try(pg_temp.save('https://fcm.googleapis.com:8443/x'), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'nor a port');
select is(pg_temp.try(pg_temp.save('https://x.notify.windows.com.evil.example.test/x'), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'nor a look-alike Windows host');
select is(pg_temp.try(pg_temp.save(e'https://fcm.googleapis.com/fcm/send/x\nHost: evil'), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'nor a line break or space in the path');
select is(pg_temp.try(pg_temp.save('https://android.googleapis.com/gcm/send/x'), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'nor a host send-reminders wouldn''t post to (the same list as isKnownPushService)');
select is(pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/gone'), '00000000-0000-4000-8000-0000000042ff'),
  '23503', 'a token whose account is gone saves nothing');
select is(pg_temp.try(format('select public.save_push_subscription(%L, %L, %L)', 'https://fcm.googleapis.com/fcm/send/k',
                             'not a key', pg_temp.key(22)), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'a malformed public key is refused');
select is(pg_temp.try(format('select public.save_push_subscription(%L, %L, %L)', 'https://fcm.googleapis.com/fcm/send/k',
                             'B' || pg_temp.key(86), pg_temp.key(30)), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'a secret of the wrong length is refused');
select is(pg_temp.try(format('select public.save_push_subscription(%L, %L, %L)', 'https://fcm.googleapis.com/fcm/send/k86',
                             'B' || pg_temp.key(85), pg_temp.key(22)), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'an 86-character public key (64.5 bytes) is refused');
select is(pg_temp.try(format('select public.save_push_subscription(%L, %L, %L)', 'https://fcm.googleapis.com/fcm/send/kA',
                             pg_temp.key(87), pg_temp.key(22)), '00000000-0000-4000-8000-0000000042a1'),
  '23514', 'and one that isn''t an uncompressed point (no leading B)');
select ok(not exists (select 1 from information_schema.columns
                       where table_schema = 'public' and table_name = 'push_subscriptions' and column_name = 'user_agent'),
  'no user agent is kept');

-- Ten devices at most: the one saved least recently goes, and saving again counts as recent.
select is(pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/old'), '00000000-0000-4000-8000-0000000042a1'),
  'ok', 'A saves a device');
do $$ begin
  perform pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/many' || n), '00000000-0000-4000-8000-0000000042a1')
     from generate_series(1, 9) n;
  -- The first of them is opened again (re-saved), then two more come.
  perform pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/many1'), '00000000-0000-4000-8000-0000000042a1');
  perform pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/many' || n), '00000000-0000-4000-8000-0000000042a1')
     from generate_series(10, 11) n;
end $$;
select is((select count(*) from public.push_subscriptions where user_id = '00000000-0000-4000-8000-0000000042a1'),
  10::bigint, 'A keeps ten devices');
select ok(not exists (select 1 from public.push_subscriptions where endpoint in ('https://fcm.googleapis.com/fcm/send/old',
                                                                                 'https://fcm.googleapis.com/fcm/send/many2'))
          and exists (select 1 from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/many1')
          and exists (select 1 from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/many11'),
  'the two saved least recently went; the one opened again and the newest stayed');
-- Taking over a browser counts against the new owner's ten too (B has three, then seven more; the
-- takeover then pushes out B's oldest, Firefox, and keeps A's old browser B took earlier).
do $$ begin
  perform pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/b' || n), '00000000-0000-4000-8000-0000000042a2')
     from generate_series(1, 7) n;
  perform pg_temp.try(pg_temp.save('https://fcm.googleapis.com/fcm/send/many11'), '00000000-0000-4000-8000-0000000042a2');
end $$;
select is((select array_agg(n order by u)::text from (select user_id u, count(*) n from public.push_subscriptions
            where user_id in ('00000000-0000-4000-8000-0000000042a1', '00000000-0000-4000-8000-0000000042a2') group by user_id) c),
  '{9,10}', 'B takes over one of A''s browsers with ten already: B keeps ten, A has nine');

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
select is(pg_temp.try($$ select public.forget_push_subscription('https://fcm.googleapis.com/fcm/send/nothing') $$,
                      '00000000-0000-4000-8000-0000000042a2'), 'ok', 'forgetting what isn''t there is quiet');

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
select throws_ok($$ insert into public.notification_log (user_id, kind, local_date, ref_id) values
  ('00000000-0000-4000-8000-0000000042a1', 'session_1h', '2027-01-06', '00000000-0000-4000-8000-0000000042e1') $$,
  '23505', null, 'a session''s reminder once, even if a run computes another local date (midnight, a zone change)');
select throws_ok($$ insert into public.notification_log (user_id, kind, local_date, ref_id) values
  ('00000000-0000-4000-8000-0000000042a1', 'daily', '2027-01-07', '00000000-0000-4000-8000-0000000042e3') $$,
  '23514', null, 'a daily reminder names no session');
select throws_ok($$ insert into public.notification_log (user_id, kind, local_date) values
  ('00000000-0000-4000-8000-0000000042a1', 'session_24h', '2027-01-07') $$,
  '23514', null, 'a session reminder names its session');
insert into public.notification_log (user_id, kind, local_date) values ('00000000-0000-4000-8000-0000000042a1', 'reflection', '2027-01-05');
select is((select count(*) from public.notification_log where user_id = '00000000-0000-4000-8000-0000000042a1' and local_date = '2027-01-05'),
  4::bigint, 'the weekly reflection reminder is its own kind on the same day');

-- Gone with the account.
delete from auth.users where id = '00000000-0000-4000-8000-0000000042a1';
select ok(not exists (select 1 from public.push_subscriptions where user_id = '00000000-0000-4000-8000-0000000042a1')
          and not exists (select 1 from public.notification_log where user_id = '00000000-0000-4000-8000-0000000042a1'),
  'a deleted account takes its devices and its log with it');

select * from finish();
rollback;
