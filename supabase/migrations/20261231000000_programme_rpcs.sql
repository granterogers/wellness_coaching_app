-- The programme editor's writes that are more than one row (brief §6, §10). Each runs as its
-- caller (SECURITY INVOKER): RLS and the guards in 20261217000000_programmes.sql decide everything,
-- and these only make the multi-row changes atomic and date them by the database's clock.
--
-- "Started" is the guard's own rule: an item in a live programme whose valid_from is on or before
-- app.latest_today() (the latest date anywhere on earth). A change to a started item is a new
-- version from the day after that, so no tick already possible anywhere falls outside its version.

-- A programme or item the coach adds carries an id made on the device, as practices do
-- (20261230000000_practice_writes.sql): a save sent again after a lost answer is a duplicate key,
-- which means saved. RLS and the guards still decide; an id is only a uuid.
grant insert (id) on public.programmes, public.programme_items to authenticated;

-- A version names the one it replaces, so the two stay linked whatever is reordered later. Each
-- version has at most one successor, in its own programme, starting the day it stops; the check
-- reads through the caller's RLS before the foreign key is checked, so an id the caller can't see
-- is refused as one that doesn't exist. It is written once, on insert.
alter table public.programme_items
  add column replaces uuid references public.programme_items (id) on delete set null;
create unique index programme_items_one_successor on public.programme_items (replaces);
grant insert (replaces) on public.programme_items to authenticated;

create function app.programme_items_replaces() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated' and not app.coach_writes_programme(new.programme_id) then
    return new; -- RLS refuses it.
  end if;
  if not exists (select 1 from public.programme_items i
                  where i.id = new.replaces and i.programme_id = new.programme_id
                    and i.valid_to = new.valid_from) then
    raise exception 'a version replaces one in its programme that stops the day it starts'
      using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger programme_items_replaces before insert on public.programme_items
  for each row when (new.replaces is not null) execute function app.programme_items_replaces();

-- Change a practice in a programme: its practice, cadence, days, times a week and time of day. An
-- item not yet started (in a draft, or starting later) changes in place; a started one is
-- end-dated and a new version starts the next day, keeping its place and its planned end. Returns
-- the id of the item that now holds the change (the same one, or the new version, which takes
-- `new_id`, made on the device). Sent again after a lost answer, it lands once: an in-place change
-- is the same change, and a new version already made under `new_id` is returned as it is.
create function public.revise_programme_item(item uuid, new_id uuid, practice uuid, cadence text,
  days_of_week smallint[], times_per_week smallint, time_of_day text) returns uuid
language plpgsql volatile
set search_path = ''
as $$
declare
  old public.programme_items;
  prog public.programmes;
  next_day date := app.latest_today() + 1;
begin
  -- Locks the row through the caller's update policies: a row they can't change isn't found.
  select * into old from public.programme_items i where i.id = revise_programme_item.item for update;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into prog from public.programmes p where p.id = old.programme_id;
  if prog.status = 'draft' or old.valid_from > app.latest_today() then
    update public.programme_items i
       set practice_id = practice, cadence = revise_programme_item.cadence,
           days_of_week = revise_programme_item.days_of_week, times_per_week = revise_programme_item.times_per_week,
           time_of_day = revise_programme_item.time_of_day
     where i.id = old.id
       and (i.practice_id, i.cadence, i.days_of_week, i.times_per_week, i.time_of_day)
           is distinct from (practice, revise_programme_item.cadence, revise_programme_item.days_of_week,
                             revise_programme_item.times_per_week, revise_programme_item.time_of_day);
    return old.id;
  end if;
  -- The resend of a change already made: its new version is there.
  if exists (select 1 from public.programme_items i where i.replaces = old.id and i.id = new_id) then
    return new_id;
  end if;
  if (old.valid_to is not null and old.valid_to <= next_day) or prog.ends_on < next_day then
    raise exception 'this practice ends before a change could start' using errcode = '23514';
  end if;
  if (old.practice_id, old.cadence, old.days_of_week, old.times_per_week, old.time_of_day)
     is not distinct from (practice, cadence, days_of_week, times_per_week, time_of_day) then
    return old.id;
  end if;
  update public.programme_items i set valid_to = next_day where i.id = old.id;
  insert into public.programme_items (id, programme_id, practice_id, cadence, days_of_week, times_per_week,
                                      time_of_day, sort_order, valid_from, valid_to, replaces)
  values (coalesce(new_id, gen_random_uuid()), old.programme_id, practice, cadence, days_of_week, times_per_week,
          time_of_day, old.sort_order, next_day, old.valid_to, old.id)
  returning id into new_id;
  return new_id;
end
$$;
comment on function public.revise_programme_item(uuid, uuid, uuid, text, smallint[], smallint, text) is
  'rpc: coach changes a practice in a programme (in place before it starts, else a new version from tomorrow)';
revoke all on function public.revise_programme_item(uuid, uuid, uuid, text, smallint[], smallint, text)
  from public, anon, service_role;
grant execute on function public.revise_programme_item(uuid, uuid, uuid, text, smallint[], smallint, text)
  to authenticated;

