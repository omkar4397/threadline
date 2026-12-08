-- Quotes are entered in INR first. Each project has one client currency; the
-- client-currency amounts are worked out from the INR prices at the project's
-- locked rate. Existing prices are not converted: lines entered the old way
-- keep their client_rate/client_currency and are read from those until edited.

alter table public.projects
  add column client_currency char(3) not null default 'INR' check (client_currency ~ '^[A-Z]{3}$');

-- Client price per unit (or the lump sum, per price_basis) in INR.
-- Null = not set yet (unless the line still carries an old-style client_rate).
alter table public.pricing_lines
  add column client_rate_inr numeric(14, 2) check (client_rate_inr is null or client_rate_inr >= 0);

-- Give existing projects the client currency they were already quoted in
-- (the most used foreign line currency, else a foreign consulting-fee
-- currency). Only the project's display currency is set; no amounts change.
update public.projects p
set client_currency = coalesce(
  (
    select l.client_currency
    from public.pricing_lines l
    where l.project_id = p.id and l.client_currency <> 'INR'
    group by l.client_currency
    order by count(*) desc, l.client_currency
    limit 1
  ),
  case when p.consulting_fee is not null and p.consulting_fee_currency <> 'INR' then p.consulting_fee_currency end,
  'INR'
);
