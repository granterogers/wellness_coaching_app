-- Coaching sessions (brief §11) and the coach's private notes on them.
--
-- sessions: the appointments between a coach and a client, booked through Calendly (synced by
-- server code, a later migration grants it) or added by the coach by hand. Not health data: they are
-- the coach's diary, so withdrawn health-data consent doesn't hide them. The client reads their
-- own; the coach reads theirs while they have the person (invited, active, paused or ended; not a
-- withdrawn invite), adds and changes manual ones while coaching is open, and marks a Calendly
-- booking completed (anything else about it changes in Calendly). Nobody deletes a session: it is
-- cancelled, completed, or superseded by its reschedule (`rescheduled_from` on the new one).
-- Ending coaching, withdrawing an invite or deleting one cancels what was still to come; a coach
-- writing a session still to come holds the open link (share lock) until they commit, so an ending
-- can't slip past it. A deleted link (a deleted invite, the retention purge) leaves its sessions
-- with the client and out of that coach's sight for good, even if they invite the person again.
--
-- session_notes: one private note per session, coach only, never read by the client (RLS works on
-- rows, so private text never sits on a table clients read). Written while coaching is open,
-- read-only once it ends, gone with the link (a deleted invite, the retention purge), like
-- coach_notes.

create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.profiles (id) on delete cascade,
  client_id uuid not null references public.profiles (id) on delete cascade,
  -- Makes a retried save (lost response) a duplicate-key no-op. Unique per coach.
  client_generated_id uuid not null default gen_random_uuid(),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'cancelled', 'completed', 'superseded')),
  -- Where to join: https only, no spaces.
  meeting_url text check (meeting_url ~ '^https://[^[:space:]]+$' and length(meeting_url) <= 2000),
  source text not null default 'manual' check (source in ('manual', 'calendly')),
  calendly_event_uri text check (length(calendly_event_uri) <= 500),
  calendly_invitee_uri text unique check (length(calendly_invitee_uri) <= 500),
  -- The booking this one replaced (Calendly's reschedule: the old one is superseded).
  rescheduled_from uuid references public.sessions (id) on delete set null,
  -- When the coaching link it was booked under was deleted: the coach no longer reads it.
  link_deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (coach_id, client_generated_id),
  -- What session_notes points at, so a note always names its session's coach and client.
  unique (id, coach_id, client_id),
  constraint sessions_length check (ends_at > starts_at and ends_at <= starts_at + interval '8 hours'),
  constraint sessions_calendly check ((source = 'calendly') = (calendly_invitee_uri is not null)
                                      and (source = 'calendly' or calendly_event_uri is null)),
  constraint sessions_not_self check (rescheduled_from <> id)
);
comment on table public.sessions is 'Coaching sessions: Calendly bookings and sessions the coach adds by hand.';
create index sessions_coach_starts_idx on public.sessions (coach_id, starts_at);
create index sessions_client_starts_idx on public.sessions (client_id, starts_at);
create index sessions_rescheduled_from_idx on public.sessions (rescheduled_from);

-- A coach's write to a session or note holds the open link (share lock) until it commits, so a
-- change to the link waits for it. The client's profile is locked first (key share, as the foreign
-- key would at the end of the statement): an account deletion locks the profile, then the link, so
-- taking them in the same order can't deadlock with it. True when the caller's open link was locked.
create function app.lock_link_for_session(coach uuid, client uuid) returns boolean
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  perform 1 from public.profiles p where p.id = lock_link_for_session.client for key share;
  return app.lock_open_link(coach, client);
end
$$;
comment on function app.lock_link_for_session(uuid, uuid) is
  'rpc: trigger helper (locks the client''s profile, then the caller''s own open link, while a session or note is written)';
revoke all on function app.lock_link_for_session(uuid, uuid) from public, anon, service_role;
grant execute on function app.lock_link_for_session(uuid, uuid) to authenticated;

