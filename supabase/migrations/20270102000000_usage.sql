-- Usage panel (brief §10, §16): how close the project is to the Free plan's limits. Database and
-- storage size come from Postgres; emails and function calls are counted by the Edge Functions as
-- they run, one row per UTC day, kind and name. Counts only: nothing about a client or a request.

create table app.usage_counts (
  day date not null,
  kind text not null check (kind in ('email', 'function')),
  name text not null check (name ~ '^[a-z][a-z0-9-]{0,39}$'),
  count bigint not null check (count > 0),
  primary key (day, kind, name)
);
comment on table app.usage_counts is
  'Emails sent and Edge Function calls per UTC day; written by note_usage, read by usage_summary';

alter table app.usage_counts enable row level security;
-- Not exposed (the app schema isn't served) and no grant to the API roles; the policy says so too.
create policy usage_counts_no_api on app.usage_counts as restrictive for all to authenticated
  using (false) with check (false);
revoke all on app.usage_counts from public, anon, authenticated, service_role;

-- Count something that just happened. Edge Functions only (service role). Keeps 400 days.
create function public.note_usage(kind text, name text, n integer default 1) returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  today constant date := (now() at time zone 'UTC')::date;
begin
  if n is null or n < 1 or n > 1000 then
    raise exception 'count between 1 and 1000' using errcode = '22023';
  end if;
  insert into app.usage_counts as u (day, kind, name, count)
  values (today, note_usage.kind, note_usage.name, n)
  on conflict on constraint usage_counts_pkey do update set count = u.count + excluded.count;
  delete from app.usage_counts u where u.day < today - 400;
end $$;
comment on function public.note_usage(text, text, integer) is
  'service role: count emails sent or Edge Function calls for today (UTC)';
revoke all on function public.note_usage(text, text, integer) from public, anon, authenticated;
grant execute on function public.note_usage(text, text, integer) to service_role;

-- The figures for the coach's usage panel. Project-wide, about no client.
create function public.usage_summary()
returns table (
  database_bytes bigint,
  storage_bytes bigint,
  emails_today bigint,
  emails_month bigint,
  calls_today bigint,
  calls_month bigint,
  counted_since date
)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  today constant date := (now() at time zone 'UTC')::date;
  month constant date := date_trunc('month', today)::date;
begin
  if not app.is_coach() then
    raise exception 'only a coach can read usage' using errcode = '42501';
  end if;
  return query
  select pg_database_size(current_database()),
         coalesce((select sum((o.metadata ->> 'size')::bigint) from storage.objects o), 0)::bigint,
         coalesce(sum(u.count) filter (where u.kind = 'email' and u.day = today), 0)::bigint,
         coalesce(sum(u.count) filter (where u.kind = 'email' and u.day >= month), 0)::bigint,
         coalesce(sum(u.count) filter (where u.kind = 'function' and u.day = today), 0)::bigint,
         coalesce(sum(u.count) filter (where u.kind = 'function' and u.day >= month), 0)::bigint,
         (select min(e.day) from app.usage_counts e)
    from app.usage_counts u
   where u.day >= month;
end $$;
comment on function public.usage_summary() is
  'rpc: coach (AAL2) reads database and storage size, emails and function calls this day and month';
revoke all on function public.usage_summary() from public, anon, authenticated;
grant execute on function public.usage_summary() to authenticated;
