-- The deploy smoke test's database half (deploy.yml): the scheduled jobs and the secrets they need.
-- Prints one line; fails, naming what's missing, otherwise. Reads names only, never a secret.
do $$
declare
  missing text;
begin
  select string_agg(want.n, ', ') into missing
    from unnest(array['cron_secret', 'project_url']) as want(n)
   where not exists (select 1 from vault.secrets s where s.name = want.n);
  if missing is not null then raise exception 'Vault is missing %', missing; end if;

  select string_agg(want.n, ', ') into missing
    from unnest(array['send-reminders', 'session-reminders', 'purge-voice-notes', 'retention',
                      'sync-calendly', 'calendly-prune', 'coach-notify']) as want(n)
   where not exists (select 1 from cron.job j where j.jobname = want.n and j.active);
  if missing is not null then raise exception 'scheduled jobs missing or inactive: %', missing; end if;
end
$$;
select 'database: Vault secrets and the seven scheduled jobs are in place';
