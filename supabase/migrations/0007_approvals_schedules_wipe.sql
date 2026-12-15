-- 0007: approvals queue, count schedules, branch wipe, counter performance, increase/decrease hint, 5-minute locks.

-- ---------- recount: direction hint (never the system qty) + 5 minute locks ----------
alter table public.round_items add column dir text check (dir in ('increase', 'decrease', 'missing_sys'));

drop function public.recount_items(uuid);
create function public.recount_items(p_session uuid)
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
    order by e.product_id, e.round_no desc)
  select ri.product_id, coalesce(p.name, '?')::text, p.internal_category, p.barcode, p.image_url, ri.kind, ri.dir, pv.q
  from public.round_items ri
  left join public.products p on p.product_id = ri.product_id
  left join prev pv on pv.pid = ri.product_id
  where ri.session_id = p_session and ri.round_no = s.current_round
    and (public.is_staff() or ri.assigned_to is null or ri.assigned_to = me)
  order by ri.product_id;
end $$;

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
  insert into public.round_items(session_id, round_no, product_id, assigned_to, kind, dir)
  select p_session, nr, x.product_id, x.assigned_to,
         case when x.kind = 'not_counted' then 'not_counted' else 'variance' end,
         case when x.dir in ('increase', 'decrease', 'missing_sys') then x.dir end
  from jsonb_to_recordset(p_items) as x(product_id text, assigned_to uuid, kind text, dir text)
  on conflict do nothing;
  return nr;
end $$;

create or replace function public.recount_state(p_session uuid, p_since timestamptz default null) returns jsonb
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
        and cl.claimed_at > now() - interval '5 minutes'), '[]'::jsonb));
end $$;

create or replace function public.claim_item(p_session uuid, p_product text) returns jsonb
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
    where ic.user_id = excluded.user_id or ic.claimed_at < now() - interval '5 minutes';
  get diagnostics got = row_count;
  if got = 0 then
    select cl.user_name into holder from public.item_claims cl
    where cl.session_id = p_session and cl.round_no = s.current_round and cl.product_id = p_product;
    return jsonb_build_object('ok', false, 'reason', 'locked', 'held_by', holder);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- sessions: day number (Day 1 / Day 2 of a branch count) ----------
alter table public.sessions add column day_no int not null default 1 check (day_no between 1 and 9);

-- ---------- access requests (waiting list) ----------
create table public.access_requests (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.users(id)
);
create unique index access_requests_email_uq on public.access_requests (lower(email));
alter table public.access_requests enable row level security;
revoke all on public.access_requests from anon, authenticated;
grant select on public.access_requests to authenticated;
create policy access_requests_admin_select on public.access_requests for select to authenticated using (public.is_admin());

-- any signed-in Google account can ask; returns approved | pending | rejected | inactive
create function public.request_access() returns text
language plpgsql security definer set search_path = '' as $$
declare em text := lower(coalesce(auth.jwt() ->> 'email', '')); nm text; st text;
begin
  if em = '' then raise exception 'not authenticated'; end if;
  if exists (select 1 from public.users u where lower(u.email) = em and u.active) then return 'approved'; end if;
  if exists (select 1 from public.users u where lower(u.email) = em and not u.active) then return 'inactive'; end if;
  nm := coalesce(nullif(auth.jwt() -> 'user_metadata' ->> 'full_name', ''), nullif(auth.jwt() -> 'user_metadata' ->> 'name', ''), split_part(em, '@', 1));
  insert into public.access_requests(email, name) values (em, nm) on conflict (lower(email)) do nothing;
  select r.status into st from public.access_requests r where lower(r.email) = em;
  return st;
end $$;

