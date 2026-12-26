-- Guided practices (DECISIONS 2026-12-26): a practice's illustration, timer and breath pattern,
-- benefits, research and recording. Checks their shapes, that the practices' RLS decides who reads
-- and writes them, and the practice-audio bucket: the coach (AAL2) uploads, reads and removes files
-- in their own folder; nobody updates a file; nobody else reads any directly. practice_audio_to_play
-- names a practice's file to whoever may read the practice (practice-audio-url signs it for 600 s).
-- And a voice note can't be a copied 50 MiB file (rls-auditor, 2026-12-26). Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(80);
set local storage.allow_delete_query = 'true';

-- Coach C, coach D. A active with C (a published programme), B active with C (a draft only), X
-- active with D.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000059c0', 'c@guide.example.test'),
  ('00000000-0000-4000-8000-0000000059d0', 'd@guide.example.test'),
  ('00000000-0000-4000-8000-0000000059a1', 'a@guide.example.test'),
  ('00000000-0000-4000-8000-0000000059a2', 'b@guide.example.test'),
  ('00000000-0000-4000-8000-0000000059a3', 'x@guide.example.test'),
  ('00000000-0000-4000-8000-0000000059a4', 'e@guide.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000059c0', 'coach', 'C'),
  ('00000000-0000-4000-8000-0000000059d0', 'coach', 'D'),
  ('00000000-0000-4000-8000-0000000059a1', 'client', 'A'),
  ('00000000-0000-4000-8000-0000000059a2', 'client', 'B'),
  ('00000000-0000-4000-8000-0000000059a3', 'client', 'X'),
  ('00000000-0000-4000-8000-0000000059a4', 'client', 'E');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000059c0', '00000000-0000-4000-8000-0000000059a1', 'active', current_date - 30),
  ('00000000-0000-4000-8000-0000000059c0', '00000000-0000-4000-8000-0000000059a2', 'active', current_date - 30),
  ('00000000-0000-4000-8000-0000000059d0', '00000000-0000-4000-8000-0000000059a3', 'active', current_date - 30);
-- E's coaching with C ended (after a programme with g1).
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000059c0', '00000000-0000-4000-8000-0000000059a4', 'ended', current_date - 120, current_date - 5);

-- g1: C's box breathing, with everything; g2: C's Yoga Nidra, only in B's draft; g3: D's, in X's
-- programme.
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min, illustration, timer,
                              breath_pattern, benefits_en, benefits_es, research, audio_path) values
  ('00000000-0000-4000-8000-0000000059f1', '00000000-0000-4000-8000-0000000059c0', 'breathwork', 'Box breathing',
   'Respiración cuadrada', 5, 'box-breathing', 'breath', '{4,4,4,4}', 'Slows the breath.', 'Calma la respiración.',
   '[{"title": "A study", "url": "https://pubmed.ncbi.nlm.nih.gov/1/"}]',
   '00000000-0000-4000-8000-0000000059c0/00000000-0000-4000-8000-0000000059b1.mp3'),
  ('00000000-0000-4000-8000-0000000059f2', '00000000-0000-4000-8000-0000000059c0', 'meditation', 'Yoga Nidra',
   'Yoga Nidra', 25, 'lying-rest', null, null, '', '', '[]',
   '00000000-0000-4000-8000-0000000059c0/00000000-0000-4000-8000-0000000059b2.m4a'),
  ('00000000-0000-4000-8000-0000000059f3', '00000000-0000-4000-8000-0000000059d0', 'meditation', 'Rest', 'Descanso',
   20, null, 'countdown', null, '', '', '[]',
   '00000000-0000-4000-8000-0000000059d0/00000000-0000-4000-8000-0000000059b3.mp3');
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000059e1', '00000000-0000-4000-8000-0000000059c0', '00000000-0000-4000-8000-0000000059a1', 'Calm', current_date - 10, current_date + 80, 'active'),
  ('00000000-0000-4000-8000-0000000059e2', '00000000-0000-4000-8000-0000000059c0', '00000000-0000-4000-8000-0000000059a2', 'Soon', current_date + 10, current_date + 80, 'draft'),
  ('00000000-0000-4000-8000-0000000059e3', '00000000-0000-4000-8000-0000000059d0', '00000000-0000-4000-8000-0000000059a3', 'Calm', current_date - 10, current_date + 80, 'active'),
  ('00000000-0000-4000-8000-0000000059e4', '00000000-0000-4000-8000-0000000059c0', '00000000-0000-4000-8000-0000000059a4', 'Done', current_date - 100, current_date - 5, 'ended');
