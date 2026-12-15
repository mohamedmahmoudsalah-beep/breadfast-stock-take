-- Recount pages: product images, per-product claims (lock while someone is inside), conflict resolution, round item kinds.

alter table public.products add column image_url text;
alter table public.round_items add column kind text not null default 'variance' check (kind in ('variance', 'not_counted'));

-- who is currently inside which product (expires after 10 minutes). Only the SECURITY DEFINER functions below touch it.
create table public.item_claims (
  session_id uuid not null references public.sessions(id) on delete cascade,
  round_no int not null,
  product_id text not null,
  user_id uuid not null references public.users(id),
  user_name text not null,
  claimed_at timestamptz not null default now(),
  primary key (session_id, round_no, product_id)
);
alter table public.item_claims enable row level security;
revoke all on public.item_claims from anon, authenticated;

-- admin picked which of two conflicting counts wins; after_seq = the resolving count, older counts are ignored by round_conflicts
create table public.count_resolutions (
  session_id uuid not null references public.sessions(id) on delete cascade,
  round_no int not null,
  product_id text not null,
  chosen_qty numeric(12,3) not null,
  resolved_by uuid references public.users(id),
  after_seq bigint not null,
  resolved_at timestamptz not null default now(),
  primary key (session_id, round_no, product_id)
);
alter table public.count_resolutions enable row level security;
revoke all on public.count_resolutions from anon, authenticated;

-- a saved count frees the product's claim
create function public.tg_counts_release_claim() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.item_claims
  where session_id = new.session_id and round_no = new.round_no and product_id = new.product_id;
  return null;
end $$;
create trigger counts_release_claim after insert on public.counts
  for each row execute function public.tg_counts_release_claim();

-- the static list of the current round (names, images, previous qty). Never contains system qty.
create function public.recount_items(p_session uuid)
returns table(product_id text, name text, internal_category text, barcode text, image_url text, kind text, prev_qty numeric)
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
    order by e.product_id, e.round_no desc)
  select ri.product_id, coalesce(p.name, '?')::text, p.internal_category, p.barcode, p.image_url, ri.kind, pv.q
  from public.round_items ri
  left join public.products p on p.product_id = ri.product_id
  left join prev pv on pv.pid = ri.product_id
  where ri.session_id = p_session and ri.round_no = s.current_round
    and (public.is_staff() or ri.assigned_to is null or ri.assigned_to = me)
  order by ri.product_id;
end $$;

