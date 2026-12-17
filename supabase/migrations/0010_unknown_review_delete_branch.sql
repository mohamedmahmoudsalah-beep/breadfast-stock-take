-- 0010: (1) scanned-but-unknown barcodes become a review list for the accountant/admin,
--       (2) an admin can delete a branch.
--
-- (1) A counter who scans a barcode that is not in the catalog can now save the quantity (any role). The row lands in
--     unknown_barcodes with status 'open'. Staff then, per barcode: LINK it to an existing product (the quantity is added
--     to that product), DELETE it, or just leave it (stays open and keeps showing in the Missing SYS export).
alter table public.unknown_barcodes
  add column status text not null default 'open' check (status in ('open', 'linked')),
  add column linked_product_id text,
  add column resolved_by uuid references public.users(id) on delete set null,
  add column resolved_at timestamptz;
create index unknown_open_idx on public.unknown_barcodes(session_id) where status = 'open';

-- a client can never insert an already-"linked" row
create or replace function public.tg_set_counter() returns trigger
language plpgsql security definer set search_path = '' as $$
declare u public.users; pn text;
begin
  if auth.uid() is not null then
    select * into u from public.users
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) and active limit 1;
    if not found then raise exception 'not authorized'; end if;
    new.counter_id := u.id;
    new.counter_name := u.name;
    if new.person_id is not null then
      select p.name into pn from public.counter_people p where p.id = new.person_id and p.user_id = u.id;
      if pn is null then raise exception 'unknown person'; end if;
      new.counter_name := pn;
    end if;
  end if;
  if tg_table_name = 'counts' then
    new.is_admin_edit := coalesce(current_setting('app.admin_edit', true), '') = 'on';
  else
    new.status := 'open';
    new.linked_product_id := null;
    new.resolved_by := null;
    new.resolved_at := null;
  end if;
  return new;
end $$;
revoke all on function public.tg_set_counter() from public, anon, authenticated;

-- Link every open row of one barcode to a product. The total is added (mode 'add') to the round where that product's
-- count lives: its highest counted round, or (never counted) the highest round the barcode was scanned in.
create function public.link_unknown(p_session uuid, p_barcode text, p_product text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.sessions; me uuid; total numeric; n int; r int; sq bigint;
begin
  if not public.is_staff() then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session;
  if not found or not public.has_branch(s.branch_id) then raise exception 'not authorized'; end if;
  if s.status <> 'open' then raise exception 'session is closed'; end if;
  if not exists (select 1 from public.products p where p.product_id = p_product) then raise exception 'unknown product'; end if;
  select coalesce(sum(u.qty), 0), count(*), max(u.round_no) into total, n, r
  from public.unknown_barcodes u where u.session_id = p_session and u.barcode = p_barcode and u.status = 'open';
  if n = 0 then raise exception 'nothing to link'; end if;
  r := coalesce((select max(c.round_no) from public.counts c where c.session_id = p_session and c.product_id = p_product), r);
  me := public.app_user_id();
  perform set_config('app.admin_edit', 'on', true);
  insert into public.counts(session_id, round_no, product_id, qty, mode, counter_id, counter_name, barcode, client_op_id, client_ts)
  values (p_session, r, p_product, total, 'add', me, 'linked', p_barcode, gen_random_uuid(), now())
  returning seq into sq;
  perform set_config('app.admin_edit', '', true);
  update public.unknown_barcodes set status = 'linked', linked_product_id = p_product, resolved_by = me, resolved_at = now()
  where session_id = p_session and barcode = p_barcode and status = 'open';
  insert into public.audit_log(actor_id, actor_email, action, table_name, row_id, detail)
  values (me, auth.jwt() ->> 'email', 'LINK_UNKNOWN', 'unknown_barcodes', p_barcode,
          jsonb_build_object('session_id', p_session, 'product_id', p_product, 'qty', total, 'rows', n, 'round', r));
  return jsonb_build_object('qty', total, 'rows', n, 'round', r);
end $$;

create function public.delete_unknown(p_session uuid, p_barcode text) returns int
language plpgsql security definer set search_path = '' as $$
declare s public.sessions; n int;
begin
  if not public.is_staff() then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session;
  if not found or not public.has_branch(s.branch_id) then raise exception 'not authorized'; end if;
  delete from public.unknown_barcodes where session_id = p_session and barcode = p_barcode and status = 'open';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'nothing to delete'; end if;
  insert into public.audit_log(actor_id, actor_email, action, table_name, row_id, detail)
  values (public.app_user_id(), auth.jwt() ->> 'email', 'DELETE_UNKNOWN', 'unknown_barcodes', p_barcode,
          jsonb_build_object('session_id', p_session, 'rows', n));
  return n;
end $$;

-- the dashboard counter shows only what still needs a look
create or replace function public.session_progress(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.sessions; res jsonb;
begin
  if not (public.is_staff() and public.can_access_session(p_session)) then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session;
  select jsonb_build_object(
    'round', s.current_round,
    'counters', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.actor, 'name', t.counter_name, 'items', t.items,
                                          'ops', t.ops, 'last_at', t.last_at) order by t.last_at desc)
      from (select coalesce(person_id, counter_id) as actor, counter_name, count(distinct product_id) as items, count(*) as ops, max(created_at) as last_at
            from public.counts where session_id = p_session and round_no = s.current_round
            group by coalesce(person_id, counter_id), counter_name) t), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object('name', r.counter_name, 'product', r.pname, 'qty', r.qty,
                                          'mode', r.mode, 'stand', r.stand_number, 'at', r.created_at) order by r.created_at desc)
      from (select c.counter_name, coalesce(p.name, c.product_id) as pname, c.qty, c.mode, c.stand_number, c.created_at
            from public.counts c left join public.products p on p.product_id = c.product_id
            where c.session_id = p_session order by c.created_at desc limit 15) r), '[]'::jsonb),
    'unknown', (select count(distinct u.barcode) from public.unknown_barcodes u where u.session_id = p_session and u.status = 'open')
  ) into res;
  return res;
