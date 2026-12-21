-- Cancelled jobs stay on record with a reason (status = 'cancelled'); the
-- appointment reminder only goes to status = 'scheduled', so they get none.
-- completed_email_sent_at records when the receipt/invoice email really went out.
alter table public.jobs add column if not exists cancel_reason text;
alter table public.jobs add column if not exists cancelled_at timestamptz;
alter table public.jobs add column if not exists completed_email_sent_at timestamptz;
