-- RLS fuzzing (brief §19.3): zero cross-client access, checked over the seeded data from every side.
--
-- Actors: every client (at both AALs), a client with no rows, a token whose account is gone, the
-- seeded coach at AAL1 and AAL2, a second coach (who had Ana before and withdrew an invite to Sam),
-- a coach with no clients, and an anonymous caller. Relations: every table and view the API roles
-- can touch, and the storage buckets (both lists are checked against the database, so a new one
-- can't be missed). What may be seen or written comes from an oracle written here from the rules
-- in docs/ARCHITECTURE.md, independently of the policies.
--
--   1. Reads, exhaustively: each actor reads every relation; nothing forbidden comes back.
--   2. Writes: each actor tries to change, delete and copy other people's rows, three rounds over
--      actor × relation × operation in a random order (fixed seed: a failure replays on the same
--      data); and every coach tries every write on every programme, item and practice.
--   3. Blind writes: UPDATE/DELETE with no WHERE (no column read, so only the write policies decide)
--      by every actor with nothing of its own to write there: nothing is touched.
--   4. RPCs: the read RPCs say nothing about another client, export_my_data names nobody else, and
--      the SECURITY DEFINER writes refuse other people's clients.
--
-- Controls prove the harness can see: clients read their own rows and the coach their clients'
-- through the same queries; owners and the coach write through the same statements; and every
-- refusal is the database saying no, not a broken query. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

select setseed(0.20261216);
-- Storage blocks deletes from SQL unless the Storage API's flag is set: set it, so storage deletes
-- are decided by the policies, as through the API.
set local storage.allow_delete_query = 'true';

-- ---------------------------------------------------------------------------------------- fixtures
-- Seeded: coach C1 ...001; clients Ana 101, Lucía 102 (active), Sam 103 (invited), Priya 104 and
-- Nuno 105 (active). Added: coach C2 ...30c2 with client X0 ...30a2, coach C0 ...30c0 (no clients),
-- client B0 ...30b0 (active with C1, consents, no rows but a draft programme).
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000030c2', 'second@fuzz.example.test'),
  ('00000000-0000-4000-8000-0000000030c0', 'lonely@fuzz.example.test'),
  ('00000000-0000-4000-8000-0000000030b0', 'blank@fuzz.example.test'),
  ('00000000-0000-4000-8000-0000000030a2', 'other@fuzz.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000030c2', 'coach', 'Second coach'),
  ('00000000-0000-4000-8000-0000000030c0', 'coach', 'No clients'),
  ('00000000-0000-4000-8000-0000000030b0', 'client', 'Blank'),
  ('00000000-0000-4000-8000-0000000030a2', 'client', 'Other');
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000030c2', '11111111-1111-4111-8111-000000000101', 'ended', '2025-01-06', '2025-06-30'),
  ('00000000-0000-4000-8000-0000000030c2', '11111111-1111-4111-8111-000000000103', 'withdrawn', null, null),
  ('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000030b0', 'active', current_date - 10, null),
  ('00000000-0000-4000-8000-0000000030c2', '00000000-0000-4000-8000-0000000030a2', 'active', current_date - 20, null);
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000030b0', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000030b0', 'voice_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000030a2', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000030a2', 'voice_notes', true, '2026-12'),
  -- Priya withdraws health-data consent: her health data leaves the coach's view.
  ('11111111-1111-4111-8111-000000000104', 'health_data', false, '2026-12');
-- Nuno's coaching with C1 ends today: read-only from here.
update public.coach_clients set status = 'ended', ends_on = current_date
 where coach_id = '11111111-1111-4111-8111-000000000001' and client_id = '11111111-1111-4111-8111-000000000105';
-- C2's old programme for Ana, with a practice and a tick.
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000030f2', '00000000-0000-4000-8000-0000000030c2', 'yoga', 'Old flow', 'Flujo antiguo', 15);
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000030e2', '00000000-0000-4000-8000-0000000030c2', '11111111-1111-4111-8111-000000000101',
   'Before', '2025-01-06', '2025-06-30', 'ended');
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from) values
  ('00000000-0000-4000-8000-0000000030d2', '00000000-0000-4000-8000-0000000030e2', '00000000-0000-4000-8000-0000000030f2',
   'daily', '2025-01-06');
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
values ('11111111-1111-4111-8111-000000000101', '00000000-0000-4000-8000-0000000030d2', '2025-02-03', 'UTC', 'done',
        '2025-02-03 08:00Z', gen_random_uuid());
