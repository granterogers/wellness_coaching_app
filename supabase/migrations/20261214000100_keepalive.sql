-- Tiny RPC the keepalive workflow calls so free projects register database activity.
create function public.keepalive()
returns timestamptz
language sql
stable
set search_path = ''
as $$ select pg_catalog.now() $$;

revoke execute on function public.keepalive() from public;
-- The workflow calls it with the publishable key, so anon is the only role that needs it.
grant execute on function public.keepalive() to anon;
