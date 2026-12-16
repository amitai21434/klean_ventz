-- 24-hour appointment reminder emails (sent by the send-reminders edge function, hourly via pg_cron)
alter table public.jobs add column if not exists reminder_sent_at timestamptz;
alter table public.settings add column if not exists email_tpl_reminder text default '';

-- moving a job to a new date/time makes it eligible for a fresh reminder
create or replace function public.jobs_reset_reminder_on_reschedule()
returns trigger language plpgsql as $$
begin
  if new.date is distinct from old.date or new.time is distinct from old.time then
    new.reminder_sent_at := null;
  end if;
  return new;
end $$;
drop trigger if exists jobs_reset_reminder_on_reschedule on public.jobs;
create trigger jobs_reset_reminder_on_reschedule before update of date, time on public.jobs
  for each row execute function public.jobs_reset_reminder_on_reschedule();

update public.settings set email_tpl_reminder = E'Hi {{firstName}},\n\nThis message is to remind you of your Dryer Vent Cleaning appointment tomorrow.\n\nWhen: {{dateLong}}, {{window}}\n\nKlean Ventz Dryer Vent Cleaning\n732-808-3637'
where id = 1 and coalesce(email_tpl_reminder,'') = '';
