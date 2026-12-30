-- Messages (20270129100000_messages.sql, DECISIONS 2026-12-30): one thread per coaching link; the
-- client and their coach (AAL2) write while the link is open, as themselves, plain text up to 2,000
-- characters, stamped now; nobody edits or deletes one; the ended link's thread is read-only (the
-- client reads all of it, the coach what was written before the end); a withdrawn invite's is
-- nobody's; health-data consent doesn't hide it. Read state only through mark_messages_read. A
-- coach's reply names a voice note or reflection of that client they can read. The roster counts the
-- client's unread ones and hears of each; export and deletion; the push claim; the coach's email
-- alert, its switch, caps and folding. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(127);

-- Coach Cora: Ana (active, consent, a voice note and a reflection), Pip (paused), Ivo (invited), Eli
-- (ended ten days ago), Wes (withdrawn invite), Hal (active, health-data consent withdrawn). Coach Dan:
-- Xan (active, a voice note), a link with Ana that ended 400 days ago, and Wil (withdrawn invite).
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000065' || x)::uuid, x || '@messages.example.test'
  from unnest(array['c0', 'd0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8']) x;
insert into public.profiles (id, role, full_name, timezone, locale)
select ('00000000-0000-4000-8000-0000000065' || x)::uuid, r, n, 'Europe/London', loc
  from (values ('c0', 'coach', 'Cora Coach', 'en'), ('d0', 'coach', 'Dan Coach', 'es'),
               ('a1', 'client', 'Ana Mesa', 'en'), ('a2', 'client', 'Pip Paused', 'en'),
               ('a3', 'client', 'Ivo Invited', 'es'), ('a4', 'client', 'Eli Ended', 'en'),
               ('a5', 'client', 'Wes Withdrawn', 'en'), ('a6', 'client', 'Xan Other', 'en'),
               ('a7', 'client', 'Hal Withdrew', 'en'), ('a8', 'client', 'Wil Withdrawn', 'en')) v(x, r, n, loc);
-- Ids by first name, from a table every role may read (a coach can't read a stranger's profile).
create temp table ids on commit drop as
  select split_part(full_name, ' ', 1) as name, id from public.profiles where id::text like '00000000-0000-4000-8000-0000000065%';
grant select on ids to public;
create function pg_temp.id(name text) returns uuid language sql as $$
  select i.id from ids i where i.name = id.name
$$;
grant execute on function pg_temp.id(text) to public;
create function pg_temp.as_(name text, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(name), 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(text, text) to public;
create function pg_temp.affected(stmt text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function pg_temp.affected(text) to public;
-- Inserts a message as the current user; the statement's text, so throws_ok can name the error.
create function pg_temp.say(coach text, client text, sender text, body text, extra text default '') returns text
language sql as $$
  select format('insert into public.messages (coach_id, client_id, sender, client_generated_id, body%s) values (%L, %L, %L, %L, %L%s)',
                case when extra = '' then '' else ', ' || split_part(extra, '=', 1) end,
                pg_temp.id(coach), pg_temp.id(client), sender, gen_random_uuid(), body,
                case when extra = '' then '' else ', ' || split_part(extra, '=', 2) end)
$$;
grant execute on function pg_temp.say(text, text, text, text, text) to public;

insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on, ended_at)
select pg_temp.id(c), pg_temp.id(n), s, now() - interval '600 days',
       case when s in ('invited', 'withdrawn') then null when c = 'Dan' and n = 'Ana' then current_date - 500 else current_date - 30 end,
       case when s = 'ended' and n = 'Ana' then current_date - 400 when s = 'ended' then current_date - 10 end,
       case when s = 'ended' and n = 'Ana' then now() - interval '400 days' when s = 'ended' then now() - interval '10 days' end
  from (values ('Cora', 'Ana', 'active'), ('Cora', 'Pip', 'paused'), ('Cora', 'Ivo', 'invited'),
               ('Cora', 'Eli', 'ended'), ('Cora', 'Wes', 'withdrawn'), ('Cora', 'Hal', 'active'),
               ('Dan', 'Xan', 'active'), ('Dan', 'Ana', 'ended'), ('Dan', 'Wil', 'withdrawn')) v(c, n, s);
insert into public.client_settings (client_id)
select pg_temp.id(n) from unnest(array['Ana', 'Pip', 'Ivo', 'Eli', 'Wes', 'Xan', 'Hal', 'Wil']) n;
insert into public.consents (user_id, kind, granted, policy_version)
select pg_temp.id(n), 'health_data', g, '2026-12'
  from (values ('Ana', true), ('Xan', true), ('Hal', true), ('Hal', false)) v(n, g);
insert into public.consents (user_id, kind, granted, policy_version)
select pg_temp.id(n), 'voice_notes', true, '2026-12' from unnest(array['Ana', 'Xan']) n;
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('Ana'), 'video_notes', true, '2026-12');
insert into public.voice_notes (id, client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at)
overriding system value values
  (6501, pg_temp.id('Ana'), pg_temp.id('Ana') || '/' || gen_random_uuid() || '.m4a', 8, 'audio/mp4', gen_random_uuid(), now() - interval '1 day'),
  (6502, pg_temp.id('Xan'), pg_temp.id('Xan') || '/' || gen_random_uuid() || '.m4a', 8, 'audio/mp4', gen_random_uuid(), now() - interval '1 day'),
  (6503, pg_temp.id('Pip'), pg_temp.id('Pip') || '/' || gen_random_uuid() || '.m4a', 8, 'audio/mp4', gen_random_uuid(), now() - interval '1 day'),
  -- A video note of Ana's from 31 days ago: past its 30 days, the coach no longer sees it.
  (6505, pg_temp.id('Ana'), pg_temp.id('Ana') || '/' || gen_random_uuid() || '.mp4', 8, 'video/mp4', gen_random_uuid(), now() - interval '31 days');
