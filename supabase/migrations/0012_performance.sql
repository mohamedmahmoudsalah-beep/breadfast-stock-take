-- 0012: performance for a count day with 100+ people on the app at once.
--
-- Measured on a count-day sized data set (47k products, 150k counts, 10 open sessions):
--  * every catalog page (1000 products) cost ~250 ms and read all 47k rows: the products policy called
--    app_user_id() once PER ROW (47k function calls), and the "updated_at then product_id" order had no matching index
--    (a products upload gives every product the same updated_at, so the cursor sat inside one huge group).
--    A phone's first login downloads 47 pages -> 12 s of database time per phone.
--  * the same "function per row" pattern was in the policies of counts, products, barcodes, sessions, round_items...
-- Fix: evaluate the identity helpers ONCE per statement ((select f()) becomes an InitPlan) and add the missing indexes.

-- ---------- indexes ----------
create index if not exists products_updated_pid_idx on public.products (updated_at, product_id);
create index if not exists counts_session_created_idx on public.counts (session_id, created_at desc);
create index if not exists counts_session_product_idx on public.counts (session_id, product_id, round_no);
create index if not exists round_items_session_idx on public.round_items (session_id, round_no);
create index if not exists snapshots_session_idx on public.snapshots (session_id, version desc);
create index if not exists snapshot_items_product_idx on public.snapshot_items (snapshot_id, product_id);

-- ---------- policies: helper calls evaluated once per statement ----------
drop policy products_select on public.products;
create policy products_select on public.products for select to authenticated using ((select public.app_user_id()) is not null);
drop policy barcodes_select on public.product_barcodes;
create policy barcodes_select on public.product_barcodes for select to authenticated using ((select public.app_user_id()) is not null);

drop policy costs_staff_select on public.product_costs;
create policy costs_staff_select on public.product_costs for select to authenticated using ((select public.is_staff()));

drop policy branches_select on public.branches;
create policy branches_select on public.branches for select to authenticated using ((select public.is_admin()) or id in (select ub.branch_id from public.user_branches ub where ub.user_id = (select public.app_user_id())));

drop policy users_select on public.users;
create policy users_select on public.users for select to authenticated using ((select public.is_staff()) or id = (select public.app_user_id()));
drop policy ub_select on public.user_branches;
create policy ub_select on public.user_branches for select to authenticated using ((select public.is_staff()) or user_id = (select public.app_user_id()));

drop policy sessions_select on public.sessions;
create policy sessions_select on public.sessions for select to authenticated
  using ((select public.is_admin()) or branch_id in (select ub.branch_id from public.user_branches ub where ub.user_id = (select public.app_user_id())));

-- counts: a counter inserts rows for his own login; the check is the same, the helper results are computed once
drop policy counts_insert on public.counts;
create policy counts_insert on public.counts for insert to authenticated
  with check (counter_id = (select public.app_user_id()) and public.can_count(session_id, round_no));
drop policy counts_select on public.counts;
create policy counts_select on public.counts for select to authenticated
  using ((counter_id = (select public.app_user_id()) and round_no = public.session_round(session_id))
         or ((select public.is_staff()) and public.can_access_session(session_id)));
drop policy unknown_insert on public.unknown_barcodes;
create policy unknown_insert on public.unknown_barcodes for insert to authenticated
  with check (counter_id = (select public.app_user_id()) and public.can_count(session_id, round_no));
drop policy unknown_select on public.unknown_barcodes;
create policy unknown_select on public.unknown_barcodes for select to authenticated
  using (counter_id = (select public.app_user_id()) or ((select public.is_staff()) and public.can_access_session(session_id)));

drop policy round_items_select on public.round_items;
create policy round_items_select on public.round_items for select to authenticated
  using (public.can_access_session(session_id) and ((select public.is_staff()) or assigned_to is null or assigned_to = (select public.app_user_id())));

-- ---------- the identity helpers themselves: one lookup instead of two ----------
-- has_branch used to call is_admin() (a users lookup) and then app_user_id() (another one); can_count adds a third.
create or replace function public.has_branch(p_branch uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.users u
    where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')) and u.active
      and (u.role = 'admin' or exists (select 1 from public.user_branches ub where ub.user_id = u.id and ub.branch_id = p_branch))) $$;

create or replace function public.can_count(p_session uuid, p_round int) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.sessions s
    join public.users u on lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')) and u.active
    where s.id = p_session and s.status = 'open' and s.current_round = p_round
      and (u.role = 'admin' or exists (select 1 from public.user_branches ub where ub.user_id = u.id and ub.branch_id = s.branch_id))) $$;

