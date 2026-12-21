-- A programme that hasn't started (a draft, or a live one starting later) keeps its practices with
-- it when its start date moves: every practice that hasn't started shifts by the same number of
-- days, both ends, so the plan keeps its shape (lengths, and a version still starting the day the
-- one it replaces stops) and moving there and back is a round trip. Without this, a draft moved
-- earlier and started would leave the client with nothing due until the old date.
-- Runs as the caller, so the item policies and guards decide as for any item write; started items
-- never move. An ended programme's practices stay (a programme ended and moved in one write).
create function app.programmes_move_items() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  shift integer := new.starts_on - old.starts_on;
  today date := app.latest_today();
begin
  if shift = 0 or new.status = 'ended'
     or not (new.status = 'draft' or old.starts_on > today) then
    return null;
  end if;
  if new.status <> 'draft' then
    -- A live start is the client's today or later. A coach is refused before this
    -- (programmes_lock_link); this also holds for the service role, so practices never land on
    -- days that are already over.
    if new.starts_on < (select (now() at time zone pr.timezone)::date from public.profiles pr
                         where pr.id = new.client_id) then
      raise exception 'a programme starts today or later' using errcode = '23514';
    end if;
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