-- Stamped by the database; the lifecycle for the API roles. Runs as the caller, after RLS has
-- chosen the rows an update may touch, so it only ever describes the caller's own sessions.
-- Migrations, seed and tests run as the owner and may set up any state the constraints allow.
create function app.sessions_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.updated_at := new.created_at;
  else
    new.created_at := old.created_at;
    if new is not distinct from old then
      return new; -- nothing changes
    end if;
    new.updated_at := now();
    if current_user in ('authenticated', 'service_role') then
      if (new.id, new.coach_id, new.client_id, new.client_generated_id, new.source, new.link_deleted_at)
         is distinct from (old.id, old.coach_id, old.client_id, old.client_generated_id, old.source,
                           old.link_deleted_at) then
        raise exception 'a session keeps its coach, client and source' using errcode = '23514';
      end if;
      if old.status <> 'scheduled' then
        raise exception 'a session that is cancelled, completed or superseded doesn''t change' using errcode = '23514';
      end if;
    end if;
    if current_user = 'authenticated' then
      if new.status = 'superseded' then
        raise exception 'a session is superseded only by its reschedule' using errcode = '23514';
      end if;
      if old.source = 'calendly' and ((new.status, new.starts_at, new.ends_at, new.meeting_url, new.calendly_event_uri,
                                       new.calendly_invitee_uri, new.rescheduled_from)
                                      is distinct from ('completed', old.starts_at, old.ends_at, old.meeting_url,
                                                        old.calendly_event_uri, old.calendly_invitee_uri,
                                                        old.rescheduled_from)) then
        raise exception 'a Calendly booking is moved or cancelled in Calendly; here it can only be marked completed'
          using errcode = '23514';
      end if;
    end if;
  end if;
  if current_user in ('authenticated', 'service_role') and new.status = 'completed' and new.starts_at > now() then
    raise exception 'a session is completed only once it has started' using errcode = '23514';
  end if;
  -- A coach's write holds their open link until they commit, so a change to the link waits for it:
  -- an ending then cancels a session still to come, a deletion takes the session out of sight. A
  -- change to the link first makes this refuse. Only for the coach writing their own session: for
  -- anyone else RLS refuses the row, and this would describe a link they can't see.
  if current_user = 'authenticated' and new.coach_id = (select auth.uid()) and app.is_coach()
     and not app.lock_link_for_session(new.coach_id, new.client_id) then
    raise exception 'coaching with this client isn''t open' using errcode = '42501';
  end if;
  return new;
end
$$;
create trigger sessions_guard before insert or update on public.sessions
  for each row execute function app.sessions_guard();

-- The coach names the client, the times and where to join; a new session is manual and scheduled.
-- Later they may move it, change the link, or cancel or complete it. No deletes, no service-role
-- access yet (the Calendly sync adds what it needs).
revoke all on public.sessions from anon, authenticated, service_role;
grant select on public.sessions to authenticated;
grant insert (coach_id, client_id, client_generated_id, starts_at, ends_at, meeting_url) on public.sessions to authenticated;
grant update (starts_at, ends_at, status, meeting_url) on public.sessions to authenticated;
alter table public.sessions enable row level security;

create policy sessions_select_self on public.sessions for select to authenticated
  using (client_id = (select auth.uid()));
create policy sessions_select_coach on public.sessions for select to authenticated
  using ((select app.is_coach()) and coach_id = (select auth.uid()) and link_deleted_at is null
         and app.coach_link_status(client_id) in ('invited', 'active', 'paused', 'ended'));
create policy sessions_insert_coach on public.sessions for insert to authenticated
  with check ((select app.is_coach()) and coach_id = (select auth.uid()) and source = 'manual'
              and app.coach_link_status(client_id) in ('invited', 'active', 'paused'));
create policy sessions_update_coach on public.sessions for update to authenticated
  using ((select app.is_coach()) and coach_id = (select auth.uid()) and link_deleted_at is null
         and app.coach_link_status(client_id) in ('invited', 'active', 'paused'))
  with check ((select app.is_coach()) and coach_id = (select auth.uid())
              and app.coach_link_status(client_id) in ('invited', 'active', 'paused'));

