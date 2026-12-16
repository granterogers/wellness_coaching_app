-- delete-account (brief §8): who is asking, as Postgres reads their own JWT. The Edge Function
-- deletes only this person, and only when they are a client, so it never acts on an id taken from
-- the request. Invoker rights: a person can always read their own profile (profiles_select_self).
create function public.my_account() returns table (id uuid, role text)
language sql stable
set search_path = ''
as $$
  select p.id, p.role from public.profiles p where p.id = (select auth.uid())
$$;
comment on function public.my_account() is 'The caller''s own id and role (delete-account).';
revoke all on function public.my_account() from public, anon, service_role;
grant execute on function public.my_account() to authenticated;