insert into public.reflections (id, client_id, week_start, mood, text) overriding system value values
  (6511, pg_temp.id('Ana'), date_trunc('week', current_date - 7)::date, 4, 'A calmer week.');

-- Earlier threads, kept as written (the owner sets any state the constraints allow): Eli's from before
-- the end and one dated after it (none could be written then; a coach still never reads one), Wes's
-- from before the withdrawal (his own too), Dan and Ana's from their time. All read but one of Eli's,
-- left unread when coaching ended.
insert into public.messages (coach_id, client_id, sender, client_generated_id, body, created_at, read_at)
select pg_temp.id(c), pg_temp.id(n), s, gen_random_uuid(), b, now() - w::interval, now() - w::interval
  from (values ('Cora', 'Eli', 'client', 'Thank you for everything.', '20 days'),
               ('Cora', 'Eli', 'coach', 'Keep going gently.', '19 days'),
               ('Cora', 'Eli', 'coach', 'Dated after the end.', '5 days'),
               ('Cora', 'Wes', 'coach', 'Before you withdrew.', '6 days'),
               ('Cora', 'Wes', 'client', 'Mine, before I withdrew.', '7 days'),
               ('Dan', 'Ana', 'coach', 'From our time.', '450 days')) v(c, n, s, b, w);
insert into public.messages (coach_id, client_id, sender, client_generated_id, body, created_at)
values (pg_temp.id('Cora'), pg_temp.id('Eli'), 'client', gen_random_uuid(), 'Unread at the end.', now() - interval '12 days');

-- ---------------------------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------------------------
select ok((select relrowsecurity from pg_class where oid = 'public.messages'::regclass), 'messages has RLS on');
select ok(has_table_privilege('authenticated', 'public.messages', 'select')
          and not has_table_privilege('authenticated', 'public.messages', 'update')
          and not has_table_privilege('authenticated', 'public.messages', 'delete'),
  'signed-in people read and add messages, never change or remove one');
select is((select array_agg(a.attname::text order by a.attname) from pg_attribute a
            where a.attrelid = 'public.messages'::regclass and a.attnum > 0 and not a.attisdropped
              and has_column_privilege('authenticated', a.attrelid, a.attnum, 'insert')),
  '{body,client_generated_id,client_id,coach_id,reply_to_reflection,reply_to_voice_note,sender}'::text[],
  'the columns a writer gives (never the time or the read state)');
select ok(not exists (select 1 from unnest(array['anon', 'service_role']) r, unnest(array['select', 'insert', 'update', 'delete']) p
                       where has_table_privilege(r, 'public.messages', p)),
  'anon and the service role hold nothing on it');
select ok(has_function_privilege('authenticated', 'public.mark_messages_read(uuid,timestamptz)', 'execute')
          and not has_function_privilege('anon', 'public.mark_messages_read(uuid,timestamptz)', 'execute'),
  'mark_messages_read is for signed-in people');
select ok(has_function_privilege('service_role', 'public.claim_message_pushes(integer)', 'execute')
          and not has_function_privilege('authenticated', 'public.claim_message_pushes(integer)', 'execute')
          and not has_function_privilege('anon', 'public.claim_message_pushes(integer)', 'execute'),
  'claim_message_pushes is the service role''s only');
select ok(not exists (select 1 from unnest(array['app.lock_thread(uuid,uuid,text)', 'app.coach_reads_thread(uuid,timestamptz)']) f
                       where has_function_privilege('anon', f, 'execute')),
  'the policy and lock helpers aren''t anon''s');
