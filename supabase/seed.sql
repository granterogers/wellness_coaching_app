-- Seed data for local development and CI: fake people only (brief §18). Sign in locally with any of these emails; codes land in Mailpit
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
  ('11111111-1111-4111-8111-000000000105'::uuid, 'nuno.mindelo@example.test'),
  ('11111111-1111-4111-8111-000000000106'::uuid, 'tomas.sevilla@example.test'),
  ('11111111-1111-4111-8111-000000000107'::uuid, 'mei.leeds@example.test')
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
  ('11111111-1111-4111-8111-000000000105', 'client', 'Nuno Lopes', 'es', 'Atlantic/Cape_Verde'),
  ('11111111-1111-4111-8111-000000000106', 'client', 'Tomás Ortega', 'es', 'Europe/Madrid'),
  ('11111111-1111-4111-8111-000000000107', 'client', 'Mei Chen', 'en', 'Europe/London');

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

-- Mei has withdrawn her health-data consent (roster flag "consent withdrawn"): her data is hidden
-- from the coach and logging is paused.
insert into public.consents (user_id, kind, granted, policy_version)
values ('11111111-1111-4111-8111-000000000107', 'health_data', false, '2026-12');

-- Consent came first: date the grants to when coaching started, before any of the data below
-- (consents_stamp stamps now(), and the table is append-only, so with triggers off).
set session_replication_role = replica;
update public.consents set granted_at = now() - interval '7 weeks' where granted;
set session_replication_role = origin;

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

-- ---------------------------------------------------------------------------------------------
-- Practices: 14 in the coach's library, two of each type.
insert into public.practices (id, coach_id, type, title_en, title_es, instructions_en, instructions_es, duration_min, is_template)
select ('22222222-2222-4222-8222-0000000000' || lpad(n::text, 2, '0'))::uuid, '11111111-1111-4111-8111-000000000001',
       type, title_en, title_es, instructions_en, instructions_es, duration_min, true
from (values
  (1, 'yoga', 'Sun salutes', 'Saludos al sol', 'Five slow rounds, matching movement to breath.', 'Cinco rondas lentas, moviéndote con la respiración.', 12),
  (2, 'yoga', 'Gentle flow', 'Flujo suave', 'An easy sequence to loosen up. Rest whenever you like.', 'Una secuencia fácil para soltar el cuerpo. Descansa cuando quieras.', 20),
  (3, 'meditation', 'Morning sit', 'Meditación de la mañana', 'Sit comfortably and follow your breath.', 'Siéntate con comodidad y sigue tu respiración.', 10),
  (4, 'meditation', 'Body scan', 'Escaneo corporal', 'Lie down and move your attention slowly from feet to head.', 'Túmbate y lleva la atención despacio de los pies a la cabeza.', 15),
  (5, 'breathwork', 'Box breathing', 'Respiración cuadrada', 'In for four, hold for four, out for four, hold for four.', 'Inhala en cuatro, retén cuatro, exhala en cuatro, retén cuatro.', 5),
  (6, 'breathwork', 'Long exhale', 'Exhalación larga', 'Breathe out for twice as long as you breathe in.', 'Exhala el doble de lo que inhalas.', 5),
  (7, 'mantra', 'So hum', 'So hum', 'Silently repeat "so" on the in-breath and "hum" on the out-breath.', 'Repite en silencio "so" al inhalar y "hum" al exhalar.', 8),
  (8, 'mantra', 'Evening chant', 'Canto de la tarde', 'Chant softly to settle before sleep.', 'Canta suavemente para calmarte antes de dormir.', 10),
  (9, 'mobility', 'Hip openers', 'Apertura de caderas', 'Slow circles and lunges, both sides.', 'Círculos lentos y zancadas, a ambos lados.', 10),
  (10, 'mobility', 'Spine waves', 'Ondas de columna', 'Cat–cow and gentle twists.', 'Gato-vaca y torsiones suaves.', 8),
  (11, 'stretching', 'Hamstring stretch', 'Estiramiento de isquios', 'Hold each side for a minute without bouncing.', 'Mantén cada lado un minuto sin rebotes.', 8),
  (12, 'stretching', 'Desk reset', 'Pausa de escritorio', 'Neck, shoulders and wrists, between tasks.', 'Cuello, hombros y muñecas, entre tareas.', 5),
  (13, 'strength', 'Squats and holds', 'Sentadillas y pausas', 'Three sets of eight, with a pause at the bottom.', 'Tres series de ocho, con una pausa abajo.', 15),
  (14, 'strength', 'Core basics', 'Core básico', 'Plank, dead bug and bridge, at your own pace.', 'Plancha, dead bug y puente, a tu ritmo.', 12)
) as p(n, type, title_en, title_es, instructions_en, instructions_es, duration_min);

