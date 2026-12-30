-- Run once after a restore (docs/RESTORE.md), before the app reopens. A backup predates any consent
-- withdrawn since, so restored consents can't be trusted: every client's health-data consent is
-- withdrawn (a new event, as the app records it), which hides their health data and voice notes from
-- the coach and pauses logging until they give it again in Me. Voice-note consent is left alone, as
-- withdrawing it would purge every voice note (purge-voice-notes); without health-data consent the
-- coach can't hear them anyway. Profile photos aren't backed up (DECISIONS 2026-12-29): their
-- Storage rows came back without the bytes, so each profile forgets its photo (the initial shows, and
-- the client can add one again) and those rows go. Practice demo videos aren't backed up either
-- (DECISIONS 2026-12-29): each practice forgets its video (the coach adds it again in the library;
-- until then no "Watch how" shows) and those rows go, so they count against no room. Prints how many
-- clients, people and practices were affected, nothing else.
begin;
with latest as (
  select distinct on (c.user_id) c.user_id, c.granted, c.policy_version
    from public.consents c
   where c.kind = 'health_data'
   order by c.user_id, c.id desc
), withdrawn as (
  insert into public.consents (user_id, kind, granted, policy_version)
  select l.user_id, 'health_data', false, l.policy_version from latest l where l.granted
  returning 1
)
select format('health-data consent withdrawn for %s clients; each gives it again in Me', count(*))
  from withdrawn;
with cleared as (
  update public.profiles set avatar_path = null where avatar_path is not null returning 1
)
select format('profile photo cleared for %s people; each can add one again in Me', count(*)) from cleared;
with cleared as (
  update public.practices set video_path = null where video_path is not null returning 1
)
select format('demo video cleared from %s practices; the coach adds each again in the library', count(*))
  from cleared;
set local storage.allow_delete_query = 'true';
delete from storage.objects where bucket_id in ('profile-photos', 'practice-video');
commit;
