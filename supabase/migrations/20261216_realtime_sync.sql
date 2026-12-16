-- Live sync: let signed-in CRM users' browsers hear about changes.
-- Realtime still applies each table's row-level security, so a browser only
-- hears about rows that user is allowed to read.
do $$
declare t text;
begin
  foreach t in array array['customers','jobs','reminders','tasks','services','products','lead_sources','settings'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