insert into public.programme_items (programme_id, practice_id, cadence, time_of_day, sort_order, valid_from) values
  ('00000000-0000-4000-8000-0000000059e1', '00000000-0000-4000-8000-0000000059f1', 'daily', 'morning', 1, current_date - 10),
  ('00000000-0000-4000-8000-0000000059e2', '00000000-0000-4000-8000-0000000059f2', 'daily', 'evening', 1, current_date + 10),
  ('00000000-0000-4000-8000-0000000059e3', '00000000-0000-4000-8000-0000000059f3', 'daily', 'evening', 1, current_date - 10),
  ('00000000-0000-4000-8000-0000000059e4', '00000000-0000-4000-8000-0000000059f1', 'daily', 'morning', 1, current_date - 100);
-- The files, and one of C's that no practice names (b4).
insert into storage.objects (bucket_id, name) values
  ('practice-audio', '00000000-0000-4000-8000-0000000059c0/00000000-0000-4000-8000-0000000059b1.mp3'),
  ('practice-audio', '00000000-0000-4000-8000-0000000059c0/00000000-0000-4000-8000-0000000059b2.m4a'),
  ('practice-audio', '00000000-0000-4000-8000-0000000059d0/00000000-0000-4000-8000-0000000059b3.mp3'),
  ('practice-audio', '00000000-0000-4000-8000-0000000059c0/00000000-0000-4000-8000-0000000059b4.m4a');

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(uuid, text) to public;
create function pg_temp.as_anon() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role": "anon"}', true), set_config('role', 'anon', true);
$$;
-- Rows a statement reached, run as the current role.
create function pg_temp.n(stmt text) returns bigint language plpgsql as $$
declare k bigint;
begin
  execute stmt;
  get diagnostics k = row_count;
  return k;
end $$;
grant execute on function pg_temp.n(text) to public;
-- The practice-audio files the current role can see.
create function pg_temp.files() returns text language sql stable as $$
  select coalesce(string_agg(right(split_part(name, '/', 2), 7), ' ' order by name), '')
    from storage.objects where bucket_id = 'practice-audio'
$$;
grant execute on function pg_temp.files() to public;
-- practice_audio_to_play as the current role: the file's short name, null, or the refusal.
create function pg_temp.hear(practice text) returns text language plpgsql as $$
declare got text;
begin
  got := public.practice_audio_to_play(('00000000-0000-4000-8000-0000000059' || practice)::uuid);
  return coalesce(right(split_part(got, '/', 2), 7), 'null');
exception when others then
  return 'refused ' || sqlstate;
end $$;
grant execute on function pg_temp.hear(text) to public;

