-- 0009: several people counting on ONE login (each with a name + PIN), and a fix for "unknown barcode" inserts.
--   * counter_people: the admin adds names + PINs under a user's email. A counter opens /count, types a PIN, and the
--     app shows (and records) that person's name. Counts/unknown barcodes carry person_id; counter_name = the person's name.
--   * Everything that told counters apart by counter_id (who is in a product, double count, performance, progress)
--     now uses the "actor" = coalesce(person_id, counter_id), so six people on one email are six counters.
--   * FIX: 0008 made tg_set_counter() write counts.is_admin_edit, but the same trigger also runs on unknown_barcodes
--     (no such column) -> every "register as unknown" failed with: record "new" has no field "is_admin_edit".

-- ---------- people under a user ----------
create table public.counter_people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 60),
  pin_hash text not null,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index counter_people_name_uq on public.counter_people (user_id, lower(btrim(name)));
create unique index counter_people_pin_uq on public.counter_people (user_id, pin_hash);
alter table public.counter_people enable row level security;
revoke all on public.counter_people from anon, authenticated;

alter table public.counts add column person_id uuid references public.counter_people(id) on delete set null;
alter table public.unknown_barcodes add column person_id uuid references public.counter_people(id) on delete set null;
create index counts_person_idx on public.counts(person_id) where person_id is not null;

-- hash used by the device too (sha256 of "<user id>:<pin>") so the PIN can be checked offline
create function public.person_pin_hash(p_user uuid, p_pin text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_user::text || ':' || coalesce(p_pin, ''), 'utf8')), 'hex') $$;

-- ---------- the trigger: stamps the counter, and the person when one is given ----------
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
    -- only the edit functions can raise this flag; a client-supplied value is overwritten (unknown_barcodes has no such column)
    new.is_admin_edit := coalesce(current_setting('app.admin_edit', true), '') = 'on';
  end if;
  return new;
end $$;
revoke all on function public.tg_set_counter() from public, anon, authenticated;

-- ---------- admin: manage the people of a login ----------
create function public.add_counter_person(p_user uuid, p_name text, p_pin text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare nm text := btrim(coalesce(p_name, '')); h text; pid uuid;
begin
  if not public.is_admin() then raise exception 'not authorized'; end if;
  if not exists (select 1 from public.users u where u.id = p_user) then raise exception 'user not found'; end if;
  if nm = '' or length(nm) > 60 then raise exception 'invalid name'; end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then raise exception 'PIN must be 4 to 8 digits'; end if;
  h := public.person_pin_hash(p_user, p_pin);
  if exists (select 1 from public.counter_people c where c.user_id = p_user and c.pin_hash = h) then raise exception 'PIN already used'; end if;
  if exists (select 1 from public.counter_people c where c.user_id = p_user and lower(btrim(c.name)) = lower(nm)) then raise exception 'name already used'; end if;
  insert into public.counter_people(user_id, name, pin_hash, created_by) values (p_user, nm, h, public.app_user_id()) returning id into pid;
  insert into public.audit_log(actor_id, actor_email, action, table_name, row_id, detail)
  values (public.app_user_id(), auth.jwt() ->> 'email', 'ADD_PERSON', 'counter_people', pid::text, jsonb_build_object('user_id', p_user, 'name', nm));
  return pid;
end $$;

create function public.set_person_pin(p_id uuid, p_pin text) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.counter_people; h text;
begin
  if not public.is_admin() then raise exception 'not authorized'; end if;
  select * into p from public.counter_people where id = p_id;
  if not found then raise exception 'person not found'; end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then raise exception 'PIN must be 4 to 8 digits'; end if;
  h := public.person_pin_hash(p.user_id, p_pin);
  if exists (select 1 from public.counter_people c where c.user_id = p.user_id and c.pin_hash = h and c.id <> p.id) then raise exception 'PIN already used'; end if;
  update public.counter_people set pin_hash = h where id = p_id;
  insert into public.audit_log(actor_id, actor_email, action, table_name, row_id, detail)
  values (public.app_user_id(), auth.jwt() ->> 'email', 'SET_PERSON_PIN', 'counter_people', p_id::text, jsonb_build_object('user_id', p.user_id, 'name', p.name));
end $$;

create function public.remove_counter_person(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.counter_people;
begin
  if not public.is_admin() then raise exception 'not authorized'; end if;
  select * into p from public.counter_people where id = p_id;
  if not found then raise exception 'person not found'; end if;
  delete from public.counter_people where id = p_id; -- old counts keep the person's name (counter_name); only the link goes away
  insert into public.audit_log(actor_id, actor_email, action, table_name, row_id, detail)
  values (public.app_user_id(), auth.jwt() ->> 'email', 'REMOVE_PERSON', 'counter_people', p_id::text, jsonb_build_object('user_id', p.user_id, 'name', p.name));
end $$;

-- names only (never the PIN hash) for the admin screen; p_user null = everyone
create function public.list_counter_people(p_user uuid default null)
returns table(id uuid, user_id uuid, name text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not authorized'; end if;
  return query select c.id, c.user_id, c.name, c.created_at from public.counter_people c
  where p_user is null or c.user_id = p_user order by c.created_at;
end $$;

-- the signed-in login's own people (name + hash) so the device can check a PIN even offline
create function public.my_people() returns table(id uuid, name text, pin_hash text)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := public.app_user_id();
begin
  if me is null then raise exception 'not authorized'; end if;
  return query select c.id, c.name, c.pin_hash from public.counter_people c where c.user_id = me order by c.name;
end $$;

-- ---------- locks per person (item_claims.actor_id = person, or the login when nobody is selected) ----------
alter table public.item_claims add column actor_id uuid;
update public.item_claims set actor_id = user_id;
alter table public.item_claims alter column actor_id set not null;

drop function public.recount_state(uuid, timestamptz);
drop function public.claim_item(uuid, text);
drop function public.release_item(uuid, text);

create function public.recount_state(p_session uuid, p_since timestamptz default null, p_person uuid default null) returns jsonb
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
      select jsonb_agg(jsonb_build_object('product_id', cl.product_id, 'held_by', cl.user_name, 'mine', cl.actor_id = coalesce(p_person, me)))
      from public.item_claims cl
      where cl.session_id = p_session and cl.round_no = s.current_round
        and cl.claimed_at > now() - interval '5 minutes'), '[]'::jsonb));