select ok(not exists (select 1 from unnest(array['app.messages_pulse()', 'app.coach_events_message()', 'app.unread_from(uuid,uuid)']) f,
                                    unnest(array['anon', 'authenticated', 'service_role']) r
                       where has_function_privilege(r, f, 'execute')),
  'the triggers and the unread count are nobody''s to call');
select is((select prosecdef from pg_proc where oid = 'app.messages_guard'::regproc), false,
  'the guard runs as the writer (not SECURITY DEFINER), so what a reply names is read through their own RLS');
select ok(not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r
                       where has_function_privilege(r, 'app.coach_clients_ended_messages()', 'execute')),
  'the ending''s trigger is nobody''s to call');

-- ---------------------------------------------------------------------------------------------
-- The coach writes
-- ---------------------------------------------------------------------------------------------
select pg_temp.as_('Cora', 'aal2');
select lives_ok(pg_temp.say('Cora', 'Ana', 'coach', 'How did the evening practice feel?'), 'the coach writes to an active client');
select lives_ok(pg_temp.say('Cora', 'Pip', 'coach', 'Here when you''re ready.'), 'and to a paused one');
select lives_ok(pg_temp.say('Cora', 'Ivo', 'coach', 'Welcome!'), 'and to someone invited');
select lives_ok(pg_temp.say('Cora', 'Hal', 'coach', 'No need to log anything.'), 'and to a client who withdrew health-data consent');
select throws_ok(pg_temp.say('Cora', 'Eli', 'coach', 'Later.'), '42501', null, 'not once coaching has ended (read-only)');
select throws_ok(pg_temp.say('Cora', 'Wes', 'coach', 'After.'), '42501', null, 'nor to a withdrawn invite');
select throws_ok(pg_temp.say('Cora', 'Xan', 'coach', 'Not mine.'), '42501', null, 'nor to another coach''s client');
select throws_ok(pg_temp.say('Dan', 'Xan', 'coach', 'As Dan.'), '42501', null, 'nor in another coach''s name');
select throws_ok(pg_temp.say('Cora', 'Ana', 'client', 'As Ana.'), '42501', null, 'nor as the client');
select throws_ok(pg_temp.say('Cora', 'Ana', 'coach', '   '), '23514', null, 'not an empty message');
select throws_ok(pg_temp.say('Cora', 'Ana', 'coach', E'\n\t\n'), '23514', null, 'nor one of only line breaks and tabs');
select throws_ok(pg_temp.say('Cora', 'Ana', 'coach', repeat('a', 2001)), '23514', null, 'nor one over 2,000 characters');
select lives_ok(pg_temp.say('Cora', 'Ana', 'coach', repeat('é', 2000)), '2,000 characters is fine (characters, not bytes)');
select throws_ok(format('insert into public.messages (coach_id, client_id, sender, client_generated_id, body, created_at) values (%L, %L, ''coach'', %L, ''Backdated'', ''2020-01-01'')',
                        pg_temp.id('Cora'), pg_temp.id('Ana'), gen_random_uuid()),
  '42501', null, 'nor with a time of their choosing');
select throws_ok(format('insert into public.messages (coach_id, client_id, sender, client_generated_id, body, read_at) values (%L, %L, ''coach'', %L, ''Read'', now())',
                        pg_temp.id('Cora'), pg_temp.id('Ana'), gen_random_uuid()),
  '42501', null, 'nor already read');
select lives_ok(format('insert into public.messages (coach_id, client_id, sender, client_generated_id, body) values (%L, %L, ''coach'', ''00000000-0000-4000-8000-00000000650f'', ''Once'')',
                       pg_temp.id('Cora'), pg_temp.id('Ana')), 'a message with its write id');
select throws_ok(format('insert into public.messages (coach_id, client_id, sender, client_generated_id, body) values (%L, %L, ''coach'', ''00000000-0000-4000-8000-00000000650f'', ''Once'')',
                        pg_temp.id('Cora'), pg_temp.id('Ana')),
  '23505', null, 'sent again (a replay) is a duplicate, not a second message');

-- Replies
select lives_ok(pg_temp.say('Cora', 'Ana', 'coach', 'Lovely to hear your voice.', 'reply_to_voice_note=6501'),
  'a reply to the client''s voice note');
select lives_ok(pg_temp.say('Cora', 'Ana', 'coach', 'A calmer week: yes.', 'reply_to_reflection=6511'),
  'a reply to their reflection');
select throws_ok(pg_temp.say('Cora', 'Ana', 'coach', 'Not theirs.', 'reply_to_voice_note=6502'),
  '23514', null, 'not naming another coach''s client''s voice note');