-- ---------------------------------------------------------------------------------------------
-- Programmes: one active each, six weeks in; Nuno finished a first one; Sam's is still a draft.
-- Every date counts from the client's own today (their profile's zone), not the server's.
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status)
select g.id::uuid, '11111111-1111-4111-8111-000000000001', g.client::uuid, g.title, lt.day + g.s, lt.day + g.e, g.status
from (values
  ('33333333-3333-4333-8333-000000000101', '11111111-1111-4111-8111-000000000101', 'Calm mornings', -42, 48, 'active'),
  ('33333333-3333-4333-8333-000000000102', '11111111-1111-4111-8111-000000000102', 'Energía y calma', -42, 48, 'active'),
  ('33333333-3333-4333-8333-000000000103', '11111111-1111-4111-8111-000000000103', 'First steps', 3, 60, 'draft'),
  ('33333333-3333-4333-8333-000000000104', '11111111-1111-4111-8111-000000000104', 'Gentle strength', -42, 48, 'active'),
  ('33333333-3333-4333-8333-000000000115', '11111111-1111-4111-8111-000000000105', 'Primer ciclo', -42, -22, 'ended'),
  ('33333333-3333-4333-8333-000000000105', '11111111-1111-4111-8111-000000000105', 'Segundo ciclo', -21, 69, 'active'),
  ('33333333-3333-4333-8333-000000000106', '11111111-1111-4111-8111-000000000106', 'Raíces', -42, 48, 'active'),
  ('33333333-3333-4333-8333-000000000107', '11111111-1111-4111-8111-000000000107', 'Steady ground', -42, 48, 'active')
) as g(id, client, title, s, e, status)
cross join lateral (select (now() at time zone pr.timezone)::date as day from public.profiles pr where pr.id = g.client::uuid) lt;

-- Items: every cadence and time of day. Lucía's hip openers changed two weeks ago (two versions).
insert into public.programme_items (id, programme_id, practice_id, cadence, days_of_week, times_per_week, time_of_day,
                                    sort_order, valid_from, valid_to)
select ('44444444-4444-4444-8444-' || item)::uuid, ('33333333-3333-4333-8333-000000000' || prog)::uuid,
       ('22222222-2222-4222-8222-0000000000' || lpad(practice::text, 2, '0'))::uuid,
       i.cadence, i.days::smallint[], i.tpw, i.slot, i.sort, lt.day + i.vf, lt.day + i.vt
