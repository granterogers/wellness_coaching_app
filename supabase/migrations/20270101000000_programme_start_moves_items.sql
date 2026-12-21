-- A programme that hasn't started (a draft, or a live one starting later) keeps its practices with
-- it when its start date moves: every practice that hasn't started shifts by the same number of
-- days, both ends, so the plan keeps its shape (lengths, and a version still starting the day the
-- one it replaces stops) and moving there and back is a round trip. Without this, a draft moved
-- earlier and started would leave the client with nothing due until the old date.
-- Runs as the caller, so the item policies and guards decide as for any item write; started items
-- never move. A start moves on its own: ending or starting a programme in the same write is
-- refused, as either would leave its practices on the wrong days.
create function app.programmes_move_items() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  shift integer := new.starts_on - old.starts_on;
  today date := app.latest_today();
begin
  if shift = 0 then
    return null;
  end if;
  if new.status is distinct from old.status then
    raise exception 'move a programme''s start on its own, not as it starts or ends'
      using errcode = '23514';
  end if;
  if not (new.status = 'draft' or old.starts_on > today) then
    return null;
  end if;
  if new.status <> 'draft' then
    -- A live start is the client's today or later. A coach is refused before this
    -- (programmes_lock_link); this also holds a move by the service role, so practices never
    -- move onto days that are already over.
    if new.starts_on < coalesce((select (now() at time zone pr.timezone)::date from public.profiles pr
                                  where pr.id = new.client_id), today) then
      raise exception 'a programme starts today or later' using errcode = '23514';
    end if;
    -- Lock the programme's practices first: a revise_programme_item committing a new version
    -- meanwhile (it locks the item it replaces) is waited for and then seen by the check below.
    perform 1 from public.programme_items i where i.programme_id = new.id order by i.id
      for no key update;
    -- A version that hasn't started can't move away from the started one it follows.
    if exists (
      select 1 from public.programme_items n join public.programme_items o on o.id = n.replaces
       where n.programme_id = new.id and o.valid_from <= today and n.valid_from > today) then
      raise exception 'a practice in this programme is under way: change it on its own'
        using errcode = '23514';
    end if;
  end if;
  update public.programme_items i
     set valid_from = i.valid_from + shift, valid_to = i.valid_to + shift
   where i.programme_id = new.id and (new.status = 'draft' or i.valid_from > today);
  return null;
end
$$;
create trigger programmes_move_items after update of starts_on on public.programmes
  for each row execute function app.programmes_move_items();
