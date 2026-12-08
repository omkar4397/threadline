-- Step 2 of the quote sheet: paying vendors against quote lines.
--
-- A payment is an ordinary expense. Its amount can be split across one or
-- more quote lines of the same project (expense_allocations); whatever is not
-- allocated stays a plain project expense. Each expense can say which account
-- it was paid from. Lines can be "actual cost" (courier and similar): their
-- cost is whatever has been paid, until they are marked done.

-- Accounts money is paid from / received in ------------------------------------
create table public.payment_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  sort_order integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index payment_accounts_user_name_key on public.payment_accounts (user_id, lower(name));

create trigger payment_accounts_updated_at before update on public.payment_accounts
  for each row execute function public.set_updated_at();

alter table public.payment_accounts enable row level security;
revoke all on public.payment_accounts from anon;

create policy "Owner can read payment accounts" on public.payment_accounts
  for select to authenticated using (user_id = (select auth.uid()));
create policy "Owner can insert payment accounts" on public.payment_accounts
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "Owner can update payment accounts" on public.payment_accounts
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Owner can delete payment accounts" on public.payment_accounts
  for delete to authenticated using (user_id = (select auth.uid()));

-- Free text, so an account can be typed without adding it to the list first;
-- the list only offers suggestions. Renaming an account doesn't rewrite history.
alter table public.expenses
  add column paid_from text check (paid_from is null or length(trim(paid_from)) between 1 and 60);

-- Actual-cost lines ----------------------------------------------------------------
create type public.pricing_cost_basis as enum ('agreed', 'actual');

alter table public.pricing_item_types
  add column cost_basis public.pricing_cost_basis not null default 'agreed';

-- agreed: the vendor price is the agreed amount, payments are checked against it.
-- actual: the cost is what has been paid (to any number of shippers); `done`
-- says no more payments are expected.
alter table public.pricing_lines
  add column cost_basis public.pricing_cost_basis not null default 'agreed',
  add column done boolean not null default false;

-- New courier lines default to actual cost; existing lines are left as entered.
update public.pricing_item_types set cost_basis = 'actual' where lower(name) like 'courier%';

-- Splitting a payment across quote lines -------------------------------------------
create table public.expense_allocations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  expense_id uuid not null references public.expenses (id) on delete cascade,
  pricing_line_id uuid not null references public.pricing_lines (id) on delete cascade,
  amount numeric(12, 2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  unique (expense_id, pricing_line_id)
);
create index expense_allocations_user_id_idx on public.expense_allocations (user_id);
create index expense_allocations_line_idx on public.expense_allocations (pricing_line_id);

alter table public.expense_allocations enable row level security;
revoke all on public.expense_allocations from anon;

-- Both ends must be the owner's and in the same project.
create policy "Owner can read expense allocations" on public.expense_allocations
  for select to authenticated using (user_id = (select auth.uid()));
create policy "Owner can insert expense allocations" on public.expense_allocations
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.expenses e join public.pricing_lines l on l.project_id = e.project_id
      where e.id = expense_allocations.expense_id and l.id = expense_allocations.pricing_line_id
        and e.user_id = (select auth.uid()) and l.user_id = (select auth.uid())
    )
  );
create policy "Owner can update expense allocations" on public.expense_allocations
  for update to authenticated using (user_id = (select auth.uid())) with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.expenses e join public.pricing_lines l on l.project_id = e.project_id
      where e.id = expense_allocations.expense_id and l.id = expense_allocations.pricing_line_id
        and e.user_id = (select auth.uid()) and l.user_id = (select auth.uid())
    )
  );
create policy "Owner can delete expense allocations" on public.expense_allocations
  for delete to authenticated using (user_id = (select auth.uid()));

-- An expense can't be split into more than its amount, and its lines must stay
-- in its project. Checked at commit, so an expense and its split can be
-- changed together in any order.
create or replace function public.check_expense_allocations()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_expense_id uuid;
  v_amount numeric;
  v_project uuid;
  v_total numeric;
begin
  -- Separate branches: NEW only has the columns of the table that fired.
  if tg_table_name = 'expenses' then
    v_expense_id := new.id;
  else
    v_expense_id := new.expense_id;
  end if;
  select amount, project_id into v_amount, v_project from public.expenses where id = v_expense_id;
  if not found then
    return null;
  end if;
  select coalesce(sum(amount), 0) into v_total from public.expense_allocations where expense_id = v_expense_id;
  if v_total > v_amount then
    raise exception 'The amounts on quote lines (%) add up to more than the payment (%).', v_total, v_amount
      using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from public.expense_allocations a join public.pricing_lines l on l.id = a.pricing_line_id
    where a.expense_id = v_expense_id and l.project_id <> v_project
  ) then
    raise exception 'A payment can only be split across quote lines of its own project.'
      using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