-- ------------------------------------------------------------------------------------- shapes
create function pg_temp.p(extra text, vals text) returns text language sql as $$
  select format('insert into public.practices (coach_id, type, title_en, title_es, duration_min%s)
                 values (''00000000-0000-4000-8000-0000000059c0'', ''breathwork'', ''T'', ''T'', 5%s)', extra, vals)
$$;
select throws_ok(pg_temp.p(', timer', ', ''breath'''), '23514', null, 'the pacer needs its pattern');
select throws_ok(pg_temp.p(', breath_pattern', ', ''{4,4,4,4}'''), '23514', null, 'a pattern needs the pacer');
select throws_ok(pg_temp.p(', timer, breath_pattern', ', ''countdown'', ''{4,4,4,4}'''), '23514', null,
  'a countdown has no pattern');
select throws_ok(pg_temp.p(', timer, breath_pattern', ', ''breath'', ''{4,4,4}'''), '23514', null, 'four counts, not three');
select throws_ok(pg_temp.p(', timer, breath_pattern', ', ''breath'', ''{4,4,4,4,4}'''), '23514', null, 'four counts, not five');
select throws_ok(pg_temp.p(', timer, breath_pattern', ', ''breath'', ''{0,4,4,4}'''), '23514', null, 'breathing in takes a second at least');
select throws_ok(pg_temp.p(', timer, breath_pattern', ', ''breath'', ''{4,4,0,4}'''), '23514', null, 'breathing out takes a second at least');
select throws_ok(pg_temp.p(', timer, breath_pattern', ', ''breath'', ''{4,21,4,4}'''), '23514', null, 'no count over 20 seconds');
select throws_ok(pg_temp.p(', timer, breath_pattern', ', ''breath'', ''[0:3]={0,4,4,4}'''), '23514', null,
  'counted from one, so no count escapes the checks');
select throws_ok(pg_temp.p(', timer, breath_pattern', ', ''breath'', ''{4,null,4,4}'''), '23514', null, 'no missing count');
select throws_ok(pg_temp.p(', timer, breath_pattern', ', ''breath'', ''{{4,4},{4,4}}'''), '23514', null, 'a list, not a grid');
select throws_ok(pg_temp.p(', timer', ', ''stopwatch'''), '23514', null, 'only the two timers');
select throws_ok(pg_temp.p(', daypart', ', ''morning'''), '23514', null, 'a practice suits the day or the night, or any time');
select lives_ok(pg_temp.p(', daypart', ', ''night'''), 'a night-time practice');
select lives_ok(pg_temp.p(', timer, breath_pattern', ', ''breath'', ''{4,7,8,0}'''), 'holds may be none (4-7-8)');
select lives_ok(pg_temp.p(', timer', ', ''countdown'''), 'a countdown');
select throws_ok(pg_temp.p(', illustration', ', ''Box breathing'''), '23514', null, 'an illustration is a name, not words');
select throws_ok(pg_temp.p(', benefits_en', format(', %L', repeat('a', 1501))), '23514', null, 'benefits are short');
select throws_ok(pg_temp.p(', benefits_es', format(', %L', repeat('a', 1501))), '23514', null, 'in Spanish too');
select throws_ok(pg_temp.p(', illustration', format(', %L', repeat('a', 41))), '23514', null, 'an illustration''s name is short');
select throws_ok(pg_temp.p(', research', format(', %L', jsonb_build_array(jsonb_build_object('title', 'T',
  'url', 'https://example.test/' || repeat('a', 500)))::text)), '23514', null, 'a study''s link is at most 500 characters');
select throws_ok(pg_temp.p(', research', format(', %L', jsonb_build_array(jsonb_build_object('title', repeat('a', 301),
  'url', 'https://example.test/'))::text)), '23514', null, 'a study''s title is at most 300 characters');
select throws_ok(pg_temp.p(', research', ', ''[{"title": "T", "url": 5}]'''), '23514', null, 'a link is text');
select throws_ok(pg_temp.p(', research', ', ''[{"title": "T", "url": "http://example.test/"}]'''), '23514', null,
  'research links are https');
select throws_ok(pg_temp.p(', research', ', ''[{"title": "", "url": "https://example.test/"}]'''), '23514', null,
  'a study has a title');
select throws_ok(pg_temp.p(', research', ', ''[{"title": "T", "url": "https://example.test/", "x": 1}]'''), '23514', null,
  'a study is a title and a link, nothing else');
select throws_ok(pg_temp.p(', research', ', ''{"title": "T", "url": "https://example.test/"}'''), '23514', null,
  'research is a list');
select throws_ok(pg_temp.p(', research', format(', %L',
  (select jsonb_agg(jsonb_build_object('title', 'T', 'url', 'https://example.test/' || n)) from generate_series(1, 9) n))),
  '23514', null, 'eight studies at most');
select throws_ok(pg_temp.p(', audio_path', ', ''00000000-0000-4000-8000-0000000059d0/00000000-0000-4000-8000-0000000059b9.mp3'''),
  '23514', null, 'a recording is in the coach''s own folder');
select throws_ok(pg_temp.p(', audio_path', ', ''00000000-0000-4000-8000-0000000059c0/00000000-0000-4000-8000-0000000059b9.exe'''),
  '23514', null, 'a recording is audio');
select throws_ok($$ insert into public.practices (coach_id, type, title_en, title_es, amount_en, amount_es, timer)
                    values ('00000000-0000-4000-8000-0000000059c0', 'supplement', 'M', 'M', '1', '1', 'countdown') $$,
  '23514', null, 'a supplement has no timer');
select lives_ok($$ insert into public.practices (coach_id, type, title_en, title_es, amount_en, amount_es, benefits_en, research)
                   values ('00000000-0000-4000-8000-0000000059c0', 'supplement', 'M', 'M', '1', '1', 'Why.',
                           '[{"title": "T", "url": "https://example.test/"}]') $$,
  'a supplement can say why it helps, with its research');
select lives_ok($$ insert into public.practices (coach_id, type, title_en, title_es, amount_en, amount_es, daypart)
                   values ('00000000-0000-4000-8000-0000000059c0', 'supplement', 'M', 'M', '1', '1', 'night') $$,
  'a supplement can suit the night (magnesium)');
select throws_ok($$ update public.practices
                      set audio_path = '00000000-0000-4000-8000-0000000059d0/00000000-0000-4000-8000-0000000059b3.mp3'
                    where id = '00000000-0000-4000-8000-0000000059f1' $$,
  '23514', null, 'a practice can''t be pointed at another coach''s recording');
select throws_ok($$ update public.practices
                      set audio_path = '00000000-0000-4000-8000-0000000059a1/00000000-0000-4000-8000-0000000059b3.m4a'
                    where id = '00000000-0000-4000-8000-0000000059f1' $$,
  '23514', null, 'nor at a client''s voice note');

-- ------------------------------------------------------------------------------------- the rows
select pg_temp.as_('00000000-0000-4000-8000-0000000059c0', 'aal2');
select is(pg_temp.n($$ update public.practices set benefits_en = 'Calms you.', research = '[]', timer = 'countdown',
                       breath_pattern = null, illustration = 'seated', audio_path = null
                     where id = '00000000-0000-4000-8000-0000000059f1' $$), 1::bigint,
  'the coach (AAL2) edits their practice''s guide');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059c0', 'aal1');
select is(pg_temp.n($$ update public.practices set benefits_en = 'x' where id = '00000000-0000-4000-8000-0000000059f2' $$),
  0::bigint, 'not without 2FA');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059d0', 'aal2');
select is(pg_temp.n($$ update public.practices set benefits_en = 'x' where id = '00000000-0000-4000-8000-0000000059f2' $$),
  0::bigint, 'another coach doesn''t edit it');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059a1', 'aal2');
select is(pg_temp.n($$ update public.practices set benefits_en = 'x' where id = '00000000-0000-4000-8000-0000000059f1' $$),
  0::bigint, 'a client doesn''t edit a practice they follow');
reset role;
update public.practices set daypart = 'day' where id = '00000000-0000-4000-8000-0000000059f1';
select pg_temp.as_('00000000-0000-4000-8000-0000000059a1', 'aal2');
select is((select daypart from public.practices where id = '00000000-0000-4000-8000-0000000059f1'), 'day',
  'the client reads when a practice suits best');
select is((select benefits_en || ' ' || timer || ' ' || illustration from public.practices
            where id = '00000000-0000-4000-8000-0000000059f1'), 'Calms you. countdown seated',
  'the client reads the guide of a practice in their programme');
reset role;
update public.practices set timer = 'breath', breath_pattern = '{4,4,4,4}',
       audio_path = '00000000-0000-4000-8000-0000000059c0/00000000-0000-4000-8000-0000000059b1.mp3'
 where id = '00000000-0000-4000-8000-0000000059f1';
select pg_temp.as_('00000000-0000-4000-8000-0000000059a2', 'aal2');
select is((select count(*) from public.practices where id = '00000000-0000-4000-8000-0000000059f2'), 0::bigint,
  'nor a practice that is only in a draft');
reset role;

-- ------------------------------------------------------------------------------------- files
select is((select public from storage.buckets where id = 'practice-audio'), false, 'the bucket is private');
select is((select file_size_limit from storage.buckets where id = 'practice-audio'), 52428800::bigint, '50 MiB a file');
select is((select allowed_mime_types from storage.buckets where id = 'practice-audio'),
  array['audio/mpeg', 'audio/mp4', 'audio/x-m4a'], 'MP3 or M4A only');
select pg_temp.as_('00000000-0000-4000-8000-0000000059a1', 'aal1');
select is(pg_temp.files(), '', 'a client reads no recording directly, even of a practice they follow');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059a1', 'aal2');
select is(pg_temp.files(), '', '…at either AAL');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059c0', 'aal2');
select is(pg_temp.files(), '9b1.mp3 9b2.m4a 9b4.m4a', 'the coach (AAL2) sees their own folder');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059d0', 'aal2');
select is(pg_temp.files(), '9b3.mp3', 'another coach sees only their own');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059c0', 'aal1');
select is(pg_temp.files(), '', 'not without 2FA');
reset role;
select pg_temp.as_anon();
select is(pg_temp.files(), '', 'anon sees none');
reset role;

-- ------------------------------------------------------------------------------------- playing
select pg_temp.as_('00000000-0000-4000-8000-0000000059a1', 'aal1');
select is(pg_temp.hear('f1'), '9b1.mp3', 'a client hears the recording of a practice they follow');
select is(pg_temp.hear('f2'), 'refused 42501', 'not one only in someone else''s draft');
select is(pg_temp.hear('f3'), 'refused 42501', 'nor another coach''s');
select is(pg_temp.hear('ff'), 'refused 42501', 'a practice that doesn''t exist is refused the same way');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059a2', 'aal1');
select is(pg_temp.hear('f2'), 'refused 42501', 'a client doesn''t hear one from their own draft');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059a4', 'aal1');
select is(pg_temp.hear('f1'), '9b1.mp3', 'a client whose coaching ended still hears what they followed');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059a3', 'aal1');
select is(pg_temp.hear('f3'), '9b3.mp3', 'another coach''s client hears their own practice''s');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059c0', 'aal2');
select is(pg_temp.hear('f2'), '9b2.m4a', 'the coach hears their own, in no live programme too');
select is(pg_temp.hear('f3'), 'refused 42501', 'not another coach''s');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059c0', 'aal1');
select is(pg_temp.hear('f2'), 'refused 42501', 'not without 2FA');
reset role;
select pg_temp.as_anon();
select is(pg_temp.hear('f1'), 'refused 42501', 'anon can''t ask');
reset role;
delete from storage.objects where bucket_id = 'practice-audio' and name like '%59b1.mp3';
select pg_temp.as_('00000000-0000-4000-8000-0000000059a1', 'aal1');
select is(pg_temp.hear('f1'), 'null', 'none while the file hasn''t landed');
reset role;
update public.practices set audio_path = null where id = '00000000-0000-4000-8000-0000000059f1';
select pg_temp.as_('00000000-0000-4000-8000-0000000059a1', 'aal1');
select is(pg_temp.hear('f1'), 'null', 'none once the coach takes it off');
reset role;
insert into storage.objects (bucket_id, name) values
  ('practice-audio', '00000000-0000-4000-8000-0000000059c0/00000000-0000-4000-8000-0000000059b1.mp3');

select pg_temp.as_('00000000-0000-4000-8000-0000000059c0', 'aal2');
select lives_ok($$ insert into storage.objects (bucket_id, name)
                   values ('practice-audio', '00000000-0000-4000-8000-0000000059c0/00000000-0000-4000-8000-0000000059b5.mp3') $$,
  'the coach uploads to their own folder');
select throws_ok($$ insert into storage.objects (bucket_id, name)
                    values ('practice-audio', '00000000-0000-4000-8000-0000000059d0/00000000-0000-4000-8000-0000000059b6.mp3') $$,
  '42501', null, 'not to another coach''s');
select throws_ok($$ insert into storage.objects (bucket_id, name)
                    values ('practice-audio', '00000000-0000-4000-8000-0000000059c0/notes.txt') $$,
  '42501', null, 'only audio, named as the app names it');
select is(pg_temp.n($$ update storage.objects set name = name where bucket_id = 'practice-audio' $$), 0::bigint,
  'nobody rewrites a file, the coach included');
select throws_ok($$ insert into storage.objects (bucket_id, name)
                    values ('practice-audio', '00000000-0000-4000-8000-0000000059c0/00000000-0000-4000-8000-0000000059b1.mp3')
                    on conflict (bucket_id, name) where archived_at is null do update set metadata = '{}' $$,
  '42501', null, 'nor overwrites one by upsert');
select is(pg_temp.n($$ delete from storage.objects where bucket_id = 'practice-audio'
                       and name like '%59b4.m4a' $$), 1::bigint, 'the coach removes a file of their own');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059c0', 'aal1');
select throws_ok($$ insert into storage.objects (bucket_id, name)
                    values ('practice-audio', '00000000-0000-4000-8000-0000000059c0/00000000-0000-4000-8000-0000000059b7.mp3') $$,
  '42501', null, 'no upload without 2FA');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059a1', 'aal2');
select throws_ok($$ insert into storage.objects (bucket_id, name)
                    values ('practice-audio', '00000000-0000-4000-8000-0000000059a1/00000000-0000-4000-8000-0000000059b8.mp3') $$,
  '42501', null, 'a client uploads nothing');
select is(pg_temp.n($$ delete from storage.objects where bucket_id = 'practice-audio' $$), 0::bigint,
  'a client removes nothing, not even a file they can play');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000059d0', 'aal2');
select is(pg_temp.n($$ delete from storage.objects where bucket_id = 'practice-audio' and name like '00000000-0000-4000-8000-0000000059c0/%' $$),
  0::bigint, 'another coach removes none of them');
reset role;

-- ------------------------------------------------------------------------------------- voice notes
-- A copied file carries its metadata into the insert check; an upload's check carries none.
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000059a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000059a1', 'voice_notes', true, '2026-12');
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id) values
  ('00000000-0000-4000-8000-0000000059a1',
   '00000000-0000-4000-8000-0000000059a1/00000000-0000-4000-8000-0000000059cc.m4a', 5, 'audio/mp4', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000059a1',
   '00000000-0000-4000-8000-0000000059a1/00000000-0000-4000-8000-0000000059cd.m4a', 5, 'audio/mp4', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000059a1',
   '00000000-0000-4000-8000-0000000059a1/00000000-0000-4000-8000-0000000059ce.m4a', 5, 'audio/mp4', gen_random_uuid());
