-- Job cost now comes only from expenses linked to the job (no more per-service
-- or per-product cost). Users with Financials (but not Expenses) access get
-- the per-job totals without seeing the individual expenses.
create or replace function public.job_expense_totals()
returns table (job_id bigint, total numeric)
language sql stable security definer set search_path = public
as $$
  select e.job_id, sum(e.cost)::numeric
  from public.expenses e
  where e.job_id is not null and public.has_perm('financials','expenses')
  group by e.job_id
$$;
revoke all on function public.job_expense_totals() from public, anon;
grant execute on function public.job_expense_totals() to authenticated;