select throws_ok(pg_temp.say('Cora', 'Ana', 'coach', 'Pip''s.', 'reply_to_voice_note=6503'),
  '23514', null, 'nor another of their own clients'' (a reply stays in its thread)');
select throws_ok(pg_temp.say('Cora', 'Ana', 'coach', 'Missing.', 'reply_to_voice_note=6599'),
  '23514', null, 'nor one that doesn''t exist');
select throws_ok(pg_temp.say('Cora', 'Pip', 'coach', 'About your note.', 'reply_to_voice_note=6503'),
  '23514', null, 'nor a note consent hides from the coach (Pip agreed to neither health data nor voice notes)');
select throws_ok(pg_temp.say('Cora', 'Ana', 'coach', 'About your video.', 'reply_to_voice_note=6505'),
  '23514', null, 'nor a video note past its 30 days');
select pg_temp.as_('Dan', 'aal2');
select throws_ok(pg_temp.say('Dan', 'Ana', 'coach', 'About your note.', 'reply_to_voice_note=6501'),
  '42501', null, 'a note dated after the coach''s link ended: refused, the thread being read-only (an ended link never reopens)');
select pg_temp.as_('Cora', 'aal2');
select throws_ok(format('insert into public.messages (coach_id, client_id, sender, client_generated_id, body, reply_to_voice_note, reply_to_reflection) values (%L, %L, ''coach'', %L, ''Both'', 6501, 6511)',
                        pg_temp.id('Cora'), pg_temp.id('Ana'), gen_random_uuid()),
  '23514', null, 'nor two things at once');
select ok((select bool_and(created_at > now() and created_at <= clock_timestamp() and read_at is null) from public.messages
            where coach_id = pg_temp.id('Cora') and client_id = pg_temp.id('Ana')),
  'each is stamped as it lands (the clock, once the link is held) and unread');
select throws_ok($$ update public.messages set body = 'Edited' $$, '42501', null, 'the coach can''t edit a message');
select throws_ok($$ delete from public.messages $$, '42501', null, 'nor delete one');

-- What the coach reads
select is((select count(*)::int from public.messages where client_id = pg_temp.id('Ana')), 5,
  'Ana''s thread: what the coach wrote (not Dan''s from before)');
select is((select array_agg(body order by created_at) from public.messages where client_id = pg_temp.id('Eli')),
  array['Thank you for everything.', 'Keep going gently.', 'Unread at the end.'], 'an ended thread: only what was written before the end');
select is((select count(*)::int from public.messages where client_id = pg_temp.id('Wes')), 0, 'a withdrawn invite''s: nothing');
select is((select count(*)::int from public.messages where client_id = pg_temp.id('Xan')), 0, 'another coach''s client''s: nothing');
select is((select count(*)::int from public.messages where client_id = pg_temp.id('Hal')), 1,
  'consent withdrawn hides no message (correspondence, not health data)');

-- The coach at AAL1
select pg_temp.as_('Cora', 'aal1');
select is((select count(*)::int from public.messages), 0, 'at AAL1 the coach reads nothing');
select throws_ok(pg_temp.say('Cora', 'Ana', 'coach', 'No authenticator.'), '42501', null, 'and writes nothing');
select throws_ok(format('select public.mark_messages_read(%L)', pg_temp.id('Ana')), '42501', null, 'nor marks anything read');

-- ---------------------------------------------------------------------------------------------
-- The client writes
-- ---------------------------------------------------------------------------------------------
select pg_temp.as_('Ana');
select lives_ok(pg_temp.say('Cora', 'Ana', 'client', 'It felt good, thank you.'), 'the client writes to their coach');
select lives_ok(pg_temp.say('Cora', 'Ana', 'client', 'A question about tomorrow.'), 'and again');
select throws_ok(pg_temp.say('Cora', 'Ana', 'coach', 'As Cora.'), '42501', null, 'not as the coach');
select throws_ok(pg_temp.say('Dan', 'Ana', 'client', 'To Dan.'), '42501', null, 'nor to a coach whose coaching ended');
select throws_ok(pg_temp.say('Dan', 'Xan', 'client', 'As Xan.'), '42501', null, 'nor in another client''s name');
select throws_ok(pg_temp.say('Cora', 'Ana', 'client', 'Mine.', 'reply_to_voice_note=6501'),
  '23514', null, 'a reply link is the coach''s only');
select throws_ok($$ update public.messages set read_at = now() $$, '42501', null, 'the client can''t mark read by hand');
select throws_ok($$ delete from public.messages $$, '42501', null, 'nor delete a message');
select is((select count(*)::int from public.messages), 8,
  'the client reads both their threads (Cora''s, and Dan''s from before)');
