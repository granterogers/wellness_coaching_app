-- The practice library (brief §10). A practice the coach adds carries an id made on the device, so
-- a save sent again after a lost answer lands once: the second is a duplicate key, which means
-- saved. RLS still decides whose practice it is (practices_all_coach); an id is only a uuid.
grant insert (id) on public.practices to authenticated;

-- The archive time is the database's clock, not the device's: archiving stamps now(), archiving an
-- archived practice keeps its first time, and restoring clears it. Migrations, seed and tests run
-- as the owner and may set any time.
create function app.practices_archived_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'service_role') and new.archived_at is not null then
    new.archived_at := case when tg_op = 'UPDATE' and old.archived_at is not null then old.archived_at else now() end;
  end if;
  return new;
end
$$;
create trigger practices_archived_at before insert or update of archived_at on public.practices
  for each row execute function app.practices_archived_at();
