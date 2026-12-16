-- Separate completed-job emails: receipt (paid) and invoice (unpaid).
alter table public.settings add column if not exists email_tpl_invoice text default '';

update public.settings set
  email_tpl_receipt = E'Hi {{firstName}},\n\nThank you for your business!\n\nYour receipt is attached.\n\nIf you have a moment, we''d greatly appreciate a Google review. It means a lot to a small business like ours.\n\n{{reviewButton}}',
  email_tpl_invoice = E'Hi {{firstName}},\n\nThank you for your business!\n\nYour invoice is attached.\n\nPayment options:\nZelle: office@kleanventz.com\nChecks can be mailed to: PO Box 1062, Jackson, NJ 08527\n\nIf you have a moment, we''d greatly appreciate a Google review. It means a lot to a small business like ours.\n\n{{reviewButton}}'
where id = 1;