select ok((select bool_and(client_id = pg_temp.id('Ana')) from public.messages), 'nobody else''s');

select pg_temp.as_('Ivo');
select lives_ok(pg_temp.say('Cora', 'Ivo', 'client', 'Hello!'), 'someone invited writes too');
select pg_temp.as_('Pip');
select lives_ok(pg_temp.say('Cora', 'Pip', 'client', 'Back soon.'), 'and a paused client');
select pg_temp.as_('Eli');
select is((select count(*)::int from public.messages), 4, 'an ended client reads all of their thread');
select throws_ok(pg_temp.say('Cora', 'Eli', 'client', 'One more.'), '42501', null, 'but writes nothing');
select pg_temp.as_('Wes');
select is((select count(*)::int from public.messages), 0, 'a withdrawn invite reads nothing');
select throws_ok(pg_temp.say('Cora', 'Wes', 'client', 'Hi?'), '42501', null, 'and writes nothing');
select pg_temp.as_('Xan');
select is((select count(*)::int from public.messages), 0, 'another coach''s client reads nothing here');
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;
select throws_ok($$ select count(*) from public.messages $$, '42501', null, 'anon reads nothing');
reset role;

-- ---------------------------------------------------------------------------------------------
-- The roster
-- ---------------------------------------------------------------------------------------------
select pg_temp.as_('Cora', 'aal2');
select is((select unread_messages from public.coach_client_summary where client_id = pg_temp.id('Ana')), 2,
  'the roster counts the client''s unread messages');
select is((select array_agg(unread_messages order by full_name) from public.coach_client_summary where coach_id = pg_temp.id('Cora')),
  array[2, 0, 0, 1, 1, 0], 'one figure per client, Ivo''s and Pip''s included (Wes''s none)');
select is((select unread_messages from public.coach_client_summary where client_id = pg_temp.id('Eli')), 0,
  'an ended thread counts none: read-only, its unread message could never be read');
select is((select count(*)::int from public.messages where client_id = pg_temp.id('Eli') and read_at is null), 1,
  'though it is still unread');

-- ---------------------------------------------------------------------------------------------
-- Read
-- ---------------------------------------------------------------------------------------------
select is(public.mark_messages_read(pg_temp.id('Ana'), now() - interval '1 second'), 0, 'nothing written by then: none marked');
select is(public.mark_messages_read(pg_temp.id('Ana')), 2, 'the coach marks the client''s two read');
select is(public.mark_messages_read(pg_temp.id('Ana')), 0, 'again: nothing left');
select is((select count(*)::int from public.messages where client_id = pg_temp.id('Ana') and coach_id = pg_temp.id('Cora')
             and sender = 'coach' and read_at is not null), 0, 'their own stay as they were');
select is((select unread_messages from public.coach_client_summary where client_id = pg_temp.id('Ana')), 0, 'the roster''s figure follows');
select throws_ok(format('select public.mark_messages_read(%L)', pg_temp.id('Xan')), '42501', null, 'not another coach''s client''s');
select throws_ok(format('select public.mark_messages_read(%L)', pg_temp.id('Eli')), '42501', null, 'nor an ended thread');
select throws_ok(format('select public.mark_messages_read(%L)', pg_temp.id('Wes')), '42501', null, 'nor a withdrawn invite''s');
select pg_temp.as_('Ana');
select is(public.mark_messages_read(pg_temp.id('Cora')), 5, 'the client marks their coach''s five read');
select ok((select bool_and(read_at >= created_at and read_at <= clock_timestamp()) from public.messages
            where coach_id = pg_temp.id('Cora') and client_id = pg_temp.id('Ana')),
  'every message in the thread is read now, never before it was written');
select throws_ok(format('select public.mark_messages_read(%L)', pg_temp.id('Dan')), '42501', null, 'not in an ended thread');
select throws_ok(format('select public.mark_messages_read(%L)', pg_temp.id('Xan')), '42501', null, 'nor naming a client');
select pg_temp.as_('Xan');
select throws_ok(format('select public.mark_messages_read(%L)', pg_temp.id('Cora')), '42501', null, 'nor a coach who isn''t theirs');
reset role;

-- ---------------------------------------------------------------------------------------------
-- The pulse
-- ---------------------------------------------------------------------------------------------
create function pg_temp.sent(topic text) returns bigint language sql as $$
  select count(*) from realtime.messages m where m.topic = sent.topic
$$;
create temp table pulse_before on commit drop as
  select pg_temp.sent('roster:' || pg_temp.id('Cora')) as cora, pg_temp.sent('roster:' || pg_temp.id('Dan')) as dan;
