create function public.app_user_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select u.id from public.users u
  where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')) and u.active limit 1
$$;
create function public.app_role() returns text
language sql stable security definer set search_path = '' as $$
  select u.role from public.users u
  where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')) and u.active limit 1
$$;
create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.app_role() = 'admin', false) $$;
create function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.app_role() in ('admin','accountant'), false) $$;
create function public.has_branch(p_branch uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (
    select 1 from public.user_branches ub
    where ub.user_id = public.app_user_id() and ub.branch_id = p_branch) $$;
create function public.can_access_session(p_session uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sessions s where s.id = p_session and public.has_branch(s.branch_id)) $$;
create function public.can_access_snapshot(p_snapshot uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.snapshots n where n.id = p_snapshot and public.can_access_session(n.session_id)) $$;
create function public.can_count(p_session uuid, p_round int) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.app_user_id() is not null and exists (
    select 1 from public.sessions s
    where s.id = p_session and s.status = 'open'
      and s.current_round = p_round and public.has_branch(s.branch_id)) $$;

create function public.claim_profile() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.users;
begin
  select * into u from public.users
  where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) and active limit 1;
  if not found then return null; end if;
  update public.users set auth_id = auth.uid(), last_login_at = now() where id = u.id;
  return jsonb_build_object(
    'id', u.id, 'email', u.email, 'name', u.name, 'role', u.role, 'is_super', u.is_super,
    'branches', coalesce((select jsonb_agg(ub.branch_id) from public.user_branches ub where ub.user_id = u.id), '[]'::jsonb));
end $$;

create function public.product_count_info(p_session uuid, p_round int, p_product text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare res jsonb;
begin
  if not public.can_access_session(p_session) then raise exception 'not authorized'; end if;
  with ls as (
    select coalesce(max(seq), 0) as s from public.counts
    where session_id = p_session and round_no = p_round and product_id = p_product and mode = 'set'),
  eff as (
    select c.counter_id, c.counter_name, c.qty, c.created_at
    from public.counts c, ls
    where c.session_id = p_session and c.round_no = p_round
      and c.product_id = p_product and c.seq >= ls.s)
  select jsonb_build_object(
    'total', coalesce(sum(qty), 0),
    'counters', coalesce((
      select jsonb_agg(jsonb_build_object('name', x.counter_name, 'qty', x.q, 'last_at', x.last_at) order by x.last_at desc)
      from (select counter_name, sum(qty) as q, max(created_at) as last_at
            from eff group by counter_id, counter_name) x), '[]'::jsonb))
  into res from eff;
  return res;
end $$;

create view public.counts_effective with (security_invoker = true) as
select c.session_id, c.round_no, c.product_id,
       sum(c.qty) as qty, count(*) as ops, max(c.created_at) as last_at
from public.counts c
left join (select session_id, round_no, product_id, max(seq) as s
           from public.counts where mode = 'set' group by 1, 2, 3) ls
  using (session_id, round_no, product_id)
where c.seq >= coalesce(ls.s, 0)
group by c.session_id, c.round_no, c.product_id;

create function public.tg_protect_user() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.is_super then raise exception 'super admin cannot be deleted'; end if;
    return old;
  end if;
  new.email := lower(btrim(new.email));
  if tg_op = 'INSERT' then
    if new.is_super and auth.uid() is not null then raise exception 'cannot create a super admin'; end if;
    return new;
  end if;
  if old.is_super then
    if new.role <> old.role or new.active <> old.active or not new.is_super or new.email <> old.email then
      raise exception 'super admin is protected';
    end if;
  elsif new.is_super then
    raise exception 'cannot promote to super admin';
  end if;
  return new;
end $$;
create trigger users_protect before insert or update or delete on public.users
  for each row execute function public.tg_protect_user();

create function public.tg_set_counter() returns trigger
language plpgsql security definer set search_path = '' as $$
declare u public.users;
begin
  if auth.uid() is not null then
    select * into u from public.users
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) and active limit 1;
    if not found then raise exception 'not authorized'; end if;
    new.counter_id := u.id;
    new.counter_name := u.name;
  end if;
  return new;
end $$;
create trigger counts_set_counter before insert on public.counts
  for each row execute function public.tg_set_counter();
create trigger unknown_set_counter before insert on public.unknown_barcodes
  for each row execute function public.tg_set_counter();

create function public.tg_touch_updated() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger products_touch before insert or update on public.products
  for each row execute function public.tg_touch_updated();
create trigger product_costs_touch before insert or update on public.product_costs
  for each row execute function public.tg_touch_updated();

create function public.tg_barcode_touch_product() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.products set updated_at = now() where product_id = new.product_id;
  return null;
end $$;
create trigger product_barcodes_touch after insert or update on public.product_barcodes
  for each row execute function public.tg_barcode_touch_product();

create function public.tg_created_by() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'sessions' then
    if new.created_by is null then new.created_by := public.app_user_id(); end if;
  else
    if new.uploaded_by is null then new.uploaded_by := public.app_user_id(); end if;
  end if;
  return new;
end $$;
create trigger sessions_created_by before insert on public.sessions
  for each row execute function public.tg_created_by();
create trigger snapshots_uploaded_by before insert on public.snapshots
  for each row execute function public.tg_created_by();

create function public.tg_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r jsonb; rid text;
begin
  r := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  rid := coalesce(r ->> 'id', (r ->> 'user_id') || ':' || (r ->> 'branch_id'));
  insert into public.audit_log(actor_id, actor_email, action, table_name, row_id, detail)
  values (public.app_user_id(), auth.jwt() ->> 'email', tg_op, tg_table_name, rid,
          case when tg_op = 'UPDATE' then jsonb_build_object('old', to_jsonb(old), 'new', to_jsonb(new)) else r end);
  return null;
end $$;
create trigger users_audit after insert or delete or update of role, active, name, email on public.users
  for each row execute function public.tg_audit();
create trigger user_branches_audit after insert or delete on public.user_branches
  for each row execute function public.tg_audit();
create trigger branches_audit after insert or update or delete on public.branches
  for each row execute function public.tg_audit();
create trigger sessions_audit after insert or update of status, current_round on public.sessions
  for each row execute function public.tg_audit();
create trigger snapshots_audit after insert on public.snapshots
  for each row execute function public.tg_audit();

revoke all on function public.app_user_id(), public.app_role(), public.is_admin(), public.is_staff(),
  public.has_branch(uuid), public.can_access_session(uuid), public.can_access_snapshot(uuid),
  public.can_count(uuid, int), public.claim_profile(), public.product_count_info(uuid, int, text)
  from public, anon;
grant execute on function public.app_user_id(), public.app_role(), public.is_admin(), public.is_staff(),
  public.has_branch(uuid), public.can_access_session(uuid), public.can_access_snapshot(uuid),
  public.can_count(uuid, int), public.claim_profile(), public.product_count_info(uuid, int, text)
  to authenticated;
revoke all on function public.tg_audit(), public.tg_barcode_touch_product(), public.tg_created_by(),
  public.tg_set_counter(), public.tg_protect_user(), public.tg_touch_updated()
  from public, anon, authenticated;