select pg_temp.as_('00000000-0000-4000-8000-0000000059a1', 'aal1');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('voice-notes', '00000000-0000-4000-8000-0000000059a1/00000000-0000-4000-8000-0000000059cc.m4a',
                            '{"size": 52428800, "mimetype": "audio/mp4"}') $$,
  '42501', null, 'a voice note can''t be a 50 MiB copy');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('voice-notes', '00000000-0000-4000-8000-0000000059a1/00000000-0000-4000-8000-0000000059cc.m4a',
                            '{"size": 1000, "mimetype": "audio/mpeg"}') $$,
  '42501', null, 'nor an MP3 copied from a recording');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('voice-notes', '00000000-0000-4000-8000-0000000059a1/00000000-0000-4000-8000-0000000059cc.m4a',
                            '{"mimetype": "audio/mp4", "contentLength": 2097153}') $$,
  '42501', null, 'nor an upload declaring more than 2 MiB');
select lives_ok($$ insert into storage.objects (bucket_id, name, metadata)
                   values ('voice-notes', '00000000-0000-4000-8000-0000000059a1/00000000-0000-4000-8000-0000000059cc.m4a',
                           '{"mimetype": "audio/webm;codecs=opus", "contentLength": 123456}') $$,
  'an upload''s own check (its type and declared length) still lands');
select lives_ok($$ insert into storage.objects (bucket_id, name, metadata)
                   values ('voice-notes', '00000000-0000-4000-8000-0000000059a1/00000000-0000-4000-8000-0000000059cd.m4a',
                           '{"size": 150000, "mimetype": "audio/mp4"}') $$,
  'and so does its completion (its stored size and type)');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('voice-notes', '00000000-0000-4000-8000-0000000059a1/00000000-0000-4000-8000-0000000059ce.m4a',
                            '{"size": 1000, "mimetype": "audio/mp4x"}') $$,
  '42501', null, 'a type that only starts like audio/mp4 is refused');
reset role;

select * from finish();
rollback;