from (values
  ('000000010101', '101', 3, 'daily', null, null, 'morning', 1, -42, null),
  ('000000010102', '101', 5, 'weekdays', null, null, 'morning', 2, -42, null),
  ('000000010103', '101', 1, 'specific_days', '{1,3,5}', null, 'morning', 3, -42, null),
  ('000000010104', '101', 11, 'times_per_week', null, 3, 'evening', 1, -42, null),
  ('000000010105', '101', 4, 'specific_days', '{7}', null, 'evening', 2, -42, null),
  ('000000010201', '102', 2, 'specific_days', '{2,4,6}', null, 'morning', 1, -42, null),
  ('000000010202', '102', 6, 'daily', null, null, 'evening', 1, -42, null),
  ('000000010203', '102', 7, 'times_per_week', null, 2, 'anytime', 1, -42, null),
  ('000000010204', '102', 9, 'weekdays', null, null, 'afternoon', 1, -42, -14),
  ('000000010205', '102', 9, 'specific_days', '{1,3}', null, 'afternoon', 1, -14, null),
  ('000000010301', '103', 3, 'daily', null, null, 'morning', 1, 3, null),
  ('000000010401', '104', 14, 'times_per_week', null, 2, 'morning', 1, -42, null),
  ('000000010402', '104', 10, 'daily', null, null, 'morning', 2, -42, null),
  ('000000010403', '104', 13, 'specific_days', '{2,5}', null, 'afternoon', 1, -42, null),
  ('000000010404', '104', 8, 'daily', null, null, 'evening', 1, -42, null),
  ('000000011501', '115', 12, 'weekdays', null, null, 'afternoon', 1, -42, null),
  ('000000011502', '115', 5, 'daily', null, null, 'morning', 1, -42, null),
  ('000000010501', '105', 3, 'daily', null, null, 'morning', 1, -21, null),
  ('000000010502', '105', 2, 'times_per_week', null, 3, 'anytime', 1, -21, null),
  ('000000010503', '105', 11, 'weekdays', null, null, 'evening', 1, -21, null),
  ('000000010601', '106', 3, 'daily', null, null, 'morning', 1, -42, null),
  ('000000010602', '106', 8, 'daily', null, null, 'evening', 2, -42, null),
  ('000000010701', '107', 5, 'daily', null, null, 'morning', 1, -42, null)
) as i(item, prog, practice, cadence, days, tpw, slot, sort, vf, vt)
cross join lateral (
  select (now() at time zone pr.timezone)::date as day
    from public.programmes p join public.profiles pr on pr.id = p.client_id
   where p.id = ('33333333-3333-4333-8333-000000000' || i.prog)::uuid) lt;