end $$;

create function public.claim_item(p_session uuid, p_product text, p_person uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.sessions; me public.users; got int; holder text; actor uuid; who text;
begin
  select * into me from public.users
  where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) and active limit 1;
  if not found then raise exception 'not authorized'; end if;
  actor := me.id; who := me.name;
  if p_person is not null then
    select c.name into who from public.counter_people c where c.id = p_person and c.user_id = me.id;
    if who is null then raise exception 'unknown person'; end if;
    actor := p_person;
  end if;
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
  insert into public.item_claims as ic (session_id, round_no, product_id, user_id, user_name, actor_id)
  values (p_session, s.current_round, p_product, me.id, who, actor)
  on conflict (session_id, round_no, product_id) do update
    set user_id = excluded.user_id, user_name = excluded.user_name, actor_id = excluded.actor_id, claimed_at = now()
    where ic.actor_id = excluded.actor_id or ic.claimed_at < now() - interval '5 minutes';
  get diagnostics got = row_count;
  if got = 0 then
    select cl.user_name into holder from public.item_claims cl
    where cl.session_id = p_session and cl.round_no = s.current_round and cl.product_id = p_product;
    return jsonb_build_object('ok', false, 'reason', 'locked', 'held_by', holder);
  end if;
  return jsonb_build_object('ok', true);
end $$;

create function public.release_item(p_session uuid, p_product text, p_person uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.app_user_id();
begin
  if p_person is not null and not exists (select 1 from public.counter_people c where c.id = p_person and c.user_id = me) then
    raise exception 'unknown person';
  end if;
  delete from public.item_claims
  where session_id = p_session and product_id = p_product and actor_id = coalesce(p_person, me);
end $$;

-- ---------- "who is who": person when there is one, else the login ----------
create or replace function public.product_count_info(p_session uuid, p_round int, p_product text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare res jsonb;
begin
  if not public.can_access_session(p_session) then raise exception 'not authorized'; end if;
  with ls as (
    select coalesce(max(seq), 0) as s from public.counts
    where session_id = p_session and round_no = p_round and product_id = p_product and mode = 'set'),
  eff as (
    select coalesce(c.person_id, c.counter_id) as actor, c.counter_name, c.qty, c.created_at
    from public.counts c, ls
    where c.session_id = p_session and c.round_no = p_round
      and c.product_id = p_product and c.seq >= ls.s)
  select jsonb_build_object(
    'total', coalesce(sum(qty), 0),
    'counters', coalesce((
      select jsonb_agg(jsonb_build_object('name', x.counter_name, 'qty', x.q, 'last_at', x.last_at) order by x.last_at desc)
      from (select counter_name, sum(qty) as q, max(created_at) as last_at
            from eff group by actor, counter_name) x), '[]'::jsonb))
  into res from eff;
  return res;
end $$;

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
    'unknown', (select count(*) from public.unknown_barcodes u where u.session_id = p_session)
  ) into res;
  return res;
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
  lastset as (select l.product_id as pid, l.actor as aid, max(l.seq) as sq from live l where l.mode = 'set' group by 1, 2)
  select l.product_id, coalesce(p.name, '?')::text, p.internal_category, l.counter_name,
         sum(l.qty) filter (where l.seq >= coalesce(ls.sq, 0)), max(l.created_at)
  from live l
  join multi m on m.pid = l.product_id
  left join lastset ls on ls.pid = l.product_id and ls.aid = l.actor
  left join public.products p on p.product_id = l.product_id
  group by l.product_id, p.name, p.internal_category, l.actor, l.counter_name
  order by l.product_id, l.counter_name;
end $$;

create or replace function public.counter_performance(p_session uuid)
returns table(counter_id uuid, counter_name text, items bigint, qty numeric, ops bigint, first_at timestamptz, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not (public.is_staff() and public.can_access_session(p_session)) then raise exception 'not authorized'; end if;
  return query
  select coalesce(c.person_id, c.counter_id), c.counter_name, count(distinct c.product_id), coalesce(sum(c.qty), 0), count(*),
         min(coalesce(c.client_ts, c.created_at)), max(coalesce(c.client_ts, c.created_at))
  from public.counts c
  where c.session_id = p_session and not c.is_admin_edit
  group by coalesce(c.person_id, c.counter_id), c.counter_name
  order by max(coalesce(c.client_ts, c.created_at)) desc;
end $$;

revoke all on function public.recount_state(uuid, timestamptz, uuid), public.claim_item(uuid, text, uuid), public.release_item(uuid, text, uuid),
  public.add_counter_person(uuid, text, text), public.set_person_pin(uuid, text), public.remove_counter_person(uuid),
  public.list_counter_people(uuid), public.my_people(), public.person_pin_hash(uuid, text) from public, anon;
grant execute on function public.recount_state(uuid, timestamptz, uuid), public.claim_item(uuid, text, uuid), public.release_item(uuid, text, uuid),
  public.add_counter_person(uuid, text, text), public.set_person_pin(uuid, text), public.remove_counter_person(uuid),
  public.list_counter_people(uuid), public.my_people() to authenticated;
