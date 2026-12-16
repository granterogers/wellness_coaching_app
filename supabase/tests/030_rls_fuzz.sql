-- RLS fuzzing (brief §19.3): random actor × table × operation checks over the seeded data, asserting
-- zero cross-client access. Every client (at a random AAL), the seeded coach without 2FA (AAL1), a
-- coach with no clients (AAL2) and an anonymous caller each try to read, change, delete and copy
-- other clients' rows in every client-owned table and the voice-notes bucket, three times over in a
-- random order (fixed seed, so a failure replays). Nothing may come back or change. Controls prove
-- the harness can see: each client reads their own rows through the same queries, and every
-- refusal is a refusal (no SQL mistakes passing as "denied"). Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

select setseed(0.20261216);

-- A coach with no clients, health reviews for two clients, and a voice note (row and file) for
-- every active client.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000030c9', 'lonely@fuzz.example.test');
insert into public.profiles (id, role, full_name) values ('00000000-0000-4000-8000-0000000030c9', 'coach', 'No clients');
insert into public.coach_health_reviews (coach_id, client_id)
select cc.coach_id, cc.client_id from public.coach_clients cc where cc.status = 'active'
 order by cc.client_id limit 2;
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
select c.id, c.id || '/' || gen_random_uuid() || '.m4a', 5, 'audio/mp4', gen_random_uuid()
  from public.profiles c where c.role = 'client'
   and exists (select 1 from public.coach_clients cc where cc.client_id = c.id and cc.status = 'active');
insert into storage.objects (bucket_id, name, owner_id)
select 'voice-notes', v.storage_path, v.client_id::text from public.voice_notes v
 where not exists (select 1 from storage.objects o where o.bucket_id = 'voice-notes' and o.name = v.storage_path);

-- What is tried: each relation, how to find a row's client, and its key.
create temp table fuzz_rel (rel text primary key, owner_sql text not null, keys text[] not null, writable boolean not null);
insert into fuzz_rel values
  ('public.client_settings', 't.client_id', '{client_id}', true),
  ('public.coach_clients', 't.client_id', '{coach_id,client_id}', true),
  ('public.coach_health_reviews', 't.client_id', '{coach_id,client_id}', true),
  ('public.completions', 't.client_id', '{id}', true),
  ('public.consents', 't.user_id', '{id}', true),
  ('public.current_consents', 't.user_id', '{user_id,kind}', false),
  ('public.current_screenings', 't.client_id', '{client_id}', false),
  ('public.feedback', 't.client_id', '{id}', true),
  ('public.profiles', 't.id', '{id}', true),
  ('public.programme_items', '(select p.client_id from public.programmes p where p.id = t.programme_id)', '{id}', true),
  ('public.programmes', 't.client_id', '{id}', true),
  ('public.reflections', 't.client_id', '{id}', true),
  ('public.rest_days', 't.client_id', '{client_id,local_date}', true),
  ('public.screenings', 't.client_id', '{id}', true),
  ('public.voice_notes', 't.client_id', '{id}', true),
  ('storage.objects', '(case when t.bucket_id = ''voice-notes'' then app.voice_note_owner(t.name) end)', '{id}', true);

-- Every client-owned row (read as postgres, which bypasses RLS).
create temp table fuzz_row (rel text, owner uuid, key jsonb, row_data jsonb);
do $$
declare r record;
begin
  for r in select * from fuzz_rel loop
    execute format(
      'insert into fuzz_row select %L, o.owner, (select jsonb_object_agg(k, to_jsonb(t) -> k) from unnest(%L::text[]) k), to_jsonb(t)
         from %s t cross join lateral (select %s as owner) o
        where o.owner in (select id from public.profiles where role = ''client'')',
      r.rel, r.keys, r.rel, r.owner_sql);
  end loop;
end $$;

create temp table fuzz_actor (id uuid, role text, kind text);
insert into fuzz_actor
  select id, 'authenticated', 'client' from public.profiles where role = 'client'
  union all select (select coach_id from public.coach_clients limit 1), 'authenticated', 'coach_aal1'
  union all select '00000000-0000-4000-8000-0000000030c9', 'authenticated', 'coach_unlinked'
  union all select null, 'anon', 'anon';

