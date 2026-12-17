-- 0011: the CATEGORY of an item now comes from the system pull (snapshot) — it is more accurate than the product list.
-- The snapshot upload can carry a category column; every report / check list / conflict list / search prefers the pull's
-- category and falls back to products.internal_category when the pull has none (old pulls keep working).
alter table public.snapshot_items add column internal_category text;

create or replace function public.session_results(p_session uuid)
returns table(product_id text, name text, internal_category text, barcode text,
              system_qty numeric, counted_qty numeric, variance numeric, cost numeric,
              status text, last_round int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.is_staff() and public.can_access_session(p_session)) then
    raise exception 'not authorized';
  end if;
  return query
  with snap as (select n.id from public.snapshots n where n.session_id = p_session order by n.version desc limit 1),
  sysq as (select si.product_id as pid, si.system_qty as sq, si.internal_category as cat
           from public.snapshot_items si join snap on si.snapshot_id = snap.id),
  fin as (select distinct on (e.product_id) e.product_id as pid, e.round_no as rn, e.qty as cq
          from public.counts_effective e where e.session_id = p_session
          order by e.product_id, e.round_no desc),
  j as (select coalesce(s.pid, f.pid) as pid, s.sq, s.cat, f.cq, f.rn, (s.pid is not null) as in_sys
        from sysq s full outer join fin f on f.pid = s.pid)
  select j.pid, coalesce(p.name, '?')::text, coalesce(nullif(btrim(j.cat), ''), p.internal_category), p.barcode,
         coalesce(j.sq, 0), coalesce(j.cq, 0), coalesce(j.cq, 0) - coalesce(j.sq, 0),
         coalesce(c.cost, 0),
         (case when not j.in_sys then 'missing_sys'
               when j.cq is null then 'not_counted'
               when j.cq > j.sq then 'increase'
               when j.cq < j.sq then 'decrease'
               else 'matched' end)::text,
         j.rn
  from j
  left join public.products p on p.product_id = j.pid
  left join public.product_costs c on c.product_id = j.pid
  where not (j.in_sys and j.cq is null and j.sq = 0);
end $$;

create or replace function public.round_compare(p_session uuid)
returns table(product_id text, name text, internal_category text, round_no int, qty numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.is_staff() and public.can_access_session(p_session)) then raise exception 'not authorized'; end if;
  return query
  with snap as (select n.id from public.snapshots n where n.session_id = p_session order by n.version desc limit 1)
  select e.product_id, coalesce(p.name, '?')::text, coalesce(nullif(btrim(si.internal_category), ''), p.internal_category), e.round_no, e.qty
  from public.counts_effective e
  left join public.products p on p.product_id = e.product_id
  left join snap on true
  left join public.snapshot_items si on si.snapshot_id = snap.id and si.product_id = e.product_id
  where e.session_id = p_session;
end $$;