-- Rest days (Priya's only before the last two weeks, which rest_days_test uses).
insert into public.rest_days (client_id, local_date, created_at)
select r.client::uuid, lt.day + r.d, (lt.day + r.d)::timestamptz
from (values
  ('11111111-1111-4111-8111-000000000101', -3), ('11111111-1111-4111-8111-000000000101', -17),
  ('11111111-1111-4111-8111-000000000101', -30), ('11111111-1111-4111-8111-000000000102', -6),
  ('11111111-1111-4111-8111-000000000102', -20), ('11111111-1111-4111-8111-000000000104', -16),
  ('11111111-1111-4111-8111-000000000104', -33), ('11111111-1111-4111-8111-000000000105', -9),
  ('11111111-1111-4111-8111-000000000105', -25)
) as r(client, d)
cross join lateral (select (now() at time zone pr.timezone)::date as day from public.profiles pr where pr.id = r.client::uuid) lt;

-- Six weeks of ticks, up to yesterday: on days each item was due (twice a week on Tue/Thu, three
-- times on Mon/Wed/Fri), about three in four done, some partial, none on rest days, and nothing
-- for Ana from 12 to 10 days ago (a three-day gap: the days either side always have her morning
-- sit). Deterministic for a given date, so a reset on the same day gives the same history.
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
select p.client_id, i.id, d.day, pr.timezone,
       case when (hashtext(i.id::text || d.day::text) & 2147483647) % 7 = 0 then 'partial' else 'done' end,
       (d.day + case i.time_of_day when 'morning' then time '07:40' when 'afternoon' then time '13:15'
                                   when 'evening' then time '20:30' else time '17:00' end) at time zone pr.timezone,
       gen_random_uuid()
  from public.programme_items i
  join public.programmes p on p.id = i.programme_id and p.status <> 'draft'
  join public.profiles pr on pr.id = p.client_id
  cross join lateral (select (now() at time zone pr.timezone)::date as day) lt
  cross join lateral (
    select g::date as day
      from generate_series(greatest(i.valid_from, p.starts_on),
                           least(coalesce(i.valid_to - 1, p.ends_on), p.ends_on, lt.day - 1), interval '1 day') g) d
 where case i.cadence
         when 'daily' then true
         when 'weekdays' then extract(isodow from d.day) <= 5
         when 'specific_days' then extract(isodow from d.day)::smallint = any (i.days_of_week)
         else extract(isodow from d.day) = any (case i.times_per_week when 2 then array[2, 4] else array[1, 3, 5] end)
       end
   and ((hashtext(i.id::text || d.day::text) & 2147483647) % 4 <> 0
        or (i.id = '44444444-4444-4444-8444-000000010101' and d.day in (lt.day - 13, lt.day - 9)))
   and not exists (select 1 from public.rest_days r where r.client_id = p.client_id and r.local_date = d.day)
   and not (p.client_id = '11111111-1111-4111-8111-000000000101' and d.day between lt.day - 12 and lt.day - 10);

-- Ana has done her morning sit today already.
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
select '11111111-1111-4111-8111-000000000101', '44444444-4444-4444-8444-000000010101', lt.day, 'Europe/London',
       'done', least(now(), (lt.day + time '07:40') at time zone 'Europe/London'), gen_random_uuid()
  from (select (now() at time zone 'Europe/London')::date as day) lt;

-- How it felt, on about one tick in five.
insert into public.feedback (completion_id, client_id, mood, note, client_generated_id, created_at)
select c.id, c.client_id, 3 + (hashtext(c.programme_item_id::text || c.scheduled_for::text) & 2147483647) % 3,
       case (hashtext(c.scheduled_for::text || c.programme_item_id::text) & 2147483647) % 4
         when 0 then case when pr.locale = 'es' then 'Me ha sentado muy bien.' else 'Felt lovely today.' end
         when 1 then case when pr.locale = 'es' then 'Me costó un poco, pero lo hice.' else 'A bit tired, but I did it.' end
       end,
       gen_random_uuid(), c.completed_at
  from public.completions c
  join public.profiles pr on pr.id = c.client_id
 where (hashtext(c.programme_item_id::text || '/' || c.scheduled_for::text) & 2147483647) % 5 = 0;

-- Tomás has gone quiet (roster flags "no activity", "mood dropping" and, from Wednesday, "low
-- week"): nothing for the last two days, only his morning sit (not the evening one) on the four
-- days before that, each felt as Heavy, after weeks of feeling steady or better. That keeps every
-- Wednesday-to-Sunday week under half: 0 of 4, 1 of 6, 2 of 8, 3 of 10, 4 of 12. No rest days in
-- the week, so none is left out of it.
delete from public.completions c
 using public.profiles pr
 where pr.id = c.client_id and c.client_id = '11111111-1111-4111-8111-000000000106'
   and (c.scheduled_for >= (now() at time zone pr.timezone)::date - 2
        or (c.scheduled_for >= (now() at time zone pr.timezone)::date - 6
            and c.programme_item_id = '44444444-4444-4444-8444-000000010602'));
delete from public.rest_days r
 using public.profiles pr
 where pr.id = r.client_id and r.client_id = '11111111-1111-4111-8111-000000000106'
   and r.local_date >= (now() at time zone pr.timezone)::date - 7;
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
select '11111111-1111-4111-8111-000000000106', '44444444-4444-4444-8444-000000010601', lt.day - n, 'Europe/Madrid', 'done',
       (lt.day - n + time '07:40') at time zone 'Europe/Madrid', gen_random_uuid()
  from (select (now() at time zone 'Europe/Madrid')::date as day) lt, generate_series(3, 6) n
on conflict do nothing;
delete from public.feedback f
 where f.client_id = '11111111-1111-4111-8111-000000000106' and f.created_at >= now() - interval '7 days';
insert into public.feedback (completion_id, client_id, mood, note, client_generated_id, created_at)
select c.id, c.client_id, 1, case when c.scheduled_for = lt.day - 3 then 'Me cuesta mucho esta semana.' end,
       gen_random_uuid(), c.completed_at
  from public.completions c, (select (now() at time zone 'Europe/Madrid')::date as day) lt
 where c.client_id = '11111111-1111-4111-8111-000000000106' and c.programme_item_id = '44444444-4444-4444-8444-000000010601'
   and c.scheduled_for between lt.day - 6 and lt.day - 3;

-- Voice notes in both formats (rows only: the audio files aren't seeded, so players show them as
-- unavailable locally). One heard, two not yet.
insert into public.voice_notes (client_id, feedback_id, storage_path, duration_sec, mime_type, heard_by_coach_at,
                                client_generated_id, created_at)
-- Each note goes with the latest feedback before it.
select client::uuid,
       (select f.id from public.feedback f
         where f.client_id = client::uuid and f.created_at <= now() - (days || ' days')::interval
         order by f.created_at desc limit 1),
       client || '/' || file, secs, mime, case when heard then now() - interval '2 days' end, gen_random_uuid(),
       now() - (days || ' days')::interval
from (values
  ('11111111-1111-4111-8111-000000000102', 'a1b2c3d4-0001-4000-8000-000000000001.m4a', 34, 'audio/mp4', true, 5),
  ('11111111-1111-4111-8111-000000000102', 'a1b2c3d4-0002-4000-8000-000000000002.webm', 52, 'audio/webm;codecs=opus', false, 1),
  ('11111111-1111-4111-8111-000000000104', 'a1b2c3d4-0003-4000-8000-000000000003.webm', 18, 'audio/webm;codecs=opus', false, 2)
) as v(client, file, secs, mime, heard, days);

-- Weekly reflections.
insert into public.reflections (client_id, week_start, mood, text, created_at, updated_at)
select r.client::uuid, wk.monday, r.mood, r.body, (wk.monday + 6)::timestamptz, (wk.monday + 6)::timestamptz
from (values
  ('11111111-1111-4111-8111-000000000101', 1, 4, 'Mornings are getting easier.'),
  ('11111111-1111-4111-8111-000000000101', 2, 2, 'Busy week, not much time.'),
  ('11111111-1111-4111-8111-000000000101', 3, 4, null),
  ('11111111-1111-4111-8111-000000000102', 1, 5, 'Me siento con más energía.'),
  ('11111111-1111-4111-8111-000000000102', 2, 4, 'Las caderas, mucho mejor.'),
  ('11111111-1111-4111-8111-000000000105', 1, 3, null)
) as r(client, w, mood, body)
cross join lateral (select (now() at time zone pr.timezone)::date as day from public.profiles pr where pr.id = r.client::uuid) lt
cross join lateral (select lt.day - (extract(isodow from lt.day)::int - 1) - 7 * r.w as monday) wk;

-- Weekly check-in questions (DECISIONS 2026-12-30), in each client's language: Ana's in English,
-- Lucía's in Spanish; and their answers over the last four weeks (the answer keeps the question's
-- words, copied in by the database).
insert into public.checkin_questions (coach_id, client_id, kind, prompt, low_label, high_label) values
  ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000101', 'scale',
   'How well did you sleep this week?', 'Poorly', 'Very well'),
  ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000101', 'scale',
   'How stressed did you feel?', 'Calm', 'Very stressed'),
  ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000101', 'text',
   'What got in the way of practising, if anything?', null, null),
  ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000102', 'scale',
   '¿Cómo has dormido esta semana?', 'Mal', 'Muy bien'),
  ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000102', 'scale',
   '¿Cuánta energía has tenido?', 'Muy poca', 'Mucha');