end $$;

-- ---------- (2) delete a branch ----------
-- No sessions: any admin. With sessions: super admin only and p_force = true (it deletes those sessions and all their counts).
create function public.delete_branch(p_id uuid, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare b public.branches; sids uuid[]; n_sessions int; n_counts int := 0; n_unknown int := 0; snaps text[];
begin
  if not public.is_admin() then raise exception 'not authorized'; end if;
  select * into b from public.branches where id = p_id;
  if not found then raise exception 'branch not found'; end if;
  select coalesce(array_agg(s.id), '{}') into sids from public.sessions s where s.branch_id = p_id;
  n_sessions := coalesce(array_length(sids, 1), 0);
  if n_sessions > 0 then
    if not p_force then raise exception 'branch has sessions: %', n_sessions; end if;
    if not exists (select 1 from public.users u where u.id = public.app_user_id() and u.is_super) then
      raise exception 'only the super admin can delete a branch that has sessions';
    end if;
    select coalesce(array_agg(n.id::text), '{}') into snaps from public.snapshots n where n.session_id = any (sids);
    delete from public.counts where session_id = any (sids);
    get diagnostics n_counts = row_count;
    delete from public.unknown_barcodes where session_id = any (sids);
    get diagnostics n_unknown = row_count;
    delete from public.audit_log
    where (table_name = 'sessions' and row_id = any (select x::text from unnest(sids) x))
       or (table_name = 'snapshots' and row_id = any (snaps))
       or (detail ->> 'session_id') = any (select x::text from unnest(sids) x);
    delete from public.sessions where id = any (sids);
  end if;
  delete from public.branches where id = p_id; -- user_branches and schedules cascade
  insert into public.audit_log(actor_id, actor_email, action, table_name, row_id, detail)
  values (public.app_user_id(), auth.jwt() ->> 'email', 'DELETE_BRANCH', 'branches', p_id::text,
          jsonb_build_object('name', b.name, 'sessions', n_sessions, 'counts', n_counts, 'unknown', n_unknown));
  return jsonb_build_object('sessions', n_sessions, 'counts', n_counts, 'unknown', n_unknown);
end $$;

revoke all on function public.link_unknown(uuid, text, text), public.delete_unknown(uuid, text), public.delete_branch(uuid, boolean) from public, anon;
grant execute on function public.link_unknown(uuid, text, text), public.delete_unknown(uuid, text), public.delete_branch(uuid, boolean) to authenticated;

-- ---------- (3) edit the system pull (snapshot) ----------
-- Merge a (small) file into the CURRENT snapshot: products in the file get the file's system qty (added if they were not
-- in the pull); everything else is untouched. Replacing the whole pull stays what a normal upload does (a new version).
create function public.update_snapshot_items(p_session uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.sessions; snap uuid; n_upd int; n_add int; n_all int; n_valid int;
begin
  if not public.is_staff() then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session;
  if not found or not public.has_branch(s.branch_id) then raise exception 'not authorized'; end if;
  if s.status <> 'open' then raise exception 'session is closed'; end if;
  select n.id into snap from public.snapshots n where n.session_id = p_session order by n.version desc limit 1;
  if snap is null then raise exception 'no system snapshot uploaded yet'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'invalid items'; end if;
  create temp table _snap_in(product_id text primary key, system_qty numeric(14,3) not null) on commit drop;
  insert into _snap_in
  select x.product_id, sum(x.system_qty) from jsonb_to_recordset(p_items) as x(product_id text, system_qty numeric)
  where x.product_id is not null and btrim(x.product_id) <> '' and x.system_qty is not null group by x.product_id;
  select count(*) into n_all from _snap_in;
  select count(*) into n_valid from jsonb_to_recordset(p_items) as x(product_id text, system_qty numeric)
  where x.product_id is not null and btrim(x.product_id) <> '' and x.system_qty is not null;
  select count(*) into n_upd from _snap_in i join public.snapshot_items si on si.snapshot_id = snap and si.product_id = i.product_id;
  n_add := n_all - n_upd;
  insert into public.snapshot_items(snapshot_id, product_id, system_qty)
  select snap, i.product_id, i.system_qty from _snap_in i
  on conflict (snapshot_id, product_id) do update set system_qty = excluded.system_qty;
  update public.snapshots set row_count = (select count(*) from public.snapshot_items where snapshot_id = snap) where id = snap;
  insert into public.audit_log(actor_id, actor_email, action, table_name, row_id, detail)
  values (public.app_user_id(), auth.jwt() ->> 'email', 'UPDATE_SNAPSHOT_ITEMS', 'snapshot_items', snap::text,
          jsonb_build_object('session_id', p_session, 'updated', n_upd, 'added', n_add));
  return jsonb_build_object('updated', n_upd, 'added', n_add, 'merged', n_valid - n_all, 'skipped', jsonb_array_length(p_items) - n_valid);
end $$;

-- categories for the stock-edit search
create function public.list_categories() returns table(internal_category text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'not authorized'; end if;
  return query select distinct p.internal_category from public.products p where p.internal_category is not null and p.internal_category <> '' order by 1;
end $$;

revoke all on function public.update_snapshot_items(uuid, jsonb), public.list_categories() from public, anon;
grant execute on function public.update_snapshot_items(uuid, jsonb), public.list_categories() to authenticated;
