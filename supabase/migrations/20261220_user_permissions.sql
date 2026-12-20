-- Per-user access, enforced by the database (not just hidden on screen).
-- Owners always have full access. Everyone else gets only the sections ticked
-- for them in the Users tab. Deactivated users get nothing.
--
-- Section keys: customers, jobs (Jobs + Calendar), tasks, leadsources,
-- invoices (Invoices & Receipts), financials, catalog (Services & Products).

alter table public.users add column if not exists active boolean not null default true;
alter table public.users add column if not exists permissions text[] not null default '{}';

-- existing technicians keep exactly what they could use before
update public.users set permissions = array['customers','jobs','tasks']
where role <> 'owner' and permissions = '{}';

create or replace function public.is_crm_user()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users where id = auth.uid() and active);
$$;
create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users where id = auth.uid() and role = 'owner' and active);
$$;
-- true when the signed-in user is active and is an owner or has any of the given sections
create or replace function public.has_perm(variadic keys text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users
                 where id = auth.uid() and active and (role = 'owner' or permissions && keys));
$$;
revoke all on function public.has_perm(text[]) from public, anon;
grant execute on function public.has_perm(text[]) to authenticated;

-- replace the old "any CRM user can do anything" rules
do $$
declare t text;
begin
  foreach t in array array['customers','jobs','lead_sources','products','reminders','services'] loop
    execute format('drop policy if exists crm_users_full_access on public.%I', t);
  end loop;
end $$;

-- customers: read with Customers, Jobs (booking) or Invoices; add/edit with Customers or Jobs; delete with Customers
drop policy if exists perm_select on public.customers;
drop policy if exists perm_insert on public.customers;
drop policy if exists perm_update on public.customers;
drop policy if exists perm_delete on public.customers;
create policy perm_select on public.customers for select to authenticated using (public.has_perm('customers','jobs','invoices'));
create policy perm_insert on public.customers for insert to authenticated with check (public.has_perm('customers','jobs'));
create policy perm_update on public.customers for update to authenticated using (public.has_perm('customers','jobs')) with check (public.has_perm('customers','jobs'));
create policy perm_delete on public.customers for delete to authenticated using (public.has_perm('customers'));

-- jobs: read with Jobs, Invoices or Financials; change with Jobs
drop policy if exists perm_select on public.jobs;
drop policy if exists perm_write on public.jobs;
create policy perm_select on public.jobs for select to authenticated using (public.has_perm('jobs','invoices','financials'));
create policy perm_write on public.jobs for all to authenticated using (public.has_perm('jobs')) with check (public.has_perm('jobs'));

-- follow-up call reminders belong to Customers
drop policy if exists perm_all on public.reminders;
create policy perm_all on public.reminders for all to authenticated using (public.has_perm('customers')) with check (public.has_perm('customers'));

-- lead sources: every active user reads (customer form list); change with Lead Sources or Customers
drop policy if exists perm_select on public.lead_sources;
drop policy if exists perm_write on public.lead_sources;
create policy perm_select on public.lead_sources for select to authenticated using (public.is_crm_user());
create policy perm_write on public.lead_sources for all to authenticated using (public.has_perm('leadsources','customers')) with check (public.has_perm('leadsources','customers'));

-- services & products: every active user reads (booking, invoices); change with Services & Products
do $$
declare t text;
begin
  foreach t in array array['services','products'] loop
    execute format('drop policy if exists perm_select on public.%I', t);
    execute format('drop policy if exists perm_write on public.%I', t);
    execute format('create policy perm_select on public.%I for select to authenticated using (public.is_crm_user())', t);
    execute format('create policy perm_write on public.%I for all to authenticated using (public.has_perm(''catalog'')) with check (public.has_perm(''catalog''))', t);
  end loop;
end $$;

-- tasks: owners all; others need Tasks, and only their own or assigned tasks
drop policy if exists tasks_own_or_assigned on public.tasks;
create policy tasks_own_or_assigned on public.tasks for all to authenticated
  using (public.has_perm('tasks') and (user_id = auth.uid() or assigned_to = auth.uid()))
  with check (public.has_perm('tasks') and (user_id = auth.uid() or assigned_to = auth.uid()));

-- job photos go with Jobs
alter policy "Authenticated users can delete job photos" on storage.objects using (bucket_id = 'job-photos' and public.has_perm('jobs'));
alter policy "Authenticated users can list job photos" on storage.objects using (bucket_id = 'job-photos' and public.has_perm('jobs'));
alter policy "Authenticated users can upload job photos" on storage.objects with check (bucket_id = 'job-photos' and public.has_perm('jobs'));

-- users: nobody may change user rows from the browser (only the owner-only manage-user /
-- create-user functions can). Lock down the broad default grants.
revoke insert, update, delete, truncate on public.users from anon, authenticated;
revoke all on public.users from anon;

-- removing a user keeps their tasks (owners still see them)
alter table public.tasks drop constraint if exists tasks_user_id_fkey;
alter table public.tasks add constraint tasks_user_id_fkey foreign key (user_id) references auth.users(id) on delete set null;
alter table public.tasks drop constraint if exists tasks_assigned_to_fkey;
alter table public.tasks add constraint tasks_assigned_to_fkey foreign key (assigned_to) references auth.users(id) on delete set null;

-- Let open apps hear about access changes right away (RLS still limits each
-- worker to their own row; owners see all).
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='users') then
    alter publication supabase_realtime add table public.users;
  end if;
end $$;