create function public.approve_request(p_id uuid, p_role text, p_branches uuid[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.access_requests; uid uuid; b uuid;
begin
  if not public.is_admin() then raise exception 'not authorized'; end if;
  if p_role not in ('admin', 'accountant', 'counter') then raise exception 'invalid role'; end if;
  select * into r from public.access_requests where id = p_id for update;
  if not found or r.status <> 'pending' then raise exception 'request not pending'; end if;
  if p_role <> 'admin' and coalesce(array_length(p_branches, 1), 0) = 0 then raise exception 'choose a branch'; end if;
  insert into public.users(email, name, role) values (r.email, r.name, p_role) returning id into uid;
  if p_role <> 'admin' then
    foreach b in array p_branches loop
      insert into public.user_branches(user_id, branch_id) values (uid, b) on conflict do nothing;
    end loop;
  end if;
  update public.access_requests set status = 'approved', decided_at = now(), decided_by = public.app_user_id() where id = p_id;
  return uid;
end $$;

create function public.reject_request(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not authorized'; end if;
  update public.access_requests set status = 'rejected', decided_at = now(), decided_by = public.app_user_id()
  where id = p_id and status = 'pending';
end $$;

-- ---------- count schedules ----------
create table public.count_schedules (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  count_date date not null,
  day_no int not null default 1 check (day_no between 1 and 9),
  session_id uuid references public.sessions(id) on delete set null,
  created_by uuid references public.users(id),
  created_at timestamptz not null default now(),
  unique (branch_id, count_date, day_no)
);
alter table public.count_schedules enable row level security;
revoke all on public.count_schedules from anon, authenticated;
grant select, insert, update, delete on public.count_schedules to authenticated;
create policy schedules_select on public.count_schedules for select to authenticated using (public.is_staff() and public.has_branch(branch_id));
create policy schedules_admin_write on public.count_schedules for all to authenticated using (public.is_admin()) with check (public.is_admin());

create function public.start_session_from_schedule(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c public.count_schedules; sid uuid;
begin
  if not public.is_staff() then raise exception 'not authorized'; end if;
  select * into c from public.count_schedules where id = p_id for update;
  if not found or not public.has_branch(c.branch_id) then raise exception 'not authorized'; end if;
  if c.session_id is not null then return c.session_id; end if;
  insert into public.sessions(branch_id, session_date, day_no) values (c.branch_id, c.count_date, c.day_no) returning id into sid;
  update public.count_schedules set session_id = sid where id = p_id;
  return sid;
end $$;

-- ---------- counter performance (scan times come from the device clock so offline uploads don't skew it) ----------
create function public.counter_performance(p_session uuid)
returns table(counter_id uuid, counter_name text, items bigint, qty numeric, ops bigint, first_at timestamptz, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not (public.is_staff() and public.can_access_session(p_session)) then raise exception 'not authorized'; end if;
  return query
  select c.counter_id, c.counter_name, count(distinct c.product_id), coalesce(sum(c.qty), 0), count(*),
         min(coalesce(c.client_ts, c.created_at)), max(coalesce(c.client_ts, c.created_at))
  from public.counts c
  where c.session_id = p_session
    and not exists (select 1 from public.count_resolutions cr where cr.session_id = c.session_id and cr.after_seq = c.seq)
  group by c.counter_id, c.counter_name
  order by max(coalesce(c.client_ts, c.created_at)) desc;
end $$;

-- ---------- wipe a branch's count (super admin + fixed password, archived first) ----------
create table public.app_settings (key text primary key, value text not null);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
insert into public.app_settings(key, value) values ('wipe_password_sha256', 'ab8227c455335f2b6d912530858293879f753e403c816d284d96cf1e0d3a7363');

create table public.counts_archive as select * from public.counts with no data;
alter table public.counts_archive add column archived_at timestamptz not null default now(), add column archived_by uuid;
create table public.unknown_archive as select * from public.unknown_barcodes with no data;
alter table public.unknown_archive add column archived_at timestamptz not null default now(), add column archived_by uuid;
alter table public.counts_archive enable row level security;
alter table public.unknown_archive enable row level security;
revoke all on public.counts_archive, public.unknown_archive from anon, authenticated;

create function public.wipe_session_counts(p_session uuid, p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me public.users; n_counts int; n_unknown int;
begin
  select * into me from public.users u where u.id = public.app_user_id() and u.is_super;
  if not found then raise exception 'not authorized'; end if;
  if encode(sha256(convert_to(coalesce(p_password, ''), 'utf8')), 'hex') is distinct from
     (select s.value from public.app_settings s where s.key = 'wipe_password_sha256') then
    raise exception 'wrong password';
  end if;
  insert into public.counts_archive select c.*, now(), me.id from public.counts c where c.session_id = p_session;
  insert into public.unknown_archive select u.*, now(), me.id from public.unknown_barcodes u where u.session_id = p_session;
  delete from public.counts where session_id = p_session;
  get diagnostics n_counts = row_count;
  delete from public.unknown_barcodes where session_id = p_session;
  get diagnostics n_unknown = row_count;
  delete from public.item_claims where session_id = p_session;
  delete from public.count_resolutions where session_id = p_session;
  delete from public.round_items where session_id = p_session;
  update public.sessions set current_round = 1 where id = p_session;
  insert into public.audit_log(actor_id, actor_email, action, table_name, row_id, detail)
  values (me.id, me.email, 'WIPE', 'counts', p_session::text, jsonb_build_object('counts', n_counts, 'unknown', n_unknown));
  return jsonb_build_object('counts', n_counts, 'unknown', n_unknown);
end $$;

create function public.set_wipe_password(p_old text, p_new text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.users u where u.id = public.app_user_id() and u.is_super) then raise exception 'not authorized'; end if;
  if length(coalesce(p_new, '')) < 8 then raise exception 'password too short'; end if;
  if encode(sha256(convert_to(coalesce(p_old, ''), 'utf8')), 'hex') is distinct from
     (select s.value from public.app_settings s where s.key = 'wipe_password_sha256') then
    raise exception 'wrong password';
  end if;
  update public.app_settings set value = encode(sha256(convert_to(p_new, 'utf8')), 'hex') where key = 'wipe_password_sha256';
end $$;

revoke all on function public.recount_items(uuid), public.start_next_round(uuid, jsonb), public.recount_state(uuid, timestamptz),
  public.claim_item(uuid, text), public.request_access(), public.approve_request(uuid, text, uuid[]), public.reject_request(uuid),
  public.start_session_from_schedule(uuid), public.counter_performance(uuid), public.wipe_session_counts(uuid, text),
  public.set_wipe_password(text, text) from public, anon;
grant execute on function public.recount_items(uuid), public.start_next_round(uuid, jsonb), public.recount_state(uuid, timestamptz),
  public.claim_item(uuid, text), public.request_access(), public.approve_request(uuid, text, uuid[]), public.reject_request(uuid),
  public.start_session_from_schedule(uuid), public.counter_performance(uuid), public.wipe_session_counts(uuid, text),
  public.set_wipe_password(text, text) to authenticated;
