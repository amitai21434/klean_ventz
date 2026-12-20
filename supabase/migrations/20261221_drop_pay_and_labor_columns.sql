-- Worker pay rates, per-job tech pay and service labor cost were removed from
-- the app. All three columns were empty when dropped.
alter table public.settings drop column if exists worker_rates;
alter table public.jobs drop column if exists tech_pay_override;
alter table public.services drop column if exists labor_cost;