-- Take a practice out of a programme: deleted if it hasn't started, otherwise it stops after
-- app.latest_today(). A version replaced today (a later version names it) is refused,
-- as revising it is: ending it would leave the new version running, so the current one is taken
-- out instead. One already stopping by then, with nothing after it, is already out: sent again
-- after a lost answer, it lands once.
create function public.end_programme_item(item uuid) returns void
language plpgsql volatile
set search_path = ''
as $$
declare
  old public.programme_items;
  prog public.programmes;
  next_day date := app.latest_today() + 1;
begin
  select * into old from public.programme_items i where i.id = end_programme_item.item for update;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into prog from public.programmes p where p.id = old.programme_id;
  if prog.status = 'draft' or old.valid_from > app.latest_today() then
    delete from public.programme_items i where i.id = old.id;
  elsif old.valid_to is null or old.valid_to > next_day then
    update public.programme_items i set valid_to = next_day where i.id = old.id;
  elsif exists (select 1 from public.programme_items i where i.replaces = old.id) then
    raise exception 'this version was replaced: take out the current one' using errcode = '23514';
  end if;
end
$$;
comment on function public.end_programme_item(uuid) is
  'rpc: coach takes a practice out of a programme (deleted before it starts, else it stops after today)';
revoke all on function public.end_programme_item(uuid) from public, anon, service_role;
grant execute on function public.end_programme_item(uuid) to authenticated;

-- Start a draft: it becomes the client's live programme, and the one live until now (the coach's,
-- for the same client) ends today, in one step, so the client never has two (programmes_one_active).
-- A draft starts on the client's today or later (programmes_lock_link), and one already over
-- doesn't start; one starting later leaves the days until then without a programme, which the
-- editor says before the coach starts it. Sent again after a lost answer, a programme already live
-- is left as it is.
-- Locks: the draft is read, then the link locked (share), then the draft locked and read again.
-- Ending a link (set_client_status) locks the link, then the live programmes, and deleting an
-- account removes the link before the programmes; taking the link first keeps to both orders.
create function public.start_programme(programme uuid) returns void
language plpgsql volatile
set search_path = ''
as $$
declare
  prog public.programmes;
begin
  select * into prog from public.programmes p where p.id = start_programme.programme;
  if not found or not app.lock_open_link(prog.coach_id, prog.client_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into prog from public.programmes p where p.id = start_programme.programme for update;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if prog.status = 'active' then
    return;
  end if;
  if prog.status <> 'draft' then
    raise exception 'only a draft starts' using errcode = '23514';
  end if;
  if prog.ends_on < app.latest_today() then
    raise exception 'this programme is already over' using errcode = '23514';
  end if;
  update public.programmes p set status = 'ended'
   where p.client_id = prog.client_id and p.coach_id = prog.coach_id and p.status = 'active';
  update public.programmes p set status = 'active' where p.id = prog.id;
end
$$;
comment on function public.start_programme(uuid) is
  'rpc: coach starts a draft programme, ending the client''s live one with them';
revoke all on function public.start_programme(uuid) from public, anon, service_role;
grant execute on function public.start_programme(uuid) to authenticated;

-- A programme goes live only while its link is open, from the client's today or later, and the
-- two don't race: going live takes a
-- share lock on the link, so a link ending at the same moment either waits for it (and then ends it
-- with the others) or is waited for (and the programme is refused). Without the lock, a start could
-- read the link as open while the ending, not yet committed, found no live programme to end.
-- The lock needs the definer (the coach can't lock the link row), and takes only the caller's own
-- link. Only coaches start programmes (no server code does), so only their writes take it.
create function app.lock_open_link(coach uuid, client uuid) returns boolean
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  perform 1 from public.coach_clients cc
   where cc.coach_id = lock_open_link.coach and cc.client_id = lock_open_link.client
     and cc.status in ('invited', 'active', 'paused')
     and cc.coach_id = (select auth.uid()) and app.is_coach()
     for share;
  return found;
end
$$;
comment on function app.lock_open_link(uuid, uuid) is
  'rpc: trigger helper (locks the caller''s own open link while a programme goes live)';
revoke all on function app.lock_open_link(uuid, uuid) from public, anon, service_role;
grant execute on function app.lock_open_link(uuid, uuid) to authenticated;

create function app.programmes_lock_link() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Only for the coach writing their own programme: for anyone else RLS refuses the row, and a
  -- message from here would say something about a link they can't see.
  if current_user = 'authenticated' and new.coach_id = (select auth.uid()) and app.is_coach() then
    if not app.lock_open_link(new.coach_id, new.client_id) then
      raise exception 'coaching with this client isn''t open' using errcode = '42501';
    end if;
    -- A programme going live starts on the client's today or later: an earlier start would make
    -- days nobody could practise due (and count them).
    if (tg_op = 'INSERT' or old.status <> 'active' or new.starts_on <> old.starts_on)
       and new.starts_on < (select (now() at time zone pr.timezone)::date from public.profiles pr
                             where pr.id = new.client_id) then
      raise exception 'a programme starts today or later' using errcode = '23514';
    end if;
  end if;
  return new;
end
$$;
create trigger programmes_lock_link before insert or update of status, starts_on on public.programmes
  for each row when (new.status = 'active') execute function app.programmes_lock_link();
