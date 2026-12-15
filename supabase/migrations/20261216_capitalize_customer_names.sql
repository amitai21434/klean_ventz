-- Capitalize the first letter of each word (after a space or hyphen) in customer
-- first/last names and the company/landlord contact name, on every insert and update.
-- The rest of each word is left alone, so "McDonald" and "DeLuca" stay as typed.
create or replace function public.capitalize_words(t text)
returns text language plpgsql immutable as $$
declare out text := ''; ch text; prev text := ' '; i int;
begin
  if t is null then return null; end if;
  for i in 1..char_length(t) loop
    ch := substr(t, i, 1);
    if prev in (' ', '-', E'\t') then out := out || upper(ch); else out := out || ch; end if;
    prev := ch;
  end loop;
  return out;
end $$;

create or replace function public.customers_capitalize_names()
returns trigger language plpgsql as $$
begin
  new.first_name   := public.capitalize_words(new.first_name);
  new.last_name    := public.capitalize_words(new.last_name);
  new.contact_name := public.capitalize_words(new.contact_name);
  return new;
end $$;

drop trigger if exists customers_capitalize_names on public.customers;
create trigger customers_capitalize_names
  before insert or update of first_name, last_name, contact_name on public.customers
  for each row execute function public.customers_capitalize_names();

-- Fix names already saved (the trigger does the work), then refresh the customer name
-- copied onto their jobs when it only differed by capitalization.
update public.customers set first_name = first_name, last_name = last_name, contact_name = contact_name
where first_name ~ '(^|[\s-])[a-z]' or last_name ~ '(^|[\s-])[a-z]' or contact_name ~ '(^|[\s-])[a-z]';

update public.jobs j
set customer_name = coalesce(nullif(trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')), ''), nullif(c.contact_name,''), 'Customer')
from public.customers c
where c.id = j.customer_id
  and lower(j.customer_name) = lower(coalesce(nullif(trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')), ''), nullif(c.contact_name,''), 'Customer'))
  and j.customer_name <> coalesce(nullif(trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')), ''), nullif(c.contact_name,''), 'Customer');