insert into public.checkin_answers (client_id, week_start, question_id, scale, answer, created_at, updated_at)
select q.client_id, wk.monday, q.id, a.scale, a.answer, (wk.monday + 6)::timestamptz, (wk.monday + 6)::timestamptz
from (values
  ('How well did you sleep this week?', 1, 4, null),
  ('How well did you sleep this week?', 2, 2, null),
  ('How well did you sleep this week?', 3, 3, null),
  ('How well did you sleep this week?', 4, 3, null),
  ('How stressed did you feel?', 1, 2, null),
  ('How stressed did you feel?', 2, 4, null),
  ('How stressed did you feel?', 3, 3, null),
  ('What got in the way of practising, if anything?', 1, null, 'Nothing much, mornings worked.'),
  ('What got in the way of practising, if anything?', 2, null, 'Late meetings three nights running.'),
  ('¿Cómo has dormido esta semana?', 1, 5, null),
  ('¿Cómo has dormido esta semana?', 2, 4, null),
  ('¿Cuánta energía has tenido?', 1, 4, null),
  ('¿Cuánta energía has tenido?', 2, 4, null)
) as a(prompt, w, scale, answer)
join public.checkin_questions q on q.prompt = a.prompt
cross join lateral (select (now() at time zone pr.timezone)::date as day from public.profiles pr where pr.id = q.client_id) lt
cross join lateral (select lt.day - (extract(isodow from lt.day)::int - 1) - 7 * a.w as monday) wk;