create constraint trigger expense_allocations_check
  after insert or update on public.expense_allocations
  deferrable initially deferred
  for each row execute function public.check_expense_allocations();

create constraint trigger expenses_allocations_check
  after update of amount, project_id on public.expenses
  deferrable initially deferred
  for each row execute function public.check_expense_allocations();

-- Saves an expense and its split in one transaction. Runs with the caller's
-- privileges, so RLS applies. p_id null = new expense. Returns the expense id.
-- task_id is left as it is on existing expenses (task links are hidden, not removed).
create or replace function public.save_expense(p_id uuid, p_values jsonb, p_allocations jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_id is null then
    insert into public.expenses (project_id, amount, spent_on, category_id, vendor_id, designer_id, description, paid_from)
    values (
      (p_values ->> 'project_id')::uuid,
      (p_values ->> 'amount')::numeric,
      coalesce((p_values ->> 'spent_on')::date, current_date),
      (p_values ->> 'category_id')::uuid,
      (p_values ->> 'vendor_id')::uuid,
      (p_values ->> 'designer_id')::uuid,
      nullif(trim(p_values ->> 'description'), ''),
      nullif(trim(p_values ->> 'paid_from'), '')
    )
    returning id into v_id;
  else
    update public.expenses set
      project_id = (p_values ->> 'project_id')::uuid,
      amount = (p_values ->> 'amount')::numeric,
      spent_on = (p_values ->> 'spent_on')::date,
      category_id = (p_values ->> 'category_id')::uuid,
      vendor_id = (p_values ->> 'vendor_id')::uuid,
      designer_id = (p_values ->> 'designer_id')::uuid,
      description = nullif(trim(p_values ->> 'description'), ''),
      paid_from = nullif(trim(p_values ->> 'paid_from'), '')
    where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'Expense not found.' using errcode = 'no_data_found';
    end if;
  end if;

  delete from public.expense_allocations where expense_id = v_id;
  insert into public.expense_allocations (expense_id, pricing_line_id, amount)
  select v_id, a.pricing_line_id, a.amount
  from jsonb_to_recordset(coalesce(p_allocations, '[]'::jsonb)) as a(pricing_line_id uuid, amount numeric)
  where a.amount > 0;

  return v_id;
end;
$$;

revoke execute on function public.save_expense(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_expense(uuid, jsonb, jsonb) to authenticated;

-- Defaults for new accounts, and backfill ----------------------------------------
create or replace function public.seed_default_payment_accounts(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.payment_accounts (user_id, name, sort_order)
  values (p_user_id, 'Me', 1), (p_user_id, 'Sakshi', 2)
  on conflict do nothing;
end;
$$;

revoke execute on function public.seed_default_payment_accounts(uuid) from public, anon, authenticated;

create or replace function public.seed_default_pricing_lists(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.pricing_item_types (user_id, name, default_unit, detail, cost_basis, sort_order)
  values
    (p_user_id, 'Fabric cost', 'metre', 'text', 'agreed', 1),
    (p_user_id, 'Designing', 'design', 'text', 'agreed', 2),
    (p_user_id, 'Sampling', 'piece', 'product', 'agreed', 3),
    (p_user_id, 'Production', 'piece', 'product', 'agreed', 4),
    (p_user_id, 'Courier', 'shipment', 'none', 'actual', 5)
  on conflict do nothing;

  insert into public.pricing_products (user_id, name, default_unit)
  values
    (p_user_id, 'Fabric printing', 'metre'),
    (p_user_id, 'Cap', 'piece'),
    (p_user_id, 'Jacket', 'piece'),
    (p_user_id, 'Bag', 'piece'),
    (p_user_id, 'Tapestry', 'piece')
  on conflict do nothing;
end;
$$;

revoke execute on function public.seed_default_pricing_lists(uuid) from public, anon, authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.seed_default_stages(new.id);
  perform public.seed_default_expense_categories(new.id);
  perform public.seed_default_pricing_lists(new.id);
  perform public.seed_default_payment_accounts(new.id);
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

select public.seed_default_payment_accounts(id) from auth.users;