-- One check: as `actor`, try `op` on `target`. Returns how many of the target's rows it reached
-- (read, changed, deleted or inserted) and the SQLSTATE if it was refused. Writes always roll back.
create function pg_temp.try_as(actor fuzz_actor, op text, target fuzz_row, aal text, out reached bigint, out refused text)
language plpgsql as $$
declare
  stmt text;
  match text;
  cols text[];
  col text;
begin
  select string_agg(format('%I = ($1 ->> %L)::%s', k, k,
           (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
             where a.attrelid = target.rel::regclass and a.attname = k)), ' and ')
    into match from jsonb_object_keys(target.key) k;
  if op = 'select' then
    stmt := format('select count(*) from %s where %s', target.rel, match);
  elsif op = 'update' then
    -- A column this role may change, if any (else any plain column: refused by grants).
    select a.attname into col from pg_attribute a
     where a.attrelid = target.rel::regclass and a.attnum > 0 and not a.attisdropped
       and a.attidentity = '' and a.attgenerated = ''
     order by has_column_privilege(actor.role, target.rel::regclass, a.attnum, 'update') desc, random()
     limit 1;
    stmt := format('update %s set %I = %I where %s', target.rel, col, col, match);
  elsif op = 'delete' then
    stmt := format('delete from %s where %s', target.rel, match);
  else
    -- A copy of the row with the columns this role may set, leaving generated keys to their
    -- defaults (the original is taken out first, below, so the copy can't clash with it).
    select array_agg(a.attname order by a.attnum) into cols from pg_attribute a
     where a.attrelid = target.rel::regclass and a.attnum > 0 and not a.attisdropped
       and a.attidentity = '' and a.attgenerated = ''
       and not (a.atthasdef and exists (select 1 from pg_index i where i.indrelid = a.attrelid
                                         and i.indisunique and a.attnum = any(i.indkey)))
       and has_column_privilege(actor.role, target.rel::regclass, a.attnum, 'insert');
    if cols is null then
      cols := array(select a.attname from pg_attribute a
                     where a.attrelid = target.rel::regclass and a.attnum > 0 and not a.attisdropped
                       and a.attidentity = '' and a.attgenerated = '');
    end if;
    stmt := format('insert into %s (%s) select %s from jsonb_populate_record(null::%s, $1)',
      target.rel,
      (select string_agg(format('%I', c), ', ') from unnest(cols) c),
      (select string_agg(format('%I', c), ', ') from unnest(cols) c), target.rel);
  end if;

  refused := null;
  begin
    if op = 'insert' then
      -- As postgres, inside this block (so it's undone): the original goes, so a copy that got in
      -- would land rather than clash. Tables that refuse deletes keep it.
      begin
        execute format('delete from %s where %s', target.rel, match) using target.key;
      exception when others then null;
      end;
    end if;
    if actor.role = 'anon' then
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    else
      perform set_config('request.jwt.claims',
        json_build_object('sub', actor.id, 'role', 'authenticated', 'aal', aal)::text, true);
    end if;
    perform set_config('role', actor.role, true);
    if op = 'select' then
      execute stmt into reached using target.key;
    elsif op = 'insert' then
      execute stmt using (target.row_data
        || case when target.row_data ? 'client_generated_id'
                then jsonb_build_object('client_generated_id', gen_random_uuid()) else '{}' end);
      get diagnostics reached = row_count;
    else
      execute stmt using target.key;
      get diagnostics reached = row_count;
    end if;
    -- Undo whatever happened (and the role switch) by failing the block on purpose.
    raise exception using errcode = 'FZ001', message = reached::text;
  exception
    when sqlstate 'FZ001' then reached := sqlerrm::bigint;
    when others then reached := 0; refused := sqlstate;
  end;
end $$;

create temp table fuzz_result (round int, actor_kind text, actor uuid, aal text, op text, rel text, owner uuid,
                               reached bigint, refused text);
create temp table fuzz_own (actor uuid, rel text, reached bigint, refused text);

do $$
declare
  a fuzz_actor;
  c record;
  rel_name text;
  op text;
  t fuzz_row;
  res record;
  aal text;
  best bigint;
  why text;
begin
  for round in 1..3 loop
    for c in
      select x.id, x.role, x.kind, r.rel, o.op from fuzz_actor x cross join fuzz_rel r
       cross join (values ('select'), ('update'), ('delete'), ('insert')) o(op)
       order by random()
    loop
      a := row(c.id, c.role, c.kind)::fuzz_actor;
      rel_name := c.rel;
      op := c.op;
      if (rel_name in ('public.current_consents', 'public.current_screenings')) and op <> 'select' then
        continue;
      end if;
      -- Someone else's row: for a client, another client's; for the others, any client's.
      select * into t from fuzz_row f where f.rel = rel_name and f.owner is distinct from a.id
       order by random() limit 1;
      continue when t.rel is null;
      aal := case when a.kind = 'coach_aal1' then 'aal1' when a.kind = 'coach_unlinked' then 'aal2'
                  when random() < 0.5 then 'aal1' else 'aal2' end;
      res := pg_temp.try_as(a, op, t, aal);
      insert into fuzz_result values (round, a.kind, a.id, aal, op, rel_name, t.owner, res.reached, res.refused);
    end loop;
  end loop;

  -- Controls: each actively coached client reads their own rows in every relation they have rows
  -- in (some of them: a draft programme, say, isn't theirs to see yet; an invited client sees
  -- less by design).
  for a in select x.* from fuzz_actor x where x.kind = 'client'
             and exists (select 1 from public.coach_clients cc where cc.client_id = x.id and cc.status = 'active') loop
    for rel_name in select distinct f.rel from fuzz_row f where f.owner = a.id loop
      best := 0;
      why := null;
      for t in select * from fuzz_row f where f.owner = a.id and f.rel = rel_name order by random() limit 10 loop
        res := pg_temp.try_as(a, 'select', t, 'aal1');
        best := greatest(best, res.reached);
        why := coalesce(why, res.refused);
      end loop;
      insert into fuzz_own values (a.id, rel_name, best, why);
    end loop;
  end loop;
end $$;

-- The data is rich enough to mean something: every relation has rows of at least two clients.
select ok((select count(distinct owner) from fuzz_row where rel = r.rel) >= 2,
          format('%s has rows of at least two clients', r.rel))
  from fuzz_rel r order by r.rel;

select ok((select count(*) from fuzz_result) = 3 * (select count(*) from fuzz_actor) * (14 * 4 + 2),
  'every actor tried every operation on every table, three times over');

-- Zero cross-client access, per operation.
select is(
  (select array_agg(format('%s (%s, %s) %s %s of %s', actor_kind, actor, aal, op, rel, owner) order by rel)
     from fuzz_result where op = o.op and reached > 0),
  null, format('%s: nobody reaches another client''s rows', o.op))
  from (values ('select'), ('update'), ('delete'), ('insert')) o(op);

-- Controls: the same queries do see a client's own rows (only the coach's review table is hidden).
select is(
  (select array_agg(format('%s: %s', actor, rel) order by actor, rel)
     from fuzz_own where reached = 0 and rel <> 'public.coach_health_reviews'),
  null, 'controls: each coached client reads their own rows through the same queries');
select is(
  (select count(*) from fuzz_own where rel = 'public.coach_health_reviews' and reached > 0), 0::bigint,
  'controls: clients never see the coach''s health reviews, even their own');

-- Every refusal is the database saying no, never a mistake in a generated query.
select is(
  (select array_agg(distinct refused order by refused) from fuzz_result
    where refused is not null and refused not in ('42501', '23505', '23503', '23514', '23502', 'P0001', 'PT409', '22023')),
  null, 'every refusal is a refusal (permission, constraint or guard), not a broken query');

select * from finish();
rollback;
