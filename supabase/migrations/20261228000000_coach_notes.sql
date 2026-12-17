-- Private coach notes (brief §9, §10): what the coach writes about a client, for themselves. A table
-- of its own, because RLS works on rows, not columns: private notes never sit on a table clients
-- can read. No client policy at all. The coach reads their own notes while they have the person
-- (invited, active, paused or ended; not a withdrawn invite); writes them only while coaching is
-- open (invited, active or paused); an ended link's notes are read-only, like the rest of an ended
-- link (docs/ARCHITECTURE.md). Notes go with the link (a deleted invite, the retention purge) and
-- with the client's account (cascade).

create table public.coach_notes (
  id bigint generated always as identity primary key,
  coach_id uuid not null references public.profiles (id) on delete cascade,
  -- Makes a retried save (lost response) a duplicate-key no-op instead of a second note. Unique per
  -- coach, so nobody else's id can collide with theirs.
  client_generated_id uuid not null default gen_random_uuid(),
  client_id uuid not null references public.profiles (id) on delete cascade,
  -- The programme the note was written during, if any: context for the pre-session brief.
  programme_id uuid references public.programmes (id) on delete set null,
  -- Up to 4,000 characters, not blank (any whitespace, line breaks included, counts as blank).
  body text not null check (length(body) <= 4000 and body ~ '\S'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (coach_id, client_generated_id)
);
comment on table public.coach_notes is 'Private notes by a coach about a client: coach only, never read by the client.';
create index coach_notes_coach_client_idx on public.coach_notes (coach_id, client_id, created_at desc);
create index coach_notes_client_idx on public.coach_notes (client_id);
create index coach_notes_programme_idx on public.coach_notes (programme_id);

-- Stamped by the database, whatever the request says: written now, changed when the text changes
-- (a deleted draft programme clearing `programme_id` is not an edit).
create function app.coach_notes_stamp() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.updated_at := new.created_at;
  else
    new.created_at := old.created_at;
    new.updated_at := case when new.body is distinct from old.body then now() else old.updated_at end;
  end if;
  return new;
end
$$;
create trigger coach_notes_stamp before insert or update on public.coach_notes
  for each row execute function app.coach_notes_stamp();

-- Only the API's own writes: the coach names whose note it is, its write id, the programme and the
-- text; later they may change the text, nothing else about it. No service-role access: notes are
-- the coach's.
revoke all on public.coach_notes from anon, authenticated, service_role;
grant select, delete on public.coach_notes to authenticated;
grant insert (coach_id, client_generated_id, client_id, programme_id, body) on public.coach_notes to authenticated;
grant update (body) on public.coach_notes to authenticated;
alter table public.coach_notes enable row level security;

-- A note may name a programme only if it is this coach's programme for this client.
create function app.coach_note_programme_ok(client uuid, programme uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select programme is null or exists (
    select 1 from public.programmes p
     where p.id = programme and p.client_id = client and p.coach_id = (select auth.uid()))
$$;
comment on function app.coach_note_programme_ok(uuid, uuid) is
  'rpc: policy helper (a coach note names no programme, or the calling coach''s programme for that client)';
revoke all on function app.coach_note_programme_ok(uuid, uuid) from public, anon;
grant execute on function app.coach_note_programme_ok(uuid, uuid) to authenticated;

create policy coach_notes_select_coach on public.coach_notes for select to authenticated
  using ((select app.is_coach()) and coach_id = (select auth.uid())
         and app.coach_link_status(client_id) in ('invited', 'active', 'paused', 'ended'));
create policy coach_notes_insert_coach on public.coach_notes for insert to authenticated
  with check ((select app.is_coach()) and coach_id = (select auth.uid())
              and app.coach_link_status(client_id) in ('invited', 'active', 'paused')
              and app.coach_note_programme_ok(client_id, programme_id));
create policy coach_notes_update_coach on public.coach_notes for update to authenticated
  using ((select app.is_coach()) and coach_id = (select auth.uid())
         and app.coach_link_status(client_id) in ('invited', 'active', 'paused'))
  with check ((select app.is_coach()) and coach_id = (select auth.uid())
              and app.coach_link_status(client_id) in ('invited', 'active', 'paused')
              and app.coach_note_programme_ok(client_id, programme_id));
create policy coach_notes_delete_coach on public.coach_notes for delete to authenticated
  using ((select app.is_coach()) and coach_id = (select auth.uid())
         and app.coach_link_status(client_id) in ('invited', 'active', 'paused'));

-- The notes go with the link: when a coach deletes an invite, or the retention purge deletes an
-- ended link, nothing about that person stays with that coach. Runs as the owner, since neither
-- the coach's policies (not open) nor the service role (no access) could delete them.
create function app.coach_notes_follow_link() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.coach_notes n where n.coach_id = old.coach_id and n.client_id = old.client_id;
  return old;
end
$$;
comment on function app.coach_notes_follow_link() is 'Trigger: a deleted coaching link takes that coach''s notes about the person.';
revoke all on function app.coach_notes_follow_link() from public, anon, authenticated;
create trigger coach_notes_follow_link after delete on public.coach_clients
  for each row execute function app.coach_notes_follow_link();
