-- Service description printed under the service on receipts/invoices; check number for check
-- payments; per-job switch for attaching job photos to the customer's email (off by default).
alter table public.services add column if not exists description text;
alter table public.jobs add column if not exists check_number text;
alter table public.jobs add column if not exists email_photos boolean not null default false;
