-- A coach whose link has ended reads the client's consents and settings as they were while coaching,
-- not what came after (rls-auditor follow-up, pre-existing). Before this, a former coach read every
-- consent event, and the settings a later coach chose for the client (game settings included).
--
-- Consents are events stamped by the database (consents_stamp: granted_at or withdrawn_at, now()),
-- so an ended link's coach reads those stamped before the link ended, as with health data.
-- Settings are one row per client with no history: an ended link's coach reads it only while no
-- later coach has taken the client on (an active or paused link, or one that ended after theirs).
-- Only such a coach can change what a former coach would see: the game settings and rest allowance
-- go through set_game_settings and set_rest_allowance, which need an active or paused link; the
-- client's own theme and reminder choices say nothing about their health. Links never overlap
-- (one open link per client), so a link that ended later was also accepted later.

create function app.coach_reads_consent(client uuid, recorded timestamptz) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select app.is_coach() and exists (
    select 1 from public.coach_clients cc
     where cc.coach_id = (select auth.uid()) and cc.client_id = coach_reads_consent.client
       and (cc.status in ('active', 'paused') or (cc.status = 'ended' and recorded < cc.ended_at)))
$$;
comment on function app.coach_reads_consent(uuid, timestamptz) is
  'rpc: policy helper (calling coach may read a consent event stamped then)';
revoke all on function app.coach_reads_consent(uuid, timestamptz) from public, anon;
grant execute on function app.coach_reads_consent(uuid, timestamptz) to authenticated;

create function app.coach_reads_settings(client uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select app.is_coach() and exists (
    select 1 from public.coach_clients cc
     where cc.coach_id = (select auth.uid()) and cc.client_id = coach_reads_settings.client
       and (cc.status in ('active', 'paused')
            or (cc.status = 'ended' and not exists (
                  select 1 from public.coach_clients later
                   where later.client_id = cc.client_id and later.coach_id <> cc.coach_id
                     and (later.status in ('active', 'paused')
                          or (later.status = 'ended' and later.ended_at > cc.ended_at))))))
$$;
comment on function app.coach_reads_settings(uuid) is
  'rpc: policy helper (calling coach may read the client''s settings: no later coach since)';
revoke all on function app.coach_reads_settings(uuid) from public, anon;
grant execute on function app.coach_reads_settings(uuid) to authenticated;

alter policy consents_select_coach on public.consents
  using ((select app.is_coach()) and app.coach_reads_consent(user_id, coalesce(granted_at, withdrawn_at)));
alter policy client_settings_select_coach on public.client_settings
  using ((select app.is_coach()) and app.coach_reads_settings(client_id));