create or replace function public.recount_items(p_session uuid)
returns table(product_id text, name text, internal_category text, barcode text, image_url text, kind text, dir text, prev_qty numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare s public.sessions; me uuid;
begin
  if not public.can_access_session(p_session) then raise exception 'not authorized'; end if;
  me := public.app_user_id();
  select * into s from public.sessions where id = p_session;
  return query
  with prev as (
    select distinct on (e.product_id) e.product_id as pid, e.qty as q
    from public.counts_effective e
    where e.session_id = p_session and e.round_no < s.current_round
    order by e.product_id, e.round_no desc),
  snap as (select n.id from public.snapshots n where n.session_id = p_session order by n.version desc limit 1)
  select ri.product_id, coalesce(p.name, '?')::text, coalesce(nullif(btrim(si.internal_category), ''), p.internal_category), p.barcode, p.image_url, ri.kind, ri.dir, pv.q
  from public.round_items ri
  left join public.products p on p.product_id = ri.product_id
  left join snap on true
  left join public.snapshot_items si on si.snapshot_id = snap.id and si.product_id = ri.product_id
  left join prev pv on pv.pid = ri.product_id
  where ri.session_id = p_session and ri.round_no = s.current_round
    and (public.is_staff() or ri.assigned_to is null or ri.assigned_to = me)
  order by ri.product_id;
end $$;

create or replace function public.round_conflicts(p_session uuid)
returns table(product_id text, name text, internal_category text, counter_name text, qty numeric, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare s public.sessions;
begin
  if not (public.is_staff() and public.can_access_session(p_session)) then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session;
  return query
  with live as (
    select c.seq, c.product_id, coalesce(c.person_id, c.counter_id) as actor, c.counter_name, c.mode, c.qty, c.created_at
    from public.counts c
    left join public.count_resolutions cr
      on cr.session_id = c.session_id and cr.round_no = c.round_no and cr.product_id = c.product_id
    where c.session_id = p_session and c.round_no = s.current_round and c.seq > coalesce(cr.after_seq, 0)),
  multi as (select l.product_id as pid from live l group by l.product_id having count(distinct l.actor) > 1),
  lastset as (select l.product_id as pid, l.actor as aid, max(l.seq) as sq from live l where l.mode = 'set' group by 1, 2),
  snap as (select n.id from public.snapshots n where n.session_id = p_session order by n.version desc limit 1)
  select l.product_id, coalesce(p.name, '?')::text, coalesce(nullif(btrim(si.internal_category), ''), p.internal_category), l.counter_name,
         sum(l.qty) filter (where l.seq >= coalesce(ls.sq, 0)), max(l.created_at)
  from live l
  join multi m on m.pid = l.product_id
  left join lastset ls on ls.pid = l.product_id and ls.aid = l.actor
  left join public.products p on p.product_id = l.product_id
  left join snap on true
  left join public.snapshot_items si on si.snapshot_id = snap.id and si.product_id = l.product_id
  group by l.product_id, p.name, p.internal_category, si.internal_category, l.actor, l.counter_name
  order by l.product_id, l.counter_name;
end $$;

-- merging a file into the pull can carry the category too (only a non-empty value overwrites)
create or replace function public.update_snapshot_items(p_session uuid, p_items jsonb) returns jsonb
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
  create temp table _snap_in(product_id text primary key, system_qty numeric(14,3) not null, internal_category text) on commit drop;
  insert into _snap_in
  select x.product_id, sum(x.system_qty), max(nullif(btrim(x.internal_category), ''))
  from jsonb_to_recordset(p_items) as x(product_id text, system_qty numeric, internal_category text)
  where x.product_id is not null and btrim(x.product_id) <> '' and x.system_qty is not null group by x.product_id;
  select count(*) into n_all from _snap_in;
  select count(*) into n_valid from jsonb_to_recordset(p_items) as x(product_id text, system_qty numeric)
  where x.product_id is not null and btrim(x.product_id) <> '' and x.system_qty is not null;
  select count(*) into n_upd from _snap_in i join public.snapshot_items si on si.snapshot_id = snap and si.product_id = i.product_id;
  n_add := n_all - n_upd;
  insert into public.snapshot_items(snapshot_id, product_id, system_qty, internal_category)
  select snap, i.product_id, i.system_qty, i.internal_category from _snap_in i
  on conflict (snapshot_id, product_id) do update
    set system_qty = excluded.system_qty,
        internal_category = coalesce(excluded.internal_category, public.snapshot_items.internal_category);
  update public.snapshots set row_count = (select count(*) from public.snapshot_items where snapshot_id = snap) where id = snap;
  insert into public.audit_log(actor_id, actor_email, action, table_name, row_id, detail)
  values (public.app_user_id(), auth.jwt() ->> 'email', 'UPDATE_SNAPSHOT_ITEMS', 'snapshot_items', snap::text,
          jsonb_build_object('session_id', p_session, 'updated', n_upd, 'added', n_add));
  return jsonb_build_object('updated', n_upd, 'added', n_add, 'merged', n_valid - n_all, 'skipped', jsonb_array_length(p_items) - n_valid);
end $$;

-- categories of THIS session's pull (falls back to the product list for items the pull has no category for)
drop function public.list_categories();
create function public.list_categories(p_session uuid) returns table(internal_category text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.is_staff() and public.can_access_session(p_session)) then raise exception 'not authorized'; end if;
  return query
  with snap as (select n.id from public.snapshots n where n.session_id = p_session order by n.version desc limit 1)
  select distinct coalesce(nullif(btrim(si.internal_category), ''), p.internal_category) as c
  from snap join public.snapshot_items si on si.snapshot_id = snap.id
  left join public.products p on p.product_id = si.product_id
  where coalesce(nullif(btrim(si.internal_category), ''), p.internal_category) is not null
  order by 1;
end $$;

-- search for the stock editor: code / name / barcode and/or category (the pull's category wins), with the current system qty
create function public.search_stock(p_session uuid, p_term text, p_cat text, p_limit int default 50)
returns table(product_id text, name text, internal_category text, system_qty numeric)
language plpgsql stable security definer set search_path = '' as $$
declare snap uuid; t text := btrim(coalesce(p_term, '')); pat text;
begin
  if not (public.is_staff() and public.can_access_session(p_session)) then raise exception 'not authorized'; end if;
  select n.id into snap from public.snapshots n where n.session_id = p_session order by n.version desc limit 1;
  pat := '%' || replace(replace(replace(t, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
  select p.product_id, p.name, coalesce(nullif(btrim(si.internal_category), ''), p.internal_category) as cat, si.system_qty
  from public.products p
  left join public.snapshot_items si on si.snapshot_id = snap and si.product_id = p.product_id
  where (coalesce(btrim(p_cat), '') = '' or coalesce(nullif(btrim(si.internal_category), ''), p.internal_category) = p_cat)
    and (t = '' or p.product_id ilike pat or p.name ilike pat or p.barcode = t
         or exists (select 1 from public.product_barcodes b where b.product_id = p.product_id and b.barcode = t))
  order by (si.system_qty is null), p.name
  limit greatest(1, least(coalesce(p_limit, 50), 500));
end $$;

revoke all on function public.update_snapshot_items(uuid, jsonb), public.list_categories(uuid), public.search_stock(uuid, text, text, int) from public, anon;
grant execute on function public.update_snapshot_items(uuid, jsonb), public.list_categories(uuid), public.search_stock(uuid, text, text, int) to authenticated;
