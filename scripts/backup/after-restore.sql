-- Run once after a restore (docs/RESTORE.md), before the app reopens. A backup predates any consent
-- withdrawn since, so restored consents can't be trusted: every client's health-data consent is
-- withdrawn (a new event, as the app records it), which hides their health data and voice notes from
-- the coach and pauses logging until they give it again in Me. Voice-note consent is left alone, as
-- withdrawing it would purge every voice note (purge-voice-notes); without health-data consent the
-- coach can't hear them anyway. Prints how many clients were affected, nothing else.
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
commit;
