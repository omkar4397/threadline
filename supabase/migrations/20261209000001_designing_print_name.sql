-- Designing lines can carry the print name (free text), like fabric lines
-- carry the fabric name.
update public.pricing_item_types
set detail = 'text'
where name = 'Designing' and detail = 'none';

create or replace function public.seed_default_pricing_lists(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.pricing_item_types (user_id, name, default_unit, detail, sort_order)
  values
    (p_user_id, 'Fabric cost', 'metre', 'text', 1),
    (p_user_id, 'Designing', 'design', 'text', 2),
    (p_user_id, 'Sampling', 'piece', 'product', 3),
    (p_user_id, 'Production', 'piece', 'product', 4),
    (p_user_id, 'Courier', 'shipment', 'none', 5)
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