grant select on pulse_before to public;
select pg_temp.as_('Hal');
select lives_ok(pg_temp.say('Cora', 'Hal', 'client', 'Thanks.'), 'Hal writes');
reset role;
select is(pg_temp.sent('roster:' || pg_temp.id('Cora')) - (select cora from pulse_before), 1::bigint, 'one pulse on the coach''s topic');
select is(pg_temp.sent('roster:' || pg_temp.id('Dan')) - (select dan from pulse_before), 0::bigint, 'none on another coach''s');
select is((select payload - 'id' from realtime.messages where topic = 'roster:' || pg_temp.id('Cora') order by inserted_at desc, id limit 1),
  '{}'::jsonb, 'carrying nothing');
select pg_temp.as_('Cora', 'aal2');
select public.mark_messages_read(pg_temp.id('Hal'));
reset role;
select is(pg_temp.sent('roster:' || pg_temp.id('Cora')) - (select cora from pulse_before), 2::bigint, 'reading pulses too');

-- ---------------------------------------------------------------------------------------------
-- Export
-- ---------------------------------------------------------------------------------------------
select pg_temp.as_('Ana');
select is((select jsonb_array_length(public.export_my_data() -> 'messages')), 8, 'the export has both of the client''s threads');
select is((select count(*)::int from jsonb_array_elements(public.export_my_data() -> 'messages') m where m ? 'client_generated_id'), 0,
  'without the write ids');
select pg_temp.as_('Wes');
select is((select array_agg(m ->> 'body') from jsonb_array_elements(public.export_my_data() -> 'messages') m),
  array['Mine, before I withdrew.'],
  'a withdrawn invite''s thread: the client''s own messages are in their export (right of access), not the coach''s');
select is((select count(*)::int from jsonb_array_elements(public.export_my_data() -> 'messages') m where m ? 'client_generated_id'), 0,
  'those without the write ids too');
select is((select count(*)::int from public.messages), 0, 'though the thread itself stays unread to them');
select pg_temp.as_('Eli');
select is((select count(*)::int from jsonb_array_elements(public.export_my_data() -> 'messages')), 4,
  'an ended client''s export has all of their thread');
reset role;

-- ---------------------------------------------------------------------------------------------
-- What goes, and what stays
-- ---------------------------------------------------------------------------------------------
delete from public.voice_notes where id = 6501;
select is((select count(*)::int from public.messages where body = 'Lovely to hear your voice.' and reply_to_voice_note is null), 1,
  'a removed voice note leaves the reply, without its link');
delete from public.coach_clients where coach_id = pg_temp.id('Cora') and client_id = pg_temp.id('Wes');
select is((select count(*)::int from public.messages where client_id = pg_temp.id('Wes')), 0, 'a deleted invite takes its thread');
delete from auth.users where id = pg_temp.id('Eli');
select is((select count(*)::int from public.messages where body like 'Thank you for everything%'), 0,
  'a deleted account takes its threads');

-- ---------------------------------------------------------------------------------------------
-- Pushes
-- ---------------------------------------------------------------------------------------------
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
select pg_temp.id(n), 'https://fcm.googleapis.com/fcm/send/message-' || n, 'B' || repeat('A', 86), repeat('A', 22)
  from unnest(array['Cora', 'Ana', 'Pip', 'Ivo', 'Dan', 'Wil']) n;
update public.client_settings set reminders_enabled = false where client_id = pg_temp.id('Pip');
-- Fresh unread messages: Cora to Ana (two), Cora to Pip, Ivo to Cora, Xan to Dan (no device for Xan
-- matters not: Dan has one), one of Ana's from two days ago; and, never pushed, Dan to Ana (their
-- link ended) and Dan and Wil both ways (a withdrawn invite).
insert into public.messages (coach_id, client_id, sender, client_generated_id, body, created_at)
select pg_temp.id(c), pg_temp.id(n), s, gen_random_uuid(), 'New', now() - w::interval
  from (values ('Cora', 'Ana', 'coach', '1 minute'), ('Cora', 'Ana', 'coach', '2 minutes'), ('Cora', 'Pip', 'coach', '1 minute'),
               ('Cora', 'Ivo', 'client', '1 minute'), ('Dan', 'Xan', 'client', '1 minute'),
               ('Cora', 'Ana', 'client', '2 days'), ('Dan', 'Ana', 'coach', '1 minute'),
               ('Dan', 'Wil', 'coach', '1 minute'), ('Dan', 'Wil', 'client', '1 minute')) v(c, n, s, w);
