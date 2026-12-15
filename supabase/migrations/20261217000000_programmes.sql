-- Phase 4: the coach's practice library, client programmes, their versioned items, and the
-- client's completions (brief §6, §8, §10).
--
-- Same write model as Phase 3: RLS decides which rows, column GRANTs decide which columns, and
-- triggers hold the rules a policy cannot express for every API role. Withdrawing health-data
-- consent hides completions from the coach and pauses logging; programmes and practices are the
-- coach's own content and stay visible to the coach.

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------

create table public.practices (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.profiles (id) on delete cascade,
  type text not null
    check (type in ('yoga', 'meditation', 'breathwork', 'mantra', 'mobility', 'stretching', 'strength')),
  title_en text not null check (char_length(title_en) between 1 and 120),
  title_es text not null check (char_length(title_es) between 1 and 120),
  instructions_en text not null default '' check (char_length(instructions_en) <= 4000),
  instructions_es text not null default '' check (char_length(instructions_es) <= 4000),
  duration_min smallint not null check (duration_min between 1 and 240),
  -- Shown as a link the client opens, so only https.
  media_url text check (media_url is null or (char_length(media_url) <= 500 and media_url ~ '^https://[^\s]+$')),
  is_template boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create index practices_coach_id_idx on public.practices (coach_id);
comment on table public.practices is 'The coach''s practice library. Archived, not deleted, once a programme uses one.';

create table public.programmes (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.profiles (id) on delete cascade,
  client_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  starts_on date not null,
  ends_on date not null,
  -- draft: the coach is still writing it and the client sees nothing; active: on Today; ended:
  -- history. draft → active → ended, and only drafts are deleted.
  status text not null default 'draft' check (status in ('draft', 'active', 'ended')),
  created_at timestamptz not null default now(),
  check (coach_id <> client_id),
  check (ends_on >= starts_on and ends_on <= starts_on + 366)
);
create index programmes_coach_id_idx on public.programmes (coach_id);
-- One programme on Today at a time.
create unique index programmes_one_active on public.programmes (client_id) where status = 'active';
comment on table public.programmes is 'A client''s programme. Written by the coach while the link is open.';

create table public.programme_items (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references public.programmes (id) on delete cascade,
  -- A practice in use can't be deleted on its own (archive it instead).
  practice_id uuid not null references public.practices (id),
  cadence text not null check (cadence in ('daily', 'weekdays', 'specific_days', 'times_per_week')),
  -- ISO weekdays, Monday = 1.
  days_of_week smallint[],
  times_per_week smallint check (times_per_week between 1 and 7),
  time_of_day text not null default 'anytime' check (time_of_day in ('morning', 'afternoon', 'evening', 'anytime')),
  sort_order integer not null default 0,
  -- The item applies from valid_from up to, not including, valid_to (null: open-ended). A new
  -- version starts on the day the old one stops: old.valid_to = new.valid_from.
  valid_from date not null,
  valid_to date,
  created_at timestamptz not null default now(),
  check (valid_to is null or valid_to > valid_from),
  check ((cadence = 'specific_days') = (days_of_week is not null)),
  check ((cadence = 'times_per_week') = (times_per_week is not null)),
  check (days_of_week is null or (cardinality(days_of_week) between 1 and 7
         and days_of_week <@ '{1,2,3,4,5,6,7}'::smallint[] and array_position(days_of_week, null) is null))
);
create index programme_items_programme_id_idx on public.programme_items (programme_id);
create index programme_items_practice_id_idx on public.programme_items (practice_id);
comment on table public.programme_items is
  'A practice in a programme. Once started, only end-dated (valid_to) or reordered; changes are new rows.';

create table public.completions (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.profiles (id) on delete cascade,
  programme_item_id uuid not null references public.programme_items (id),
  -- The client's local date the practice was for, and the zone that date was read in.
  scheduled_for date not null,
  tz text not null,
  status text not null check (status in ('done', 'partial')),
  -- When the client ticked it, which an offline replay can send later.
  completed_at timestamptz not null default now(),
  client_generated_id uuid not null,
  unique (client_id, client_generated_id),
  unique (client_id, programme_item_id, scheduled_for)
);
create index completions_programme_item_id_idx on public.completions (programme_item_id);
comment on table public.completions is 'Ticks. Written through record_completion (idempotent); undo deletes.';

-- ---------------------------------------------------------------------------------------------
-- Policy helpers (SECURITY DEFINER, each checks the caller's identity inside)
-- ---------------------------------------------------------------------------------------------

-- The calling client's link status with a coach, or null.
create function app.my_link_status(coach uuid) returns text
language sql stable security definer
set search_path = ''
as $$
  select cc.status from public.coach_clients cc
   where cc.client_id = (select auth.uid()) and cc.coach_id = my_link_status.coach
$$;
comment on function app.my_link_status(uuid) is 'rpc: policy helper (calling client''s link to a coach)';

-- The calling coach (AAL2) may change this programme and its items: it is theirs, it hasn't ended,
-- and the link is open (invited, active or paused). Ended clients are read-only.
create function app.coach_writes_programme(programme uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.programmes p
     where p.id = coach_writes_programme.programme and p.coach_id = (select auth.uid())
       and p.status <> 'ended' and app.coach_link_status(p.client_id) in ('invited', 'active', 'paused'))
$$;
comment on function app.coach_writes_programme(uuid) is 'rpc: policy helper (coach may edit a programme)';

-- The programme belongs to the calling coach (AAL2).
create function app.coach_owns_programme(programme uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select app.is_coach() and exists (
    select 1 from public.programmes p
     where p.id = coach_owns_programme.programme and p.coach_id = (select auth.uid()))
$$;
comment on function app.coach_owns_programme(uuid) is 'rpc: policy helper (coach''s own programme)';

-- The calling client can see this programme: theirs, not a draft, and from a coach they are or
-- were linked to (a withdrawn invite shows nothing, as everywhere else).
create function app.client_sees_programme(programme uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.programmes p
     where p.id = client_sees_programme.programme and p.client_id = (select auth.uid())
       and p.status <> 'draft' and app.my_link_status(p.coach_id) in ('invited', 'active', 'paused', 'ended'))
$$;
comment on function app.client_sees_programme(uuid) is 'rpc: policy helper (client may read a programme)';

revoke all on function app.my_link_status(uuid), app.coach_writes_programme(uuid),
  app.coach_owns_programme(uuid), app.client_sees_programme(uuid) from public;
grant execute on function app.my_link_status(uuid), app.coach_writes_programme(uuid),
  app.coach_owns_programme(uuid), app.client_sees_programme(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Triggers. API roles (authenticated, service_role) follow the lifecycle; migrations, seed and
-- tests run as the owner and may set up any state the constraints allow. Cascades from account
-- deletion run as the table owner. The guards run as the caller (SECURITY INVOKER), so
-- current_user names the API role and a guard only ever reads what its caller could read: no
-- error can tell a coach about ticks that withdrawn consent hides. When the caller's write would
-- be refused by RLS anyway, a guard steps aside first, so its messages never describe rows the
-- caller can't see.
-- ---------------------------------------------------------------------------------------------

-- "Today" for the locks below is the latest date anywhere on earth (UTC+14), because a tick is
-- accepted for any day that has started in the zone the device sends: a lock read from the
-- profile's zone could let a coach rewrite, or learn about, a tick made from a zone further ahead.
-- POSIX sign: Etc/GMT-14 is UTC+14.
create function app.latest_today() returns date
language sql stable
set search_path = ''
as $$ select (now() at time zone 'Etc/GMT-14')::date $$;
grant execute on function app.latest_today() to authenticated, service_role;

-- A practice and a programme are always the coach's, and a programme is for a client.
create function app.check_coach_and_client() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated' and new.coach_id is distinct from (select auth.uid()) then
    return new; -- RLS refuses it.
  end if;
  if not exists (select 1 from public.profiles where id = new.coach_id and role = 'coach') then
    raise exception 'only a coach owns practices and programmes' using errcode = '23514';
  end if;
  -- Nested: PL/pgSQL resolves new.client_id even when the first test is false.
  if tg_table_name = 'programmes' then
    if current_user = 'authenticated'
       and coalesce(app.coach_link_status(new.client_id) not in ('invited', 'active', 'paused'), true) then
      return new; -- RLS refuses it.
    end if;
    if not exists (select 1 from public.profiles where id = new.client_id and role = 'client') then
      raise exception 'a programme is for a client' using errcode = '23514';
    end if;
  end if;
  return new;
end
$$;
create trigger practices_check_coach before insert or update of coach_id on public.practices
  for each row execute function app.check_coach_and_client();
create trigger programmes_check_people before insert or update of coach_id, client_id on public.programmes
  for each row execute function app.check_coach_and_client();

-- A practice stays with its coach. Once a started programme uses it, its type and duration are
-- fixed (they feed the coach's figures); titles, instructions and media can still be corrected.
create function app.practices_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.coach_id <> old.coach_id then
    raise exception 'a practice stays with its coach' using errcode = '23514';
  end if;
  if current_user in ('authenticated', 'service_role')
     and (new.type, new.duration_min) is distinct from (old.type, old.duration_min)
     and exists (select 1 from public.programme_items i join public.programmes p on p.id = i.programme_id
                  where i.practice_id = old.id and p.status <> 'draft') then
    raise exception 'this practice is in use: add a new practice for a different type or length'
      using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger practices_guard before update on public.practices
  for each row execute function app.practices_guard();

-- draft → active → ended. Only drafts are deleted; an ended programme doesn't change; once an
-- active programme has started, its start date stays and its end can't move into the past.
create function app.programmes_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  api boolean := current_user in ('authenticated', 'service_role');
  today date;
begin
  if tg_op = 'INSERT' then
    if api and new.status = 'ended' then
      raise exception 'a programme starts as a draft or active' using errcode = '23514';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if api and old.status <> 'draft' then
      raise exception 'a programme that started is ended, not deleted' using errcode = '42501';
    end if;
    return old;
  end if;
  if new.coach_id <> old.coach_id or new.client_id <> old.client_id then
    raise exception 'a programme cannot be re-pointed' using errcode = '23514';
  end if;
  if not api then
    return new;
  end if;
  if old.status = 'ended' and row(new.*) is distinct from row(old.*) then
    raise exception 'an ended programme does not change' using errcode = '23514';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'draft' and new.status = 'active') or (old.status = 'active' and new.status = 'ended')) then
    raise exception 'programme cannot go from % to %', old.status, new.status using errcode = '23514';
  end if;
  if old.status = 'active' then
    today := app.latest_today();
    if old.starts_on <= today and new.starts_on <> old.starts_on then
      raise exception 'a started programme keeps its start date' using errcode = '23514';
    end if;
    if new.ends_on <> old.ends_on and new.ends_on < today then
      raise exception 'a programme can''t end before today' using errcode = '23514';
    end if;
  end if;
  return new;
end
$$;
create trigger programmes_guard before insert or update or delete on public.programmes
  for each row execute function app.programmes_guard();

-- Items: the practice is the programme coach's own and not archived when chosen, and an item
-- never moves to another programme. Versioning (brief §6) is by date, never by reading ticks: once
-- an item in a live programme has started (valid_from on or before app.latest_today()), only
-- valid_to and sort_order change, valid_to only to a day after today (so today's ticks stay inside
-- it), an ended version doesn't change, and the item is end-dated rather than deleted. A change
-- is a new version from tomorrow: old.valid_to = new.valid_from.
create function app.programme_items_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  api boolean := current_user in ('authenticated', 'service_role');
  item public.programme_items := case when tg_op = 'DELETE' then old else new end;
  today date;
begin
  if current_user = 'authenticated' and not app.coach_writes_programme(item.programme_id) then
    return case when tg_op = 'DELETE' then old else new end; -- RLS refuses it.
  end if;
  if tg_op = 'UPDATE' and new.programme_id <> old.programme_id then
    raise exception 'an item stays in its programme' using errcode = '23514';
  end if;
  if tg_op <> 'DELETE' and (tg_op = 'INSERT' or new.practice_id <> old.practice_id) then
    if not exists (
      select 1 from public.practices pr join public.programmes p on p.coach_id = pr.coach_id
       where pr.id = new.practice_id and p.id = new.programme_id and pr.archived_at is null) then
      raise exception 'choose one of the coach''s own current practices' using errcode = '23514';
    end if;
  end if;
  if not api or tg_op = 'INSERT'
     or not exists (select 1 from public.programmes p where p.id = old.programme_id and p.status <> 'draft') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  today := app.latest_today();
  if old.valid_from > today then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    raise exception 'a started item is end-dated, not deleted' using errcode = '23514';
  end if;
  if (new.practice_id, new.cadence, new.days_of_week, new.times_per_week, new.time_of_day, new.valid_from)
     is distinct from
     (old.practice_id, old.cadence, old.days_of_week, old.times_per_week, old.time_of_day, old.valid_from) then
    raise exception 'a started item doesn''t change: end-date it and add a new version' using errcode = '23514';
  end if;
  if new.valid_to is distinct from old.valid_to then
    if old.valid_to is not null and old.valid_to <= today then
      raise exception 'an ended version doesn''t change' using errcode = '23514';
    end if;
    if new.valid_to is null or new.valid_to <= today then
      raise exception 'valid_to cannot be before today' using errcode = '23514';
    end if;
  end if;
  return new;
end
$$;
create trigger programme_items_guard before insert or update or delete on public.programme_items
  for each row execute function app.programme_items_guard();

-- Completions: the item is in the client's own active programme, from a coach they're linked to
-- now, and applies on that date; the zone is real; an API caller can't tick a day that hasn't
-- started where they are, or record a time in the future or long before that day. Identity
-- columns never change, and done never goes back to partial (a late replay of a partial tick
-- leaves done as it is).
create function app.completions_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  api boolean := current_user in ('authenticated', 'service_role');
begin
  if tg_op = 'UPDATE' then
    if (new.client_id, new.programme_item_id, new.scheduled_for, new.tz, new.client_generated_id)
       is distinct from (old.client_id, old.programme_item_id, old.scheduled_for, old.tz, old.client_generated_id) then
      raise exception 'only a completion''s status and time change' using errcode = '23514';
    end if;
    if old.status = 'done' then
      new.status := 'done';
      new.completed_at := old.completed_at;
    end if;
  else
    if not app.is_valid_timezone(new.tz) then
      raise exception 'unknown time zone' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.programme_items i join public.programmes p on p.id = i.programme_id
       where i.id = new.programme_item_id and p.client_id = new.client_id
         and (not api or (p.status = 'active' and exists (
               select 1 from public.coach_clients cc
                where cc.coach_id = p.coach_id and cc.client_id = p.client_id
                  and cc.status in ('invited', 'active', 'paused'))))
         and new.scheduled_for between p.starts_on and p.ends_on
         and new.scheduled_for >= i.valid_from and (i.valid_to is null or new.scheduled_for < i.valid_to)) then
      raise exception 'that practice isn''t in your programme on %', new.scheduled_for using errcode = '23514';
    end if;
    if api and new.scheduled_for > (now() at time zone new.tz)::date then
      raise exception 'that day hasn''t started yet' using errcode = '23514';
    end if;
  end if;
  if api and (new.completed_at > now() + interval '5 minutes'
              or new.completed_at < (new.scheduled_for::timestamp at time zone new.tz) - interval '1 day') then
    raise exception 'completed_at is outside that day' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger completions_guard before insert or update on public.completions
  for each row execute function app.completions_guard();

-- ---------------------------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------------------------

revoke all on public.practices, public.programmes, public.programme_items, public.completions
  from anon, authenticated;
grant select, delete on public.practices, public.programmes, public.programme_items, public.completions
  to authenticated;
grant insert (coach_id, type, title_en, title_es, instructions_en, instructions_es, duration_min, media_url,
  is_template) on public.practices to authenticated;
grant update (type, title_en, title_es, instructions_en, instructions_es, duration_min, media_url, is_template,
  archived_at) on public.practices to authenticated;
grant insert (coach_id, client_id, title, starts_on, ends_on, status) on public.programmes to authenticated;
grant update (title, starts_on, ends_on, status) on public.programmes to authenticated;
grant insert (programme_id, practice_id, cadence, days_of_week, times_per_week, time_of_day, sort_order,
  valid_from, valid_to) on public.programme_items to authenticated;
grant update (practice_id, cadence, days_of_week, times_per_week, time_of_day, sort_order, valid_from,
  valid_to) on public.programme_items to authenticated;
grant insert (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
  on public.completions to authenticated;
grant update (status, completed_at) on public.completions to authenticated;
revoke all on sequence public.completions_id_seq from anon, authenticated;
-- Row privileges only (no TRUNCATE, which skips the guards; see 20261215000000).
grant select, insert, update, delete on public.practices, public.programmes, public.programme_items,
  public.completions to service_role;

-- ---------------------------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------------------------

alter table public.practices enable row level security;
alter table public.programmes enable row level security;
alter table public.programme_items enable row level security;
alter table public.completions enable row level security;

-- practices: the coach manages their own library; a client reads the practices in programmes
-- they can see (for titles, instructions and media).
create policy practices_all_coach on public.practices for all to authenticated
  using (coach_id = (select auth.uid()) and (select app.is_coach()))
  with check (coach_id = (select auth.uid()) and (select app.is_coach()));
create policy practices_select_client on public.practices for select to authenticated
  using (exists (select 1 from public.programme_items i
                  where i.practice_id = practices.id and app.client_sees_programme(i.programme_id)));

-- programmes: the coach reads all of their own and writes while the link is open; the client
-- reads their own once it leaves draft.
create policy programmes_select_coach on public.programmes for select to authenticated
  using (coach_id = (select auth.uid()) and (select app.is_coach()));
create policy programmes_insert_coach on public.programmes for insert to authenticated
  with check (coach_id = (select auth.uid()) and (select app.is_coach())
              and app.coach_link_status(client_id) in ('invited', 'active', 'paused'));
create policy programmes_update_coach on public.programmes for update to authenticated
  using (app.coach_writes_programme(id))
  with check (coach_id = (select auth.uid()) and app.coach_link_status(client_id) in ('invited', 'active', 'paused'));
create policy programmes_delete_coach on public.programmes for delete to authenticated
  using (app.coach_writes_programme(id));
create policy programmes_select_client on public.programmes for select to authenticated
  using (client_id = (select auth.uid()) and app.client_sees_programme(id));

-- programme_items: as their programme.
create policy programme_items_select_coach on public.programme_items for select to authenticated
  using (app.coach_owns_programme(programme_id));
create policy programme_items_insert_coach on public.programme_items for insert to authenticated
  with check (app.coach_writes_programme(programme_id));
create policy programme_items_update_coach on public.programme_items for update to authenticated
  using (app.coach_writes_programme(programme_id)) with check (app.coach_writes_programme(programme_id));
create policy programme_items_delete_coach on public.programme_items for delete to authenticated
  using (app.coach_writes_programme(programme_id));
create policy programme_items_select_client on public.programme_items for select to authenticated
  using (app.client_sees_programme(programme_id));

-- completions: the client reads their own always; records, changes and undoes them while linked
-- and with health-data consent (withdrawal pauses logging; ended clients are read-only). The
-- coach reads them past the invite with consent (withdrawal hides them, brief §6).
create policy completions_select_self on public.completions for select to authenticated
  using (client_id = (select auth.uid()));
create policy completions_insert_self on public.completions for insert to authenticated
  with check (client_id = (select auth.uid()) and (select app.i_have_health_consent())
              and (select app.i_am_linked()));
-- Changing or undoing a tick only while its programme is active: ticks in an ended programme are
-- history.
create policy completions_update_self on public.completions for update to authenticated
  using (client_id = (select auth.uid()) and (select app.i_have_health_consent()) and (select app.i_am_linked())
         and exists (select 1 from public.programme_items i join public.programmes p on p.id = i.programme_id
                      where i.id = completions.programme_item_id and p.status = 'active'))
  with check (client_id = (select auth.uid()));
create policy completions_delete_self on public.completions for delete to authenticated
  using (client_id = (select auth.uid()) and (select app.i_have_health_consent()) and (select app.i_am_linked())
         and exists (select 1 from public.programme_items i join public.programmes p on p.id = i.programme_id
                      where i.id = completions.programme_item_id and p.status = 'active'));
-- The coach reads ticks on their own programmes only.
create policy completions_select_coach on public.completions for select to authenticated
  using ((select app.is_coach()) and app.coach_reads_health(client_id)
         and exists (select 1 from public.programme_items i join public.programmes p on p.id = i.programme_id
                      where i.id = completions.programme_item_id and p.coach_id = (select auth.uid())));

-- ---------------------------------------------------------------------------------------------
-- RPC
-- ---------------------------------------------------------------------------------------------

-- Record a tick (brief §8): insert, or move partial → done; never a duplicate. Replaying the same
-- client_generated_id (a retry after a lost response) returns the row it made, unchanged; reusing
-- it for another practice or day is refused. A tick from another device for the same practice and
-- day merges into one row, which keeps the first device's client_generated_id: the queue matches
-- replies by row id. SECURITY INVOKER: the
-- policies and the guard above decide everything.
create function public.record_completion(item uuid, local_date date, tz text, status text,
  completed_at timestamptz, client_generated_id uuid) returns public.completions
language plpgsql volatile
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  result public.completions;
begin
  select * into result from public.completions c
   where c.client_id = me and c.client_generated_id = record_completion.client_generated_id;
  if found then
    if (result.programme_item_id, result.scheduled_for) is distinct from (item, local_date) then
      raise exception 'that client_generated_id belongs to another tick' using errcode = '22023';
    end if;
    return result;
  end if;
  -- Already recorded for this practice and day (another device, or this one under an earlier id),
  -- and this tick would change nothing: answer with the row without writing, so a replay still
  -- succeeds after logging has closed.
  select * into result from public.completions c
   where c.client_id = me and c.programme_item_id = item and c.scheduled_for = local_date;
  if found and (result.status = 'done' or result.status = record_completion.status) then
    return result;
  end if;
  begin
    insert into public.completions as c
      (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
    values (me, item, local_date, record_completion.tz, record_completion.status,
            coalesce(record_completion.completed_at, now()), record_completion.client_generated_id)
    on conflict (client_id, programme_item_id, scheduled_for) do update
      set status = excluded.status, completed_at = excluded.completed_at
    returning * into result;
  exception when unique_violation then
    -- The same client_generated_id committed by a concurrent replay since the lookup above.
    select * into result from public.completions c
     where c.client_id = me and c.client_generated_id = record_completion.client_generated_id;
    if not found then
      raise;
    end if;
    if (result.programme_item_id, result.scheduled_for) is distinct from (item, local_date) then
      raise exception 'that client_generated_id belongs to another tick' using errcode = '22023';
    end if;
  end;
  return result;
end
$$;
comment on function public.record_completion(uuid, date, text, text, timestamptz, uuid) is
  'Client records a tick (idempotent upsert; done never goes back to partial).';
revoke all on function public.record_completion(uuid, date, text, text, timestamptz, uuid) from public;
grant execute on function public.record_completion(uuid, date, text, text, timestamptz, uuid)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Ending coaching or withdrawing an invite ends the active programme, so no one is left with a
-- programme that claims to be running but can't take a tick or be ended. Drafts stay as they are.
-- ---------------------------------------------------------------------------------------------

create or replace function public.set_client_status(client uuid, new_status text) returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  link public.coach_clients%rowtype;
  today date;
begin
  if not app.is_coach() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into link from public.coach_clients
   where coach_id = (select auth.uid()) and client_id = client
     for update;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if new_status is null or not (
       (link.status = 'invited' and new_status = 'withdrawn')
    or (link.status = 'active' and new_status in ('paused', 'ended'))
    or (link.status = 'paused' and new_status in ('active', 'ended'))) then
    raise exception 'invalid status change: % -> %', link.status, new_status using errcode = '22023';
  end if;
  -- The client's local date, never before the start date (the client may have moved west since).
  select (now() at time zone p.timezone)::date into today from public.profiles p where p.id = client;
  update public.coach_clients
     set status = new_status,
         ends_on = case when new_status = 'ended' then greatest(today, link.started_on) end
   where coach_id = link.coach_id and client_id = link.client_id;
  if new_status in ('ended', 'withdrawn') then
    update public.programmes set status = 'ended'
     where coach_id = link.coach_id and client_id = link.client_id and status = 'active';
  end if;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- The coach's account is never removed by a cascade: deleting it would take every client's
-- programmes and history with it. Offboarding the coach is a deliberate script that sets
-- app.allow_coach_deletion for its own transaction.
-- ---------------------------------------------------------------------------------------------

create function app.profiles_keep_coach() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.role = 'coach' and coalesce(current_setting('app.allow_coach_deletion', true), '') <> 'on' then
    raise exception 'the coach account is offboarded by script, not deleted' using errcode = '42501';
  end if;
  return old;
end
$$;
create trigger profiles_keep_coach before delete on public.profiles
  for each row execute function app.profiles_keep_coach();