create or replace function public.can_access_session(p_session uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.sessions s
    join public.users u on lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')) and u.active
    where s.id = p_session
      and (u.role = 'admin' or exists (select 1 from public.user_branches ub where ub.user_id = u.id and ub.branch_id = s.branch_id))) $$;

-- ---------- recount_state: cheaper (one pass over the round's counts) ----------
create or replace function public.recount_state(p_session uuid, p_since timestamptz default null, p_person uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare s public.sessions; me uuid;
begin
  if not public.can_access_session(p_session) then raise exception 'not authorized'; end if;
  me := public.app_user_id();
  if p_person is not null and not exists (select 1 from public.counter_people c where c.id = p_person and c.user_id = me) then
    raise exception 'unknown person';
  end if;
  select * into s from public.sessions where id = p_session;
  return (
    with done as (
      select c.product_id, bool_or(p_since is null or c.created_at > p_since) as fresh
      from public.counts c
      where c.session_id = p_session and c.round_no = s.current_round
      group by c.product_id)
    select jsonb_build_object(
      'now', now(),
      'round', s.current_round,
      'status', s.status,
      'total', (select count(*) from public.round_items ri where ri.session_id = p_session and ri.round_no = s.current_round),
      'done_total', (select count(*) from done d join public.round_items ri
                     on ri.session_id = p_session and ri.round_no = s.current_round and ri.product_id = d.product_id),
      'done', coalesce((select jsonb_agg(d.product_id) from done d where d.fresh), '[]'::jsonb),
      'locked', coalesce((
        select jsonb_agg(jsonb_build_object('product_id', cl.product_id, 'held_by', cl.user_name, 'mine', cl.actor_id = coalesce(p_person, me)))
        from public.item_claims cl
        where cl.session_id = p_session and cl.round_no = s.current_round
          and cl.claimed_at > now() - interval '5 minutes'), '[]'::jsonb)));
end $$;

-- ---------- recount_state without scanning the counts ----------
-- round_items.counted_at = when the item was last counted in its round (set by a trigger on every count). The poll every
-- counter makes becomes one small read of the round's list, whatever the number of counts is.
alter table public.round_items add column if not exists counted_at timestamptz;
update public.round_items ri set counted_at = x.last_at
from (select c.session_id, c.round_no, c.product_id, max(c.created_at) as last_at from public.counts c group by 1, 2, 3) x
where x.session_id = ri.session_id and x.round_no = ri.round_no and x.product_id = ri.product_id;

create or replace function public.tg_counts_mark_item() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.round_items set counted_at = new.created_at
  where session_id = new.session_id and round_no = new.round_no and product_id = new.product_id;
  return null;
end $$;
revoke all on function public.tg_counts_mark_item() from public, anon, authenticated;
drop trigger if exists counts_mark_item on public.counts;
create trigger counts_mark_item after insert on public.counts for each row execute function public.tg_counts_mark_item();

create or replace function public.recount_state(p_session uuid, p_since timestamptz default null, p_person uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare s public.sessions; me uuid;
begin
  if not public.can_access_session(p_session) then raise exception 'not authorized'; end if;
  me := public.app_user_id();
  if p_person is not null and not exists (select 1 from public.counter_people c where c.id = p_person and c.user_id = me) then
    raise exception 'unknown person';
  end if;
  select * into s from public.sessions where id = p_session;
  return (
    select jsonb_build_object(
      'now', now(),
      'round', s.current_round,
      'status', s.status,
      'total', count(*),
      'done_total', count(*) filter (where ri.counted_at is not null),
      'done', coalesce(jsonb_agg(ri.product_id) filter (where ri.counted_at is not null and (p_since is null or ri.counted_at > p_since)), '[]'::jsonb),
      'locked', coalesce((
        select jsonb_agg(jsonb_build_object('product_id', cl.product_id, 'held_by', cl.user_name, 'mine', cl.actor_id = coalesce(p_person, me)))
        from public.item_claims cl
        where cl.session_id = p_session and cl.round_no = s.current_round
          and cl.claimed_at > now() - interval '5 minutes'), '[]'::jsonb))
    from public.round_items ri
    where ri.session_id = p_session and ri.round_no = s.current_round);
end $$;

-- ---------- a re-upload of the product list must not make every phone download the catalog again ----------
-- Only a real change moves updated_at (the phones fetch "everything newer than my last sync").
create or replace function public.tg_touch_updated() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and tg_table_name = 'products' then
    -- (a separate IF: the column list below only exists on products)
    if (new.name, new.barcode, new.internal_category, new.active, new.image_url)
       is not distinct from (old.name, old.barcode, old.internal_category, old.active, old.image_url) then
      new.updated_at := old.updated_at;
      return new;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- ---------- the scan path: cached identity inside the counts trigger ----------
-- (kept as is: one indexed users lookup; measured at < 0.1 ms)