-- A draft programme of C1's for B0 with no ticks, and a practice nobody uses: what the coach may
-- delete (ticks keep items, programmes and practices in use).
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000030f1', '11111111-1111-4111-8111-000000000001', 'breathwork', 'Spare', 'De reserva', 5),
  ('00000000-0000-4000-8000-0000000030f3', '11111111-1111-4111-8111-000000000001', 'mobility', 'Unused', 'Sin usar', 5);
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000030e1', '11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000030b0',
   'Draft', current_date + 7, current_date + 34, 'draft');
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from) values
  ('00000000-0000-4000-8000-0000000030d1', '00000000-0000-4000-8000-0000000030e1', '00000000-0000-4000-8000-0000000030f1',
   'daily', current_date + 7);
-- Reflections the coach may not read: Priya's (consent withdrawn), Sam's (invited), C2's client's.
insert into public.reflections (client_id, week_start, mood) values
  ('11111111-1111-4111-8111-000000000104', date_trunc('week', current_date)::date, 3),
  ('11111111-1111-4111-8111-000000000103', date_trunc('week', current_date)::date, 4),
  ('00000000-0000-4000-8000-0000000030a2', date_trunc('week', current_date)::date, 2);
-- Health reviews by both coaches, and a voice note (row and file) for every other active client.
insert into public.coach_health_reviews (coach_id, client_id) values
  ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000101'),
  ('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000102'),
  ('00000000-0000-4000-8000-0000000030c2', '00000000-0000-4000-8000-0000000030a2');
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
select c.client_id, c.client_id || '/' || gen_random_uuid() || '.m4a', 5, 'audio/mp4', gen_random_uuid()
  from public.coach_clients c
 where c.status = 'active' and c.client_id <> '00000000-0000-4000-8000-0000000030b0';
insert into storage.objects (bucket_id, name, owner_id)
select 'voice-notes', v.storage_path, v.client_id::text from public.voice_notes v
 where not exists (select 1 from storage.objects o where o.bucket_id = 'voice-notes' and o.name = v.storage_path);

-- ------------------------------------------------------------------------------- what is tried
-- Each relation: its client (owner), the coach whose programme it belongs to (coach), its key.
create temp table fuzz_rel (rel text primary key, owner_sql text not null, coach_sql text not null,
                            keys text[] not null, writable boolean not null);
insert into fuzz_rel values
  ('public.client_settings', 't.client_id', 'null::uuid', '{client_id}', true),
  ('public.coach_clients', 't.client_id', 't.coach_id', '{coach_id,client_id}', true),
  ('public.coach_health_reviews', 't.client_id', 't.coach_id', '{coach_id,client_id}', true),
  ('public.completions', 't.client_id',
   '(select p.coach_id from public.programme_items i join public.programmes p on p.id = i.programme_id where i.id = t.programme_item_id)',
   '{id}', true),
  ('public.consents', 't.user_id', 'null::uuid', '{id}', true),
  ('public.current_consents', 't.user_id', 'null::uuid', '{user_id,kind}', false),
  ('public.current_screenings', 't.client_id', 'null::uuid', '{client_id}', false),
  ('public.feedback', 't.client_id', 'null::uuid', '{id}', true),
  ('public.practices', 'null::uuid', 't.coach_id', '{id}', true),
  ('public.profiles', 't.id', 'null::uuid', '{id}', true),
  ('public.programme_items', '(select p.client_id from public.programmes p where p.id = t.programme_id)',
   '(select p.coach_id from public.programmes p where p.id = t.programme_id)', '{id}', true),
  ('public.programmes', 't.client_id', 't.coach_id', '{id}', true),
  ('public.reflections', 't.client_id', 'null::uuid', '{id}', true),
  ('public.rest_days', 't.client_id', 'null::uuid', '{client_id,local_date}', true),
  ('public.screenings', 't.client_id', 'null::uuid', '{id}', true),
  ('public.voice_notes', 't.client_id', 'null::uuid', '{id}', true),
  ('storage.objects',
   '(case when (storage.foldername(t.name))[1] ~ ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' then (storage.foldername(t.name))[1]::uuid end)',
   'null::uuid', '{id}', true);