-- Ending coaching or withdrawing an invite cancels that coach's sessions still to come with the
-- person (a coach's session still to come share-locks the open link, so none slips past), whatever their source (a Calendly booking also needs cancelling in Calendly: DECISIONS).
-- Pausing keeps them. Runs as the owner: the link is no longer open, so the coach's policies
-- wouldn't reach them.
create function app.coach_clients_cancel_sessions() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.sessions set status = 'cancelled'
   where coach_id = new.coach_id and client_id = new.client_id and status = 'scheduled' and starts_at > now();
  return null;
end
$$;
comment on function app.coach_clients_cancel_sessions() is
  'Trigger: an ended link or withdrawn invite cancels that coach''s sessions still to come with the person.';
revoke all on function app.coach_clients_cancel_sessions() from public, anon, authenticated;
create trigger coach_clients_cancel_sessions after update of status on public.coach_clients
  for each row when (new.status in ('ended', 'withdrawn') and old.status is distinct from new.status)
  execute function app.coach_clients_cancel_sessions();

-- A deleted link (an invite deleted while open or after withdrawal, an ended link at retention):
-- what was still to come is cancelled, and every session from it leaves the coach's sight, so a
-- new invite to the same person doesn't bring them back. The client keeps them.
create function app.coach_clients_detach_sessions() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.sessions
     set status = case when status = 'scheduled' and starts_at > now() then 'cancelled' else status end,
         link_deleted_at = now()
   where coach_id = old.coach_id and client_id = old.client_id and link_deleted_at is null;
  return old;
end
$$;
comment on function app.coach_clients_detach_sessions() is
  'Trigger: a deleted link cancels its sessions still to come and takes the rest out of that coach''s sight.';
revoke all on function app.coach_clients_detach_sessions() from public, anon, authenticated;
create trigger coach_clients_detach_sessions after delete on public.coach_clients
  for each row execute function app.coach_clients_detach_sessions();

-- ---------------------------------------------------------------------------------------------
create table public.session_notes (
  session_id uuid primary key,
  coach_id uuid not null,
  client_id uuid not null,
  -- Up to 4,000 characters, not blank.
  body text not null check (length(body) <= 4000 and body ~ '\S'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (session_id, coach_id, client_id) references public.sessions (id, coach_id, client_id) on delete cascade
);
comment on table public.session_notes is 'A coach''s private note on a session: coach only, never read by the client.';
create index session_notes_coach_client_idx on public.session_notes (coach_id, client_id);
-- Written now, changed when the text changes (the same rule as coach_notes).
create trigger session_notes_stamp before insert or update on public.session_notes
  for each row execute function app.coach_notes_stamp();

revoke all on public.session_notes from anon, authenticated, service_role;
grant select, delete on public.session_notes to authenticated;
grant insert (session_id, coach_id, client_id, body) on public.session_notes to authenticated;
grant update (body) on public.session_notes to authenticated;
alter table public.session_notes enable row level security;

-- The session must be this coach's with this client: the foreign key holds the three together, the
-- policies hold the coach to themselves, and the session must be one they still read (not from a
-- deleted link: the subquery reads sessions through their own policies).
create policy session_notes_select_coach on public.session_notes for select to authenticated
  using ((select app.is_coach()) and coach_id = (select auth.uid())
         and app.coach_link_status(client_id) in ('invited', 'active', 'paused', 'ended')
         and exists (select 1 from public.sessions s where s.id = session_id and s.link_deleted_at is null));
create policy session_notes_insert_coach on public.session_notes for insert to authenticated
  with check ((select app.is_coach()) and coach_id = (select auth.uid())
              and app.coach_link_status(client_id) in ('invited', 'active', 'paused')
              and exists (select 1 from public.sessions s where s.id = session_id and s.link_deleted_at is null));
create policy session_notes_update_coach on public.session_notes for update to authenticated
  using ((select app.is_coach()) and coach_id = (select auth.uid())
         and app.coach_link_status(client_id) in ('invited', 'active', 'paused')
         and exists (select 1 from public.sessions s where s.id = session_id and s.link_deleted_at is null))
  with check ((select app.is_coach()) and coach_id = (select auth.uid())
              and app.coach_link_status(client_id) in ('invited', 'active', 'paused')
              and exists (select 1 from public.sessions s where s.id = session_id and s.link_deleted_at is null));
create policy session_notes_delete_coach on public.session_notes for delete to authenticated
  using ((select app.is_coach()) and coach_id = (select auth.uid())
         and app.coach_link_status(client_id) in ('invited', 'active', 'paused')
         and exists (select 1 from public.sessions s where s.id = session_id and s.link_deleted_at is null));

-- A note written holds the open link until it commits, as a session does: a deleted link's notes
-- are deleted after any note being written then, not before it.
create function app.session_notes_lock_link() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated' and new.coach_id = (select auth.uid()) and app.is_coach()
     and not app.lock_link_for_session(new.coach_id, new.client_id) then
    raise exception 'coaching with this client isn''t open' using errcode = '42501';
  end if;
  return new;
end
$$;
create trigger session_notes_lock_link before insert or update on public.session_notes
  for each row execute function app.session_notes_lock_link();

-- The notes go with the link, as coach_notes do. The sessions themselves stay: they are the
-- client's history too, and without a link the coach no longer reads them.
create function app.session_notes_follow_link() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.session_notes n where n.coach_id = old.coach_id and n.client_id = old.client_id;
  return old;
end
$$;
comment on function app.session_notes_follow_link() is
  'Trigger: a deleted coaching link takes that coach''s session notes about the person.';
revoke all on function app.session_notes_follow_link() from public, anon, authenticated;
create trigger session_notes_follow_link after delete on public.coach_clients
  for each row execute function app.session_notes_follow_link();

-- ---------------------------------------------------------------------------------------------
-- Download my data: now with the client's sessions (not the coach's private notes on them).
create or replace function public.export_my_data() returns jsonb
language sql stable
set search_path = ''
as $$
  with me as (select (select auth.uid()) as id),
  mine as (select p.id from public.programmes p, me where p.client_id = me.id)
  select jsonb_build_object(
    'exported_at', now(),
    'profile', (select to_jsonb(p) from public.profiles p, me where p.id = me.id),
    'settings', (select to_jsonb(s) from public.client_settings s, me where s.client_id = me.id),
    'coaching', (select coalesce(jsonb_agg(to_jsonb(cc) order by cc.invited_at), '[]')
                   from public.coach_clients cc, me where cc.client_id = me.id),
    'consents', (select coalesce(jsonb_agg(to_jsonb(c) order by c.id), '[]') from public.consents c, me where c.user_id = me.id),
    'screenings', (select coalesce(jsonb_agg(to_jsonb(s) order by s.id), '[]') from public.screenings s, me where s.client_id = me.id),
    'programmes', (select coalesce(jsonb_agg(to_jsonb(p) order by p.starts_on), '[]')
                     from public.programmes p where p.id in (select id from mine)),
    'programme_items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.programme_id, i.sort_order, i.valid_from), '[]')
                          from public.programme_items i where i.programme_id in (select id from mine)),
    'practices', (select coalesce(jsonb_agg(to_jsonb(pr) - 'coach_id' - 'is_template' - 'archived_at' order by pr.id), '[]')
                    from public.practices pr
                   where pr.id in (select i.practice_id from public.programme_items i where i.programme_id in (select id from mine))),
    'completions', (select coalesce(jsonb_agg(to_jsonb(c) order by c.scheduled_for, c.id), '[]')
                      from public.completions c, me where c.client_id = me.id),
    'rest_days', (select coalesce(jsonb_agg(to_jsonb(r) order by r.local_date), '[]') from public.rest_days r, me where r.client_id = me.id),
    'feedback', (select coalesce(jsonb_agg(to_jsonb(f) order by f.id), '[]') from public.feedback f, me where f.client_id = me.id),
    'voice_notes', (select coalesce(jsonb_agg(to_jsonb(v) order by v.id), '[]') from public.voice_notes v, me where v.client_id = me.id),
    'reflections', (select coalesce(jsonb_agg(to_jsonb(r) order by r.week_start), '[]') from public.reflections r, me where r.client_id = me.id),
    'sessions', (select coalesce(jsonb_agg(to_jsonb(s) - 'client_generated_id' order by s.starts_at, s.id), '[]')
                   from public.sessions s, me where s.client_id = me.id))
$$;
