-- Hourly 24-hour appointment reminders.
-- A random shared secret lives in Vault; only the cron job and the
-- send-reminders edge function (via service role) can read it.

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'reminder_cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'),
      'reminder_cron_secret', 'Shared secret between pg_cron and send-reminders');
  end if;
end $$;

create or replace function public.reminder_cron_secret()
returns text
language sql
security definer
set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret' limit 1
$$;
revoke all on function public.reminder_cron_secret() from public, anon, authenticated;
grant execute on function public.reminder_cron_secret() to service_role;

create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'send-appointment-reminders';
select cron.schedule(
  'send-appointment-reminders',
  '5 * * * *',
  $cron$
  select net.http_post(
    url := 'https://fdavbmudszjoqbmxvump.supabase.co/functions/v1/send-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $cron$
);
