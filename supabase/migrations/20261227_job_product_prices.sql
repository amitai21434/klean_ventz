-- Per-job product price, editable on the job like service prices.
alter table public.jobs add column if not exists product_prices jsonb not null default '{}'::jsonb;