-- Ivo's own earlier message, and the ones above already read, stay out: only these are unread.
update public.messages set read_at = clock_timestamp() where body <> 'New';
set local role service_role;
create temp table pushes on commit drop as select * from public.claim_message_pushes();
reset role;
select is((select array_agg(format('%s:%s:%s:%s', role, (select full_name from public.profiles where id = user_id), from_name, messages)
                            order by role, user_id) from pushes),
  array['client:Ana Mesa:Cora Coach:2', 'coach:Cora Coach:Ivo Invited:1', 'coach:Dan Coach:Xan Other:1'],
  'one push per person and thread: the client hears of the coach''s, the coach of the client''s');
select is((select jsonb_array_length(devices) from pushes where role = 'client'), 1, 'with their devices');
select is((select count(*)::int from public.notification_log where kind = 'message'), 4, 'each message logged once, before sending');
select is((select count(*)::int from public.notification_log l join public.messages m on m.id = l.ref_id
            where l.kind = 'message' and m.coach_id = pg_temp.id('Dan') and m.client_id in (pg_temp.id('Ana'), pg_temp.id('Wil'))), 0,
  'a fresh unread message in an ended thread, or in a withdrawn invite''s, is never pushed');
set local role service_role;
create temp table pushes_again on commit drop as select * from public.claim_message_pushes();
reset role;
select is((select count(*)::int from pushes_again), 0, 'claimed again: nothing (never twice)');
update public.client_settings set reminders_enabled = true where client_id = pg_temp.id('Pip');
-- A message stamped after the ending's transaction began (it held the open link while the ending
-- waited for it): the end moves past it, so the coach still reads it.
insert into public.messages (coach_id, client_id, sender, client_generated_id, body, created_at)
values (pg_temp.id('Dan'), pg_temp.id('Xan'), 'client', gen_random_uuid(), 'Just before the end', now() + interval '1 second');
update public.coach_clients set status = 'ended', ends_on = current_date, ended_at = now()
 where coach_id = pg_temp.id('Dan') and client_id = pg_temp.id('Xan');
select ok((select cc.ended_at > m.created_at and cc.ended_at < m.created_at + interval '1 millisecond'
             from public.coach_clients cc join public.messages m on m.coach_id = cc.coach_id and m.client_id = cc.client_id
            where cc.coach_id = pg_temp.id('Dan') and cc.client_id = pg_temp.id('Xan') and m.body = 'Just before the end'),
  'an ending comes just after the thread''s latest message');
select pg_temp.as_('Dan', 'aal2');
select is((select count(*)::int from public.messages where body = 'Just before the end'), 1,
  'so the coach reads every message written while coaching was open');
reset role;
insert into public.messages (coach_id, client_id, sender, client_generated_id, body)
values (pg_temp.id('Cora'), pg_temp.id('Ana'), 'coach', gen_random_uuid(), 'Read already');
update public.messages set read_at = clock_timestamp() where body = 'Read already';
set local role service_role;
create temp table pushes_later on commit drop as select * from public.claim_message_pushes();
reset role;
select is((select array_agg(format('%s:%s:%s', role, (select full_name from public.profiles where id = user_id), messages)) from pushes_later),
  array['client:Pip Paused:1'], 'Gentle reminders back on: Pip''s comes now; a message already read never does');

-- ---------------------------------------------------------------------------------------------
-- The coach's email alert
-- ---------------------------------------------------------------------------------------------
select pg_temp.as_('Cora', 'aal1');
select throws_ok($$ select public.set_coach_message_alerts(true) $$, '42501', null, 'the switch: not at AAL1');
select pg_temp.as_('Ana');
select throws_ok($$ select public.set_coach_message_alerts(true) $$, '42501', null, 'nor for a client');
select pg_temp.as_('Cora', 'aal2');
select throws_ok($$ select public.set_coach_message_alerts(null) $$, '22023', null, 'on or off, not neither');
select is((select on_message from public.coach_email_settings()), false, 'off to begin with');
select lives_ok($$ select public.set_coach_message_alerts(true) $$, 'the coach turns it on');
select is((select array[on_message, on_first_signin, daily_digest] from public.coach_email_settings()), array[true, false, false],
  'only that switch');
reset role;
set local role anon;
select throws_ok($$ select public.set_coach_message_alerts(true) $$, '42501', null, 'nor anon');
reset role;

-- Events: one waiting per link, for active and paused links only.
select is((select array_agg(format('%s:%s', (select full_name from public.profiles where id = client_id), kind) order by client_id)
             from app.coach_events where coach_id = pg_temp.id('Cora') and kind = 'message' and alerted_at is null),
  array['Ana Mesa:message', 'Pip Paused:message', 'Hal Withdrew:message'],
  'a client''s message waits for an alert: one per link, however many (Ana''s, Pip''s, Hal''s; not an invite''s)');
