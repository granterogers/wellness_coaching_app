-- Baseline: private schema for helpers that must never be exposed through the Data API.
create schema if not exists app;
revoke all on schema app from public, anon;
grant usage on schema app to authenticated, service_role;

comment on schema app is 'Private helpers (not exposed via PostgREST). See docs/ARCHITECTURE.md.';

-- Default privileges: new functions are executable by nobody unless granted explicitly, per function.
-- EXECUTE to PUBLIC is a global default, and a per-schema revoke cannot remove a global grant, so it
-- is revoked globally (for functions this role creates); the per-schema revokes remove Supabase's
-- explicit grants to anon and authenticated (rls-auditor #1).
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
alter default privileges in schema app revoke execute on functions from anon, authenticated;
