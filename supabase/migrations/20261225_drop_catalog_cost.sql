-- Per-service and per-product cost was removed from the app; job cost now
-- comes only from expenses linked to the job. Dropped at the owner's request.
alter table public.services drop column if exists cost;
alter table public.products drop column if exists cost;