-- the cheap, frequently polled part: who finished (since p_since) and who is locked right now
create function public.recount_state(p_session uuid, p_since timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare s public.sessions; me uuid;
begin
  if not public.can_access_session(p_session) then raise exception 'not authorized'; end if;
  me := public.app_user_id();
  select * into s from public.sessions where id = p_session;
  return jsonb_build_object(
    'now', now(),
    'round', s.current_round,
    'status', s.status,
    'total', (select count(*) from public.round_items ri
              where ri.session_id = p_session and ri.round_no = s.current_round),
    'done_total', (select count(distinct c.product_id) from public.counts c
                   join public.round_items ri on ri.session_id = c.session_id and ri.round_no = c.round_no and ri.product_id = c.product_id
                   where c.session_id = p_session and c.round_no = s.current_round),
    'done', coalesce((
      select jsonb_agg(distinct c.product_id) from public.counts c
      where c.session_id = p_session and c.round_no = s.current_round
        and (p_since is null or c.created_at > p_since)), '[]'::jsonb),
    'locked', coalesce((
      select jsonb_agg(jsonb_build_object('product_id', cl.product_id, 'held_by', cl.user_name, 'mine', cl.user_id = me))
      from public.item_claims cl
      where cl.session_id = p_session and cl.round_no = s.current_round
        and cl.claimed_at > now() - interval '10 minutes'), '[]'::jsonb));
end $$;

-- take (or refresh) the lock on a product. {ok:true} or {ok:false, reason: locked|done|closed|not_in_round, held_by}
create function public.claim_item(p_session uuid, p_product text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.sessions; me public.users; got int; holder text;
begin
  select * into me from public.users
  where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) and active limit 1;
  if not found then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session;
  if not found or not public.has_branch(s.branch_id) then raise exception 'not authorized'; end if;
  if s.status <> 'open' then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  if not exists (select 1 from public.round_items ri
                 where ri.session_id = p_session and ri.round_no = s.current_round and ri.product_id = p_product) then
    return jsonb_build_object('ok', false, 'reason', 'not_in_round');
  end if;
  if exists (select 1 from public.counts c
             where c.session_id = p_session and c.round_no = s.current_round and c.product_id = p_product) then
    return jsonb_build_object('ok', false, 'reason', 'done');
  end if;
  insert into public.item_claims as ic (session_id, round_no, product_id, user_id, user_name)
  values (p_session, s.current_round, p_product, me.id, me.name)
  on conflict (session_id, round_no, product_id) do update
    set user_id = excluded.user_id, user_name = excluded.user_name, claimed_at = now()
    where ic.user_id = excluded.user_id or ic.claimed_at < now() - interval '10 minutes';
  get diagnostics got = row_count;
  if got = 0 then
    select cl.user_name into holder from public.item_claims cl
    where cl.session_id = p_session and cl.round_no = s.current_round and cl.product_id = p_product;
    return jsonb_build_object('ok', false, 'reason', 'locked', 'held_by', holder);
  end if;
  return jsonb_build_object('ok', true);
end $$;

create function public.release_item(p_session uuid, p_product text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.item_claims
  where session_id = p_session and product_id = p_product and user_id = public.app_user_id();
end $$;

-- products counted by two or more different people in the current round and not resolved yet
create function public.round_conflicts(p_session uuid)
returns table(product_id text, name text, internal_category text, counter_name text, qty numeric, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare s public.sessions;
begin
  if not (public.is_staff() and public.can_access_session(p_session)) then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session;
  return query
  with live as (
    select c.seq, c.product_id, c.counter_id, c.counter_name, c.mode, c.qty, c.created_at
    from public.counts c
    left join public.count_resolutions cr
      on cr.session_id = c.session_id and cr.round_no = c.round_no and cr.product_id = c.product_id
    where c.session_id = p_session and c.round_no = s.current_round and c.seq > coalesce(cr.after_seq, 0)),
  multi as (select l.product_id as pid from live l group by l.product_id having count(distinct l.counter_id) > 1),
  lastset as (select l.product_id as pid, l.counter_id as cid, max(l.seq) as sq from live l where l.mode = 'set' group by 1, 2)
  select l.product_id, coalesce(p.name, '?')::text, p.internal_category, l.counter_name,
         sum(l.qty) filter (where l.seq >= coalesce(ls.sq, 0)), max(l.created_at)
  from live l
  join multi m on m.pid = l.product_id
  left join lastset ls on ls.pid = l.product_id and ls.cid = l.counter_id
  left join public.products p on p.product_id = l.product_id
  group by l.product_id, p.name, p.internal_category, l.counter_id, l.counter_name
  order by l.product_id, l.counter_name;
end $$;

-- admin picks the winning quantity: appended as a 'set' count + remembered so the conflict disappears
create function public.resolve_conflict(p_session uuid, p_product text, p_qty numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.sessions; sq bigint; me uuid;
begin
  if not public.is_staff() then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session;
  if not found or not public.has_branch(s.branch_id) then raise exception 'not authorized'; end if;
  if s.status <> 'open' then raise exception 'session is closed'; end if;
  if p_qty is null or p_qty < 0 then raise exception 'invalid qty'; end if;
  me := public.app_user_id();
  insert into public.counts(session_id, round_no, product_id, qty, mode, counter_id, counter_name, client_op_id, client_ts)
  values (p_session, s.current_round, p_product, p_qty, 'set', me, 'resolved', gen_random_uuid(), now())
  returning seq into sq;
  insert into public.count_resolutions(session_id, round_no, product_id, chosen_qty, resolved_by, after_seq)
  values (p_session, s.current_round, p_product, p_qty, me, sq)
  on conflict (session_id, round_no, product_id) do update
    set chosen_qty = excluded.chosen_qty, resolved_by = excluded.resolved_by, after_seq = excluded.after_seq, resolved_at = now();
end $$;

-- the round now carries a kind per item (variance page / not-counted page)
create or replace function public.start_next_round(p_session uuid, p_items jsonb) returns int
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
  insert into public.round_items(session_id, round_no, product_id, assigned_to, kind)
  select p_session, nr, x.product_id, x.assigned_to,
         case when x.kind = 'not_counted' then 'not_counted' else 'variance' end
  from jsonb_to_recordset(p_items) as x(product_id text, assigned_to uuid, kind text)
  on conflict do nothing;
  return nr;
end $$;

-- p_items = [{"product_id":"..","image_url":"https://.."}]; only http(s) links, unknown products skipped, blanks keep the old image
create function public.set_product_images(p_items jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.is_staff() then raise exception 'not authorized'; end if;
  with src as (
    select x.product_id, btrim(x.image_url) as url
    from jsonb_to_recordset(p_items) as x(product_id text, image_url text)
    where btrim(coalesce(x.image_url, '')) ~* '^https?://'),
  up as (
    update public.products p set image_url = src.url
    from src where p.product_id = src.product_id and p.image_url is distinct from src.url
    returning 1)
  select count(*) into n from up;
  return n;
end $$;

revoke all on function public.recount_items(uuid), public.recount_state(uuid, timestamptz), public.claim_item(uuid, text),
  public.release_item(uuid, text), public.round_conflicts(uuid), public.resolve_conflict(uuid, text, numeric),
  public.start_next_round(uuid, jsonb), public.set_product_images(jsonb) from public, anon;
grant execute on function public.recount_items(uuid), public.recount_state(uuid, timestamptz), public.claim_item(uuid, text),
  public.release_item(uuid, text), public.round_conflicts(uuid), public.resolve_conflict(uuid, text, numeric),
  public.start_next_round(uuid, jsonb), public.set_product_images(jsonb) to authenticated;
revoke all on function public.tg_counts_release_claim() from public, anon, authenticated;
