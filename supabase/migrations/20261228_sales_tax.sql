-- NJ sales tax: rate kept in settings, and each job stores the rate and amount it was charged.
-- Jobs completed before this have no tax_amount and stay as they were.
alter table public.settings add column if not exists sales_tax_rate numeric not null default 6.625 check (sales_tax_rate >= 0 and sales_tax_rate < 100);
alter table public.jobs add column if not exists tax_rate numeric;
alter table public.jobs add column if not exists tax_amount numeric;
-- Per-job switch: on by default, turn off for out-of-state jobs.
alter table public.jobs add column if not exists charge_tax boolean not null default true;
