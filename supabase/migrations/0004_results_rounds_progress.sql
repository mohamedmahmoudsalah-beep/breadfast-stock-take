create function public.session_round(p_session uuid) returns int
language sql stable security definer set search_path = '' as $$
  select s.current_round from public.sessions s where s.id = p_session $$;

-- counters only see their own rows of the CURRENT round (a recount never reveals round 1)
drop policy counts_select on public.counts;
create policy counts_select on public.counts for select to authenticated
  using ((counter_id = public.app_user_id() and round_no = public.session_round(session_id))
         or (public.is_staff() and public.can_access_session(session_id)));

-- Final result per product = effective qty of the HIGHEST round that counted it
create function public.session_results(p_session uuid)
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
  sysq as (select si.product_id as pid, si.system_qty as sq
           from public.snapshot_items si join snap on si.snapshot_id = snap.id),
  fin as (select distinct on (e.product_id) e.product_id as pid, e.round_no as rn, e.qty as cq
          from public.counts_effective e where e.session_id = p_session
          order by e.product_id, e.round_no desc),
  j as (select coalesce(s.pid, f.pid) as pid, s.sq, f.cq, f.rn, (s.pid is not null) as in_sys
        from sysq s full outer join fin f on f.pid = s.pid)
  select j.pid, coalesce(p.name, '?')::text, p.internal_category, p.barcode,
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

create function public.round_compare(p_session uuid)
returns table(product_id text, name text, internal_category text, round_no int, qty numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.is_staff() and public.can_access_session(p_session)) then raise exception 'not authorized'; end if;
  return query
  select e.product_id, coalesce(p.name, '?')::text, p.internal_category, e.round_no, e.qty
  from public.counts_effective e left join public.products p on p.product_id = e.product_id
  where e.session_id = p_session;
end $$;

create function public.start_next_round(p_session uuid, p_items jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare s public.sessions; nr int;
begin
  if not public.is_staff() then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session for update;
  if not found or not public.has_branch(s.branch_id) then raise exception 'not authorized'; end if;
  if s.status <> 'open' then raise exception 'session is closed'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'no items selected';
  end if;
  nr := s.current_round + 1;
  update public.sessions set current_round = nr where id = p_session;
  insert into public.round_items(session_id, round_no, product_id, assigned_to)
  select p_session, nr, x.product_id, x.assigned_to
  from jsonb_to_recordset(p_items) as x(product_id text, assigned_to uuid)
  on conflict do nothing;
  return nr;
end $$;

create function public.close_session(p_session uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.sessions;
begin
  if not public.is_staff() then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session for update;
  if not found or not public.has_branch(s.branch_id) then raise exception 'not authorized'; end if;
  update public.sessions set status = 'closed', closed_at = now() where id = p_session;
end $$;

create function public.session_progress(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.sessions; res jsonb;
begin
  if not (public.is_staff() and public.can_access_session(p_session)) then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session;
  select jsonb_build_object(
    'round', s.current_round,
    'counters', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.counter_id, 'name', t.counter_name, 'items', t.items,
                                          'ops', t.ops, 'last_at', t.last_at) order by t.last_at desc)
      from (select counter_id, counter_name, count(distinct product_id) as items, count(*) as ops, max(created_at) as last_at
            from public.counts where session_id = p_session and round_no = s.current_round
            group by counter_id, counter_name) t), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object('name', r.counter_name, 'product', r.pname, 'qty', r.qty,
                                          'mode', r.mode, 'stand', r.stand_number, 'at', r.created_at) order by r.created_at desc)
      from (select c.counter_name, coalesce(p.name, c.product_id) as pname, c.qty, c.mode, c.stand_number, c.created_at
            from public.counts c left join public.products p on p.product_id = c.product_id
            where c.session_id = p_session order by c.created_at desc limit 15) r), '[]'::jsonb),
    'unknown', (select count(*) from public.unknown_barcodes u where u.session_id = p_session)
  ) into res;
  return res;
end $$;

revoke all on function public.session_round(uuid), public.session_results(uuid), public.round_compare(uuid),
  public.start_next_round(uuid, jsonb), public.close_session(uuid), public.session_progress(uuid) from public, anon;
grant execute on function public.session_round(uuid), public.session_results(uuid), public.round_compare(uuid),
  public.start_next_round(uuid, jsonb), public.close_session(uuid), public.session_progress(uuid) to authenticated;

alter publication supabase_realtime add table public.counts;
