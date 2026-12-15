-- Only logins that have a CRM profile (public.users row) may touch CRM data.
-- Previously every table allowed full access to ANY authenticated login.

create or replace function public.is_crm_user()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users where id = auth.uid());
$$;
revoke all on function public.is_crm_user() from public, anon;
grant execute on function public.is_crm_user() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['customers','jobs','lead_sources','products','reminders','services'] loop
    execute format('drop policy if exists signed_in_full_access on public.%I', t);
    execute format('drop policy if exists crm_users_full_access on public.%I', t);
    execute format('create policy crm_users_full_access on public.%I for all to authenticated using (public.is_crm_user()) with check (public.is_crm_user())', t);
  end loop;
end $$;

-- settings: every CRM user reads (business info, templates, own pay rate); only owners change it
drop policy if exists signed_in_full_access on public.settings;
drop policy if exists crm_users_read_settings on public.settings;
drop policy if exists owners_write_settings on public.settings;
create policy crm_users_read_settings on public.settings for select to authenticated using (public.is_crm_user());
create policy owners_write_settings on public.settings for all to authenticated using (public.is_owner()) with check (public.is_owner());

-- tasks: owners see all; technicians only tasks they created or that are assigned to them
drop policy if exists signed_in_full_access on public.tasks;
drop policy if exists tasks_owner_all on public.tasks;
drop policy if exists tasks_own_or_assigned on public.tasks;
create policy tasks_owner_all on public.tasks for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy tasks_own_or_assigned on public.tasks for all to authenticated
  using (public.is_crm_user() and (user_id = auth.uid() or assigned_to = auth.uid()))
  with check (public.is_crm_user() and (user_id = auth.uid() or assigned_to = auth.uid()));

-- job photos: CRM users only
alter policy "Authenticated users can delete job photos" on storage.objects using (bucket_id = 'job-photos' and public.is_crm_user());
alter policy "Authenticated users can list job photos" on storage.objects using (bucket_id = 'job-photos' and public.is_crm_user());
alter policy "Authenticated users can upload job photos" on storage.objects with check (bucket_id = 'job-photos' and public.is_crm_user());
