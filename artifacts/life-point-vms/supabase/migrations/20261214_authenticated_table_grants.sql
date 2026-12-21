-- Allow signed-in operators to use the VMS tables through Supabase PostgREST.
-- Existing RLS policies still limit access to the authenticated role.
grant usage on schema public to authenticated;
grant select, insert, update on table public.branches, public.cameras to authenticated;