update app.coach_email_settings set address = 'cora@messages.example.test' where coach_id = pg_temp.id('Cora');
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at)
values (gen_random_uuid(), pg_temp.id('Cora'), 'totp', 'verified', now(), now());
-- Ana's and Hal's read; Pip's still unread.
update public.messages set read_at = clock_timestamp()
 where sender = 'client' and coach_id = pg_temp.id('Cora') and client_id <> pg_temp.id('Pip');
update public.messages set read_at = null where client_id = pg_temp.id('Pip') and sender = 'client';
select is(app.queue_coach_emails(now() + interval '1 minute'), 1, 'one alert queued');
select is((select array_agg(e ->> 'full_name') from app.coach_outbox o, jsonb_array_elements(o.payload -> 'events') e where o.kind = 'alert'),
  array['Pip Paused'], 'for the message still unread only');
select is((select count(*)::int from app.coach_events where kind = 'message' and alerted_at is null and coach_id = pg_temp.id('Cora')), 2,
  'the read ones still wait (the summary or a later alert may carry them)');
set local role service_role;
create temp table claimed on commit drop as select * from public.claim_coach_emails();
reset role;
select is((select payload -> 'events' -> 0 ->> 'kind' from claimed), 'message', 'the claim sends it');

-- A new message while the alert is out starts a new event; the caps hold.
insert into public.messages (coach_id, client_id, sender, client_generated_id, body)
values (pg_temp.id('Cora'), pg_temp.id('Pip'), 'client', gen_random_uuid(), 'Another');
select is((select count(*)::int from app.coach_events where kind = 'message' and client_id = pg_temp.id('Pip')), 2,
  'a message after the alert starts a new event');
select is(app.queue_coach_emails(now() + interval '20 minutes'), 0, 'within the hour: no second alert');
-- The coach reads it between the queue and the claim.
select is(app.queue_coach_emails(now() + interval '70 minutes'), 1, 'an hour on: the next alert');
update public.messages set read_at = clock_timestamp() where client_id = pg_temp.id('Pip');
set local role service_role;
create temp table claimed_read on commit drop as select * from public.claim_coach_emails();
reset role;
select is((select count(*)::int from claimed_read), 0, 'read before the claim: dropped');

-- Switched off: nothing queued.
update public.messages set read_at = null where client_id = pg_temp.id('Pip') and body = 'Another';
update app.coach_email_settings set on_message = false, last_alert_at = null where coach_id = pg_temp.id('Cora');
insert into public.messages (coach_id, client_id, sender, client_generated_id, body)
values (pg_temp.id('Cora'), pg_temp.id('Pip'), 'client', gen_random_uuid(), 'Third');
select is(app.queue_coach_emails(now() + interval '3 hours'), 0, 'switched off: no alert');

-- A dropped alert's message event, given back while a newer one waits, folds into it.
update app.coach_email_settings set on_message = true, last_alert_at = null where coach_id = pg_temp.id('Cora');
delete from app.coach_outbox;
select is(app.queue_coach_emails(now() + interval '4 hours'), 1, 'switched on again: an alert');
insert into public.messages (coach_id, client_id, sender, client_generated_id, body)
values (pg_temp.id('Cora'), pg_temp.id('Pip'), 'client', gen_random_uuid(), 'Fourth');
update app.coach_outbox set queued_at = now() - interval '31 minutes';
set local role service_role;
create temp table claimed_old on commit drop as select * from public.claim_coach_emails();
reset role;
select is((select count(*)::int from claimed_old), 0, 'too old to send: dropped');
select is((select count(*)::int from app.coach_events where kind = 'message' and alerted_at is null and client_id = pg_temp.id('Pip')), 1,
  'its news folded into the one waiting: still one per link');

-- The summary: each client's unread figure, never a message event.
select is((select (c ->> 'unread_messages')::int
             from jsonb_array_elements(app.coach_digest_facts(pg_temp.id('Cora'), current_date, now() - interval '1 day') -> 'clients') c
            where c ->> 'full_name' = 'Pip Paused'), 3, 'the summary''s facts count the unread messages (Another, Third, Fourth)');
select is((select count(*)::int
             from jsonb_array_elements(app.coach_digest_facts(pg_temp.id('Cora'), current_date, now() - interval '1 day') -> 'events') e
            where e ->> 'kind' = 'message'), 0, 'and carry no message events');
select is((select app.coach_payload_now(pg_temp.id('Cora'), 'digest',
                    '{"clients": [{"client_id": "00000000-0000-4000-8000-0000000065a2", "unread_messages": 9}], "events": []}'::jsonb,
                    false, false) -> 'clients' -> 0 ->> 'unread_messages'), '3',
  'a summary claimed later never says more unread than there are now');

select * from finish();
rollback;