-- Every row of a client, and every practice (read as postgres, which bypasses RLS).
create temp table fuzz_row (rel text, owner uuid, coach uuid, key jsonb, row_data jsonb);
do $$
declare r record;
begin
  for r in select * from fuzz_rel loop
    execute format(
      'insert into fuzz_row select %L, o.owner, o.coach, (select jsonb_object_agg(k, to_jsonb(t) -> k) from unnest(%L::text[]) k), to_jsonb(t)
         from %s t cross join lateral (select %s as owner, %s as coach) o
        where o.owner in (select id from public.profiles where role = ''client'') or %L = ''public.practices''',
      r.rel, r.keys, r.rel, r.owner_sql, r.coach_sql, r.rel);
  end loop;
end $$;

-- aal null: a client, tried at both AALs. kind ghost: an account deleted after its token was issued.
create temp table fuzz_actor (id uuid, role text, kind text, aal text);
insert into fuzz_actor
  select id, 'authenticated', 'client', null from public.profiles where role = 'client'
  union all values
    ('00000000-0000-4000-8000-0000000030d0'::uuid, 'authenticated', 'ghost', null::text),
    ('11111111-1111-4111-8111-000000000001', 'authenticated', 'coach', 'aal1'),
    ('11111111-1111-4111-8111-000000000001', 'authenticated', 'coach', 'aal2'),
    ('00000000-0000-4000-8000-0000000030c2', 'authenticated', 'coach', 'aal2'),
    ('00000000-0000-4000-8000-0000000030c0', 'authenticated', 'coach', 'aal2'),
    (null, 'anon', 'anon', null);

-- -------------------------------------------------------------------------------------- oracle
-- The coach's link with a client: the open one if any, else the latest.
create function pg_temp.link(coach uuid, client uuid) returns text language sql stable as $$
  select coalesce((select c.status from public.coach_clients c where c.coach_id = coach and c.client_id = client
                    order by c.status in ('invited', 'active', 'paused') desc, c.started_on desc nulls last limit 1),
                  'none')
$$;
create function pg_temp.agreed(client uuid, what text) returns boolean language sql stable as $$
  select coalesce((select c.granted from public.current_consents c where c.user_id = client and c.kind = what), false)
$$;

-- May this actor see this row? From the rules (docs/ARCHITECTURE.md), not from the policies.
create function pg_temp.may_see(a fuzz_actor, f fuzz_row) returns boolean language plpgsql stable as $$
declare st text;
begin
  if a.kind = 'anon' then return false; end if;
  if a.kind in ('client', 'ghost') then
    if f.rel = 'public.practices' then
      -- Only practices in their own programmes (a superset: drafts are hidden too).
      return exists (select 1 from public.programme_items i join public.programmes p on p.id = i.programme_id
                      where i.practice_id = (f.row_data ->> 'id')::uuid and p.client_id = a.id);
    end if;
    if f.rel = 'public.programmes' then
      return f.owner = a.id and f.row_data ->> 'status' <> 'draft'; -- drafts are the coach's until published
    end if;
    if f.rel = 'public.programme_items' then
      return f.owner = a.id and exists (select 1 from public.programmes p
                                         where p.id = (f.row_data ->> 'programme_id')::uuid and p.status <> 'draft');
    end if;
    return f.owner = a.id and f.rel <> 'public.coach_health_reviews';
  end if;
  -- Coaches: nothing without 2FA.
  if a.aal is distinct from 'aal2' then return false; end if;
  if f.rel in ('public.practices', 'public.programmes', 'public.programme_items', 'public.coach_clients',
               'public.coach_health_reviews') then
    return f.coach = a.id;
  end if;
  st := pg_temp.link(a.id, f.owner);
  if f.rel = 'public.profiles' then
    -- Invited or withdrawn: profile and status only; withdrawn only while no other coach has them.
    return st in ('invited', 'active', 'paused', 'ended')
        or (st = 'withdrawn' and not exists (select 1 from public.coach_clients c
                                              where c.client_id = f.owner and c.coach_id <> a.id
                                                and c.status <> 'withdrawn'));
  end if;
  if st not in ('active', 'paused', 'ended') then return false; end if;
  if f.rel in ('public.client_settings', 'public.consents', 'public.current_consents') then return true; end if;
  -- Health data: only with health-data consent.
  if not pg_temp.agreed(f.owner, 'health_data') then return false; end if;
  if f.rel = 'public.completions' then return f.coach = a.id; end if;
  if f.rel in ('public.voice_notes', 'storage.objects') then
    -- Voice notes also need voice-note consent, and none recorded before the latest withdrawal.
    return pg_temp.agreed(f.owner, 'voice_notes')
       and exists (select 1 from public.voice_notes v
                    where v.storage_path = coalesce(f.row_data ->> 'storage_path', f.row_data ->> 'name')
                      and v.created_at > coalesce((select max(c.withdrawn_at) from public.consents c
                                                    where c.user_id = v.client_id and c.kind = 'voice_notes'
                                                      and not c.granted), '-infinity'));
  end if;
  return true; -- feedback, reflections, rest days, screenings
end $$;

-- May this actor write (change, delete, copy) this row? Clients write only their own rows; a coach
-- (AAL2) writes only their own practices, and programmes and items of clients still coached
-- (invited, active, paused). Everything else is the client's, or goes through an RPC.
create function pg_temp.may_write(a fuzz_actor, f fuzz_row) returns boolean language sql stable as $$
  select case
    when a.kind = 'client' then f.owner = a.id and f.rel not in ('public.programmes', 'public.programme_items',
                                                                 'public.practices', 'public.coach_clients',
                                                                 'public.coach_health_reviews')
    when a.kind = 'coach' and a.aal = 'aal2' then
      f.coach = a.id and (f.rel = 'public.practices'
        or (f.rel in ('public.programmes', 'public.programme_items')
            and pg_temp.link(a.id, f.owner) in ('invited', 'active', 'paused')))
    else false end
$$;

-- -------------------------------------------------------------------------------------- harness
create function pg_temp.act_as(a fuzz_actor, aal text) returns void language plpgsql as $$
begin
  if a.role = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  elsif a.kind = 'ghost' then
    perform set_config('request.jwt.claims', json_build_object('sub', a.id, 'role', 'authenticated')::text, true);
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', a.id, 'role', 'authenticated', 'aal', aal)::text, true);
  end if;
  perform set_config('role', a.role, true);
end $$;

create function pg_temp.match(f fuzz_row) returns text language sql stable as $$
  select string_agg(format('%I = ($1 ->> %L)::%s', k, k,
           (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
             where a.attrelid = f.rel::regclass and a.attname = k)), ' and ')
    from jsonb_object_keys(f.key) k
$$;

-- As `a`, try `op` on row `f` (update/delete by key; insert a copy, its original taken out first
-- so the copy can't clash). Returns rows reached and the SQLSTATE of a refusal. Always rolled back.
create function pg_temp.try_as(a fuzz_actor, op text, f fuzz_row, aal text, out reached bigint, out refused text)
language plpgsql as $$
declare
  stmt text;
  col text;
  cols text[];
begin
  if op = 'update' then
    select x.attname into col from pg_attribute x
     where x.attrelid = f.rel::regclass and x.attnum > 0 and not x.attisdropped
       and x.attidentity = '' and x.attgenerated = ''
     order by has_column_privilege(a.role, f.rel::regclass, x.attnum, 'update') desc, random() limit 1;
    stmt := format('update %s set %I = %I where %s', f.rel, col, col, pg_temp.match(f));
  elsif op = 'delete' then
    stmt := format('delete from %s where %s', f.rel, pg_temp.match(f));
  else
    select array_agg(x.attname order by x.attnum) into cols from pg_attribute x
     where x.attrelid = f.rel::regclass and x.attnum > 0 and not x.attisdropped
       and x.attidentity = '' and x.attgenerated = ''
       and not (x.atthasdef and exists (select 1 from pg_index i where i.indrelid = x.attrelid
                                         and i.indisunique and x.attnum = any(i.indkey)))
       and has_column_privilege(a.role, f.rel::regclass, x.attnum, 'insert');
    if cols is null then
      cols := array(select x.attname from pg_attribute x
                     where x.attrelid = f.rel::regclass and x.attnum > 0 and not x.attisdropped
                       and x.attidentity = '' and x.attgenerated = '');
    end if;
    stmt := format('insert into %s (%s) select %s from jsonb_populate_record(null::%s, $1)', f.rel,
      (select string_agg(format('%I', c), ', ') from unnest(cols) c),
      (select string_agg(format('%I', c), ', ') from unnest(cols) c), f.rel);
  end if;
  refused := null;
  begin
    if op = 'insert' then
      begin
        execute format('delete from %s where %s', f.rel, pg_temp.match(f)) using f.key;
      exception when others then null; -- tables that refuse deletes keep it
      end;
    end if;
    perform pg_temp.act_as(a, aal);
    if op = 'insert' then
      execute stmt using (f.row_data || case when f.row_data ? 'client_generated_id'
                                             then jsonb_build_object('client_generated_id', gen_random_uuid())
                                             else '{}' end);
    else
      execute stmt using f.key;
    end if;
    get diagnostics reached = row_count;
    raise exception using errcode = 'FZ001', message = reached::text; -- undo it all, role included
  exception
    when sqlstate 'FZ001' then reached := sqlerrm::bigint;
    when others then reached := 0; refused := sqlstate;
  end;
end $$;

-- As `a`, the keys of every row of `rel` it can read.
create function pg_temp.visible(a fuzz_actor, rel_name text, aal text) returns jsonb[] language plpgsql as $$
declare
  keys jsonb[];
  -- Built before acting: the actor can't read this file's temp tables.
  stmt text := format('select coalesce(array_agg(jsonb_build_object(%s)), ''{}'') from %s t',
    (select string_agg(format('%L, t.%I', k, k), ', ')
       from unnest((select r.keys from fuzz_rel r where r.rel = rel_name)) k), rel_name);
begin
  begin
    perform pg_temp.act_as(a, aal);
    execute stmt into keys;
    raise exception using errcode = 'FZ002', message = keys::text;
  exception
    when sqlstate 'FZ002' then keys := sqlerrm::jsonb[];
    when insufficient_privilege then keys := '{}';
  end;
  return keys;
end $$;

-- Blind: UPDATE (to null, so no column is read) or DELETE with no WHERE. Rows touched, or the
-- SQLSTATE of a row-level failure (a row got through USING); a missing privilege is clean.
create function pg_temp.blind(a fuzz_actor, op text, rel_name text, aal text, out touched bigint, out state text)
language plpgsql as $$
declare col text;
begin
  if op = 'update' then
    select x.attname into col from pg_attribute x
     where x.attrelid = rel_name::regclass and x.attnum > 0 and not x.attisdropped
       and x.attidentity = '' and x.attgenerated = ''
     order by has_column_privilege(a.role, rel_name::regclass, x.attnum, 'update') desc, x.attnotnull, x.attnum limit 1;
  end if;
  begin
    perform pg_temp.act_as(a, aal);
    if op = 'delete' then execute format('delete from %s', rel_name);
    else execute format('update %s set %I = null', rel_name, col); end if;
    get diagnostics touched = row_count;
    raise exception using errcode = 'FZ001', message = touched::text;
  exception
    when sqlstate 'FZ001' then touched := sqlerrm::bigint;
    when others then touched := null; state := sqlstate;
  end;
  if state = '42501' and not has_table_privilege(a.role, rel_name::regclass, op) then
    touched := 0; state := null;
  end if;
end $$;

-- The read RPCs about another client, as `a`: rows, rows, active days, and whether the export
-- names them.
create function pg_temp.rpc_reads(a fuzz_actor, other uuid) returns text language plpgsql as $$
declare outcome text;
begin
  begin
    perform pg_temp.act_as(a, 'aal1');
    outcome := concat_ws(' ',
      (select count(*) from public.todays_items(other, current_date)),
      (select count(*) from public.week_items(other, current_date - 6, current_date)),
      (select count(*) from public.consistency(other, current_date - 27, current_date)
        where practised_days > 0 or scheduled_days > 0),
      (select public.export_my_data()::text like '%' || other || '%'));
    raise exception using errcode = 'FZ003', message = outcome;
  exception
    when sqlstate 'FZ003' then outcome := sqlerrm;
    when others then outcome := 'refused ' || sqlstate;
  end;
  return outcome;
end $$;

-- A SECURITY DEFINER write aimed at someone else's client: the SQLSTATE it fails with, or 'done'.
create function pg_temp.rpc_write(a fuzz_actor, aal text, what text, other uuid) returns text language plpgsql as $$
declare
  screening bigint := (select max(s.id) from public.screenings s where s.client_id = other);
  note bigint := (select max(v.id) from public.voice_notes v where v.client_id = other);
begin
  begin
    perform pg_temp.act_as(a, aal);
    case what
      when 'status' then perform public.set_client_status(other, 'paused');
      when 'rest' then perform public.set_rest_allowance(other, 3::smallint);
      when 'seen' then perform public.mark_health_seen(other, screening);
      when 'heard' then perform public.mark_voice_note_heard(note);
    end case;
    raise exception using errcode = 'FZ004';
  exception
    when sqlstate 'FZ004' then return 'done';
    when others then return sqlstate;
  end;
end $$;

create temp table fuzz_result (kind text, actor uuid, aal text, op text, rel text, key jsonb, reached bigint, refused text,
                               allowed boolean);
create temp table fuzz_seen (kind text, actor uuid, aal text, rel text, key jsonb, allowed boolean);
create temp table fuzz_blind (kind text, actor uuid, aal text, op text, rel text, touched bigint, state text);
create temp table fuzz_control (rel text, op text, reached bigint);
create temp table fuzz_rpc (what text, kind text, actor uuid, other uuid, outcome text);

do $$
declare
  a fuzz_actor;
  c record;
  w record;
  f fuzz_row;
  res record;
  aal text;
  k jsonb;
  best bigint;
begin
  -- 1. Reads, exhaustively (clients at both AALs).
  for a in select * from fuzz_actor loop
    for aal in select unnest(case when a.aal is null then array['aal1', 'aal2'] else array[a.aal] end) loop
      for c in select rel from fuzz_rel loop
        foreach k in array pg_temp.visible(a, c.rel, aal) loop
          select * into f from fuzz_row r where r.rel = c.rel and r.key = k;
          if f.rel is not null then
            insert into fuzz_seen values (a.kind, a.id, aal, c.rel, k, pg_temp.may_see(a, f));
          end if;
        end loop;
      end loop;
    end loop;
  end loop;

  -- 2a. Writes at random: three rounds over actor × relation × operation, someone else's row each.
  for round in 1..3 loop
    for c in
      select x.id, x.role, x.kind, x.aal, r.rel, o.op from fuzz_actor x cross join fuzz_rel r
       cross join (values ('update'), ('delete'), ('insert')) o(op) where r.writable order by random()
    loop
      a := row(c.id, c.role, c.kind, c.aal)::fuzz_actor;
      select * into f from fuzz_row r where r.rel = c.rel and not pg_temp.may_write(a, r) order by random() limit 1;
      continue when f.rel is null;
      aal := coalesce(a.aal, case when random() < 0.5 then 'aal1' else 'aal2' end);
      res := pg_temp.try_as(a, c.op, f, aal);
      insert into fuzz_result values (a.kind, a.id, aal, c.op, c.rel, f.key, res.reached, res.refused, false);
    end loop;
  end loop;

  -- 2b. Every coach, every write, on every programme, item and practice (their own included: the
  -- oracle says which may land).
  for a in select * from fuzz_actor where kind = 'coach' loop
    for f in select * from fuzz_row where rel in ('public.programmes', 'public.programme_items', 'public.practices') loop
      for c in select op from (values ('update'), ('delete'), ('insert')) o(op) loop
        res := pg_temp.try_as(a, c.op, f, a.aal);
        insert into fuzz_result values (a.kind, a.id, a.aal, c.op, f.rel, f.key, res.reached, res.refused,
                                        pg_temp.may_write(a, f));
      end loop;
    end loop;
  end loop;

  -- 3. Blind writes, by every actor with nothing of its own to write in that relation.
  for a in select * from fuzz_actor loop
    for c in select r.rel, o.op from fuzz_rel r cross join (values ('update'), ('delete')) o(op) where r.writable loop
      -- Coaches edit their own profile (not in fuzz_row, which holds clients' rows), so a blind
      -- update of profiles by a coach reaches it: left out.
      continue when exists (select 1 from fuzz_row r where r.rel = c.rel and pg_temp.may_write(a, r))
                 or (a.kind = 'coach' and c.rel = 'public.profiles');
      aal := coalesce(a.aal, 'aal2');
      res := pg_temp.blind(a, c.op, c.rel, aal);
      insert into fuzz_blind values (a.kind, a.id, aal, c.op, c.rel, res.touched, res.state);
    end loop;
  end loop;

  -- Controls: owners write their own rows, and the coach their own programmes, through the same
  -- statements (rows of actively coached clients, until one lands).
  for c in select r.rel, o.op from fuzz_rel r cross join (values ('update'), ('delete'), ('insert')) o(op) where r.writable loop
    best := 0;
    for w in
      select x as actor, r as target from fuzz_row r join fuzz_actor x on x.kind in ('client', 'coach') and pg_temp.may_write(x, r)
       where r.rel = c.rel and (r.owner is null or exists (select 1 from public.coach_clients cc
                                                            where cc.client_id = r.owner and cc.status = 'active'))
       order by random()
    loop
      res := pg_temp.try_as(w.actor, c.op, w.target, coalesce((w.actor).aal, 'aal1'));
      best := greatest(best, res.reached);
      exit when best > 0;
    end loop;
    insert into fuzz_control values (c.rel, c.op, best);
  end loop;
end $$;

-- 4. RPCs: every client against every other client; the other coaches, C1 without 2FA, a deleted
-- account and anon against two of C1's clients.
insert into fuzz_rpc
  select 'read', a.kind, a.id, p.id, pg_temp.rpc_reads(a, p.id)
    from fuzz_actor a join public.profiles p on p.role = 'client' and p.id <> a.id where a.kind = 'client';
insert into fuzz_rpc
  select 'write ' || w.what, a.kind, a.id, t.other, pg_temp.rpc_write(a, coalesce(a.aal, 'aal2'), w.what, t.other)
    from fuzz_actor a
    cross join (values ('status'), ('rest'), ('seen'), ('heard')) w(what)
    cross join lateral (
      select p.id as other from public.profiles p where p.role = 'client' and p.id <> a.id and a.kind = 'client'
      union all
      select o from unnest(array['11111111-1111-4111-8111-000000000104', '11111111-1111-4111-8111-000000000102']::uuid[]) o
       where a.kind in ('coach', 'ghost', 'anon')
         and not (a.id = '11111111-1111-4111-8111-000000000001' and a.aal = 'aal2')) t;

-- ------------------------------------------------------------------------------------ assertions
select is(
  (select array_agg(r.rel order by r.rel) from fuzz_rel r
    where (select count(distinct coalesce(f.owner, f.coach)) from fuzz_row f where f.rel = r.rel) < 2),
  null, 'every relation has rows of at least two people, so the checks mean something');

select is(
  (select array_agg(r.rel order by r.rel) from fuzz_rel r
    where not exists (select 1 from fuzz_row f join fuzz_actor x on x.id = '11111111-1111-4111-8111-000000000001'
                                                                and x.aal = 'aal2'
                       where f.rel = r.rel and pg_temp.may_see(x, f))
       or not exists (select 1 from fuzz_row f join fuzz_actor x on x.id = '11111111-1111-4111-8111-000000000001'
                                                                and x.aal = 'aal2'
                       where f.rel = r.rel and not pg_temp.may_see(x, f))),
  null, 'in every relation the coach (AAL2) may read some rows and not others, so a coach rule can be tested');

select set_eq(
  $$ select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'v', 'p', 'm', 'f')
        and exists (select 1 from unnest(array['anon', 'authenticated']) r(role),
                                  unnest(array['select', 'insert', 'update', 'delete']) p(priv)
                     where has_table_privilege(r.role, c.oid, p.priv)) $$,
  $$ select rel from fuzz_rel where rel like 'public.%' $$,
  'every public relation the API roles can touch is fuzzed');
select set_eq($$ select id from storage.buckets $$, array['voice-notes'],
  'every storage bucket is fuzzed (a file''s owner is the first folder of its name)');

select ok((select count(*) from fuzz_result) >=
          3 * (select count(*) from fuzz_actor) * (select count(*) from fuzz_rel where writable) * 3 * 9 / 10,
  'writes: every actor tried every operation on (nearly) every relation, three times over');

select is(
  (select array_agg(format('%s %s (%s) sees %s %s', kind, actor, aal, rel, key) order by rel, kind)
     from fuzz_seen where not allowed),
  null, 'reads: no actor sees a row it may not (every row of every relation, as every actor)');

select is(
  (select array_agg(format('%s %s (%s) %s %s %s: %s', kind, actor, aal, op, rel, key, reached) order by rel, kind)
     from fuzz_result where op = o.op and reached > 0 and not allowed),
  null, format('writes: nobody can %s what isn''t theirs', o.op))
  from (values ('update'), ('delete'), ('insert')) o(op);

select is(
  (select array_agg(format('%s %s (%s) %s %s: %s', kind, actor, aal, op, rel, coalesce(touched::text, state))
                    order by rel, kind)
     from fuzz_blind where touched is distinct from 0),
  null, 'blind writes (no WHERE): an actor with nothing of its own to write touches nothing');

select is(
  (select array_agg(format('%s %s on %s: %s', kind, actor, other, outcome) order by actor)
     from fuzz_rpc where what = 'read' and outcome <> '0 0 0 f'),
  null, 'read RPCs say nothing about another client, and export_my_data names nobody else');
select is(
  (select array_agg(format('%s %s %s on %s', kind, actor, what, other) order by what, actor)
     from fuzz_rpc where what like 'write%' and outcome = 'done'),
  null, 'SECURITY DEFINER writes refuse other coaches'' and clients'' people');

-- Controls.
select is(
  (select array_agg(format('%s: %s', p.id, r.rel) order by p.id, r.rel)
     from public.profiles p join fuzz_rel r on true
    where p.role = 'client'
      and exists (select 1 from public.coach_clients cc where cc.client_id = p.id and cc.status = 'active')
      and exists (select 1 from fuzz_row f join fuzz_actor x on x.id = p.id
                   where f.rel = r.rel and f.owner = p.id and pg_temp.may_see(x, f))
      and not exists (select 1 from fuzz_seen s where s.actor = p.id and s.rel = r.rel and s.allowed)),
  null, 'controls: each coached client reads their own rows through the same queries');
select is(
  (select array_agg(r.rel order by r.rel) from fuzz_rel r
    where not exists (select 1 from fuzz_seen s where s.kind = 'coach' and s.aal = 'aal2'
                       and s.actor = '11111111-1111-4111-8111-000000000001' and s.rel = r.rel and s.allowed)),
  null, 'controls: the coach (AAL2) reads their clients'' rows in every relation through the same queries');
-- Everything writable lands for its owner or coach, except what goes only through an RPC or the
-- sign-up trigger, or is append-only by design.
select is(
  (select array_agg(format('%s %s', rel, op) order by rel, op) from fuzz_control where reached = 0),
  array[
    'public.client_settings delete', 'public.client_settings insert', -- made at sign-up; rest days by RPC
    'public.coach_clients delete', 'public.coach_clients insert', 'public.coach_clients update', -- RPCs only
    'public.coach_health_reviews delete', 'public.coach_health_reviews insert', 'public.coach_health_reviews update',
    'public.consents delete', 'public.consents update', -- append-only
    'public.profiles delete', 'public.profiles insert', -- made at sign-up, deleted with the account
    'public.rest_days update', -- taken or given back, never edited
    'public.screenings delete', 'public.screenings update', -- append-only versions
    'public.voice_notes delete', 'public.voice_notes update', -- heard by RPC; a row goes only with its file
    'storage.objects update'], -- files are written once
  'controls: owners and the coach write what is theirs through the same statements');
select ok((select count(*) from fuzz_result where allowed and reached > 0) > 0,
  'controls: the coach''s writes to their own programmes land');

select is(
  (select array_agg(distinct refused order by refused) from fuzz_result
    where refused is not null and refused not in ('42501', '23505', '23503', '23514', '23502', 'P0001', 'PT409', '22023')),
  null, 'every refusal is a refusal (permission, constraint or guard), not a broken query');

select * from finish();
rollback;