-- The coach's private notes (never read by the client), written over the past fortnight (the stamp
-- trigger would make them all now).
alter table public.coach_notes disable trigger coach_notes_stamp;
insert into public.coach_notes (coach_id, client_id, programme_id, body, created_at, updated_at)
select '11111111-1111-4111-8111-000000000001', n.client::uuid,
       (select p.id from public.programmes p where p.client_id = n.client::uuid
          and p.coach_id = '11111111-1111-4111-8111-000000000001' and p.status = 'active' limit 1), n.body,
       now() - n.ago::interval, now() - n.ago::interval
from (values
  ('11111111-1111-4111-8111-000000000101', 'Prefers mornings. Ask about the knee next session.', '13 days'),
  ('11111111-1111-4111-8111-000000000101', 'Busy fortnight at work; keep the evening practice optional.', '3 days'),
  ('11111111-1111-4111-8111-000000000102', 'Hip openers going well; try the longer flow from week 8.', '6 days')
) as n(client, body, ago);
alter table public.coach_notes enable trigger coach_notes_stamp;

-- Sessions: past and to come, by hand and through Calendly (fake addresses). Ana moved her
-- Calendly booking from tomorrow to Thursday's slot: the first is superseded by the second.
insert into public.sessions (id, coach_id, client_id, starts_at, ends_at, status, meeting_url, source,
                             calendly_event_uri, calendly_invitee_uri, rescheduled_from)
select s.id::uuid, '11111111-1111-4111-8111-000000000001', s.client::uuid, t.starts, t.starts + s.len::interval,
       s.status, s.url, s.source, s.event, s.invitee, s.prev::uuid
from (values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000101', '-14 days', '50 minutes', 'completed',
   'https://meet.example.test/ana', 'manual', null, null, null),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000101', '1 day', '50 minutes', 'superseded',
   'https://meet.example.test/ana', 'calendly', 'https://api.calendly.example.test/scheduled_events/seed-ana-1',
   'https://api.calendly.example.test/scheduled_events/seed-ana-1/invitees/seed-1', null),
  ('22222222-2222-4222-8222-000000000003', '11111111-1111-4111-8111-000000000101', '3 days', '50 minutes', 'scheduled',
   'https://meet.example.test/ana', 'calendly', 'https://api.calendly.example.test/scheduled_events/seed-ana-2',
   'https://api.calendly.example.test/scheduled_events/seed-ana-2/invitees/seed-2', '22222222-2222-4222-8222-000000000002'),
  ('22222222-2222-4222-8222-000000000004', '11111111-1111-4111-8111-000000000102', '-7 days', '50 minutes', 'cancelled',
   null, 'manual', null, null, null),
  ('22222222-2222-4222-8222-000000000005', '11111111-1111-4111-8111-000000000102', '-2 days', '50 minutes', 'scheduled',
   'https://meet.example.test/lucia', 'calendly', 'https://api.calendly.example.test/scheduled_events/seed-lucia-1',
   'https://api.calendly.example.test/scheduled_events/seed-lucia-1/invitees/seed-3', null),
  ('22222222-2222-4222-8222-000000000006', '11111111-1111-4111-8111-000000000103', '2 days', '20 minutes', 'scheduled',
   'https://meet.example.test/intro', 'manual', null, null, null),
  ('22222222-2222-4222-8222-000000000007', '11111111-1111-4111-8111-000000000104', '6 days', '50 minutes', 'scheduled',
   null, 'manual', null, null, null),
  ('22222222-2222-4222-8222-000000000008', '11111111-1111-4111-8111-000000000105', '-30 days', '50 minutes', 'completed',
   'https://meet.example.test/nuno', 'manual', null, null, null),
  ('22222222-2222-4222-8222-000000000009', '11111111-1111-4111-8111-000000000105', '10 days', '50 minutes', 'scheduled',
   'https://meet.example.test/nuno', 'manual', null, null, null)
) as s(id, client, at, len, status, url, source, event, invitee, prev)
cross join lateral (select date_trunc('hour', now()) + s.at::interval as starts) t;

