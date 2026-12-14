-- Baseline: private schema for helpers that must never be exposed through the Data API.
create schema if not exists app;
revoke all on schema app from public, anon;
grant usage on schema app to authenticated, service_role;

comment on schema app is 'Private helpers (not exposed via PostgREST). See docs/ARCHITECTURE.md.';

-- Default privileges: new functions are not executable by anon/public unless granted explicitly.
alter default privileges in schema public revoke execute on functions from public, anon;
alter default privileges in schema app revoke execute on functions from public, anon;
