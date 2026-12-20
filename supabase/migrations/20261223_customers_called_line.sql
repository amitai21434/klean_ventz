-- Which business number the customer called (we have two lines). Follow-up
-- calls for their next service go out from the same number.
alter table public.customers add column if not exists called_line text;
alter table public.customers drop constraint if exists customers_called_line_check;
alter table public.customers add constraint customers_called_line_check check (called_line is null or called_line in ('929','732'));
