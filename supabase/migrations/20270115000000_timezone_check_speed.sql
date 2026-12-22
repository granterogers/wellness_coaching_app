-- The time-zone check no longer reads every zone file on each call (load test, Phase 7).
--
-- app.is_valid_timezone asked pg_timezone_names, which lists the server's whole tz database from
-- disk: ~24 ms a call, most of a tick's time (the completions guard checks the tick's zone), so a
-- burst of ticks queued behind it. The names it accepts are now kept in a table, filled here from
-- the same list by the same rules, and looked up by key. A name the table doesn't hold still gets
-- the old check, so a zone added by a later tzdata update is accepted as before, only slower. tzdata
-- does drop a name now and then (US/Pacific-New in 2020b; distributions move old links out), so a
-- name the table holds is still checked against the server, which reads that one zone file (cached
-- per connection, ~1 ms the first time). Same answers for every input (pgTAP 052).

create table app.known_timezones (name text primary key);
comment on table app.known_timezones is
  'IANA zone names app.is_valid_timezone accepts, from pg_timezone_names when the migration ran.';
alter table app.known_timezones enable row level security;
-- Not exposed (the app schema isn't served) and no grant to the API roles; the policy says so too.
create policy known_timezones_no_api on app.known_timezones as restrictive for all to authenticated
  using (false) with check (false);
revoke all on app.known_timezones from public, anon, authenticated, service_role;

insert into app.known_timezones (name)
select n.name from pg_catalog.pg_timezone_names n
 where n.name ~ '^(UTC|[A-Z][A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$' and n.name !~ '^(posix|right)/';

-- Definer rights so the triggers that call it (running as the caller) read the table without a
-- grant on it.
create or replace function app.is_valid_timezone(tz text) returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if tz is null or tz !~ '^(UTC|[A-Z][A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$' or tz ~ '^(posix|right)/' then
    return false;
  end if;
  -- A name the table holds (exact case) is still checked against the server, which reads that one
  -- zone file (cached per connection): tzdata does drop names now and then.
  if exists (select 1 from app.known_timezones k where k.name = tz) then
    begin
      perform now() at time zone tz;
      return true;
    exception when invalid_parameter_value then
      return false;
    end;
  end if;
  return exists (select 1 from pg_catalog.pg_timezone_names n where n.name = tz);
end
$$;
comment on function app.is_valid_timezone(text) is
  'rpc: guard helper (an IANA zone name or UTC that this server knows and JavaScript''s Intl accepts)';
revoke all on function app.is_valid_timezone(text) from public, anon;
grant execute on function app.is_valid_timezone(text) to authenticated, service_role;
