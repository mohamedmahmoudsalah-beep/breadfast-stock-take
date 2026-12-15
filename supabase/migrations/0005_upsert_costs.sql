-- p_items = [{"product_id":"..","cost":1.5|null,"price":2|null}, ...]; unknown products are skipped; null keeps the old value
create function public.upsert_costs(p_items jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.is_staff() then raise exception 'not authorized'; end if;
  with src as (
    select x.product_id, x.cost, x.price
    from jsonb_to_recordset(p_items) as x(product_id text, cost numeric, price numeric)
    where exists (select 1 from public.products p where p.product_id = x.product_id)),
  up as (
    insert into public.product_costs as pc (product_id, cost, price)
    select product_id, coalesce(cost, 0), price from src
    on conflict (product_id) do update
      set cost = coalesce((select s.cost from src s where s.product_id = pc.product_id), pc.cost),
          price = coalesce((select s.price from src s where s.product_id = pc.product_id), pc.price)
    returning 1)
  select count(*) into n from up;
  return n;
end $$;
revoke all on function public.upsert_costs(jsonb) from public, anon;
grant execute on function public.upsert_costs(jsonb) to authenticated;