-- The coach's private notes on two of them.
insert into public.session_notes (session_id, coach_id, client_id, body)
select s.id, s.coach_id, s.client_id, n.body from public.sessions s
join (values
  ('22222222-2222-4222-8222-000000000001'::uuid, 'Knee better. Moved strength to twice a week.'),
  ('22222222-2222-4222-8222-000000000008'::uuid, 'Ready to wind down: last block next month.')
) as n(id, body) on n.id = s.id;

-- ---------------------------------------------------------------------------------------------
-- Supplements (DECISIONS 2026-12-23): two in the coach's library, both in Ana's programme for the
-- last three weeks, taken most days (magnesium most nights; vitamin D with breakfast, missed now
-- and then, and taken this morning). Added last, so nothing above (feelings, the roster's story)
-- sees them; never due as practices, so no figure counts them.
insert into public.practices (id, coach_id, type, title_en, title_es, instructions_en, instructions_es, amount_en, amount_es, is_template)
values
  ('22222222-2222-4222-8222-0000000000f1', '11111111-1111-4111-8111-000000000001', 'supplement',
   'Magnesium glycinate', 'Glicinato de magnesio',
   'About an hour before bed, with a glass of water. It helps you wind down.',
   'Una hora antes de dormir, con un vaso de agua. Te ayuda a relajarte.', '200 mg', '200 mg', true),
  ('22222222-2222-4222-8222-0000000000f2', '11111111-1111-4111-8111-000000000001', 'supplement',
   'Vitamin D3', 'Vitamina D3',
   'With breakfast: it is better absorbed with a little fat.',
   'Con el desayuno: se absorbe mejor con algo de grasa.', '1000 IU', '1000 UI', true);

insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, amount_en, amount_es, sort_order,
                                    valid_from)
select i.id::uuid, '33333333-3333-4333-8333-000000000101', i.practice::uuid, 'daily', i.slot, i.amount_en, i.amount_es,
       i.sort, lt.day - 21
from (values
  ('44444444-4444-4444-8444-0000000101f1', '22222222-2222-4222-8222-0000000000f2', 'with_food', '1000 IU', '1000 UI', 1),
  ('44444444-4444-4444-8444-0000000101f2', '22222222-2222-4222-8222-0000000000f1', 'before_bed', '200 mg', '200 mg', 2)
) as i(id, practice, slot, amount_en, amount_es, sort)
cross join (select (now() at time zone 'Europe/London')::date as day) lt;

insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
select '11111111-1111-4111-8111-000000000101'::uuid, i.id, d.day, 'Europe/London', 'done',
       least(now(), (d.day + case when i.id = '44444444-4444-4444-8444-0000000101f1' then time '08:10' else time '22:00' end)
                    at time zone 'Europe/London'),
       gen_random_uuid()
  from public.programme_items i
  cross join (select (now() at time zone 'Europe/London')::date as day) lt
  cross join lateral (select g::date as day from generate_series(lt.day - 21, lt.day - 1, interval '1 day') g) d
 where i.id in ('44444444-4444-4444-8444-0000000101f1', '44444444-4444-4444-8444-0000000101f2')
   and (hashtext(i.id::text || d.day::text) & 2147483647) % 6 <> 0
union all
select '11111111-1111-4111-8111-000000000101'::uuid, '44444444-4444-4444-8444-0000000101f1'::uuid, lt.day, 'Europe/London', 'done',
       least(now(), (lt.day + time '08:10') at time zone 'Europe/London'), gen_random_uuid()
  from (select (now() at time zone 'Europe/London')::date as day) lt;
