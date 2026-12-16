-- 0008: ALL DATA editing, delete users, full wipe of a session (nothing left behind), users can be removed.

-- ---------- users can be deleted: history keeps the counter's name, the link to the user goes away ----------
do $$
declare r record;
begin
  for r in select * from (values
    ('counts', 'counter_id', 'set null'), ('unknown_barcodes', 'counter_id', 'set null'), ('sessions', 'created_by', 'set null'),
    ('snapshots', 'uploaded_by', 'set null'), ('round_items', 'assigned_to', 'set null'), ('count_resolutions', 'resolved_by', 'set null'),
    ('access_requests', 'decided_by', 'set null'), ('count_schedules', 'created_by', 'set null'), ('item_claims', 'user_id', 'cascade')
  ) as v(t, c, a) loop
    execute format('alter table public.%I drop constraint if exists %I', r.t, r.t || '_' || r.c || '_fkey');
    execute format('alter table public.%I add constraint %I foreign key (%I) references public.users(id) on delete %s', r.t, r.t || '_' || r.c || '_fkey', r.c, r.a);
  end loop;
end $$;
alter table public.counts alter column counter_id drop not null;
alter table public.unknown_barcodes alter column counter_id drop not null;

create function public.delete_user(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.users;
begin
  if not public.is_admin() then raise exception 'not authorized'; end if;
  select * into u from public.users where id = p_id;
  if not found then raise exception 'user not found'; end if;
  if u.is_super then raise exception 'super admin cannot be deleted'; end if;
  if u.id = public.app_user_id() then raise exception 'you cannot delete yourself'; end if;
  delete from public.access_requests where lower(email) = lower(u.email);
  delete from public.users where id = p_id;
end $$;


-- ---------- admin edits are flagged so they never count as a counter's work (performance, names, double counted) ----------
alter table public.counts add column is_admin_edit boolean not null default false;

create or replace function public.tg_set_counter() returns trigger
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
  -- only the edit functions below can raise this flag; a client-supplied value is overwritten
  new.is_admin_edit := coalesce(current_setting('app.admin_edit', true), '') = 'on';
  return new;
end $$;
revoke all on function public.tg_set_counter() from public, anon, authenticated;

create or replace function public.resolve_conflict(p_session uuid, p_product text, p_qty numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.sessions; sq bigint; me uuid;
begin
  if not public.is_staff() then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session;
  if not found or not public.has_branch(s.branch_id) then raise exception 'not authorized'; end if;
  if s.status <> 'open' then raise exception 'session is closed'; end if;
  if p_qty is null or p_qty < 0 then raise exception 'invalid qty'; end if;
  me := public.app_user_id();
  perform set_config('app.admin_edit', 'on', true);
  insert into public.counts(session_id, round_no, product_id, qty, mode, counter_id, counter_name, client_op_id, client_ts)
  values (p_session, s.current_round, p_product, p_qty, 'set', me, 'resolved', gen_random_uuid(), now())
  returning seq into sq;
  perform set_config('app.admin_edit', '', true);
  insert into public.count_resolutions(session_id, round_no, product_id, chosen_qty, resolved_by, after_seq)
  values (p_session, s.current_round, p_product, p_qty, me, sq)
  on conflict (session_id, round_no, product_id) do update
    set chosen_qty = excluded.chosen_qty, resolved_by = excluded.resolved_by, after_seq = excluded.after_seq, resolved_at = now();
end $$;

create or replace function public.counter_performance(p_session uuid)
returns table(counter_id uuid, counter_name text, items bigint, qty numeric, ops bigint, first_at timestamptz, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not (public.is_staff() and public.can_access_session(p_session)) then raise exception 'not authorized'; end if;
  return query
  select c.counter_id, c.counter_name, count(distinct c.product_id), coalesce(sum(c.qty), 0), count(*),
         min(coalesce(c.client_ts, c.created_at)), max(coalesce(c.client_ts, c.created_at))
  from public.counts c
  where c.session_id = p_session and not c.is_admin_edit
  group by c.counter_id, c.counter_name
  order by max(coalesce(c.client_ts, c.created_at)) desc;
end $$;

-- ---------- ALL DATA edits (staff). Cost is global; system qty edits the latest snapshot; counted qty is an admin 'set' count ----------
create function public.edit_system_qty(p_session uuid, p_product text, p_qty numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.sessions; snap uuid; old numeric;
begin
  if not public.is_staff() then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session;
  if not found or not public.has_branch(s.branch_id) then raise exception 'not authorized'; end if;
  if p_qty is null then raise exception 'invalid qty'; end if;
  if not exists (select 1 from public.products p where p.product_id = p_product) then raise exception 'unknown product'; end if;
  select n.id into snap from public.snapshots n where n.session_id = p_session order by n.version desc limit 1;
  if snap is null then raise exception 'no system snapshot uploaded yet'; end if;
  select si.system_qty into old from public.snapshot_items si where si.snapshot_id = snap and si.product_id = p_product;
  insert into public.snapshot_items(snapshot_id, product_id, system_qty) values (snap, p_product, p_qty)
  on conflict (snapshot_id, product_id) do update set system_qty = excluded.system_qty;
  insert into public.audit_log(actor_id, actor_email, action, table_name, row_id, detail)
  values (public.app_user_id(), auth.jwt() ->> 'email', 'EDIT_SYSTEM_QTY', 'snapshot_items', p_session::text,
          jsonb_build_object('session_id', p_session, 'product_id', p_product, 'old', old, 'new', p_qty));
end $$;

create function public.edit_counted_qty(p_session uuid, p_product text, p_qty numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.sessions; sq bigint; me uuid;
begin
  if not public.is_staff() then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session;
  if not found or not public.has_branch(s.branch_id) then raise exception 'not authorized'; end if;
  if p_qty is null or p_qty < 0 then raise exception 'invalid qty'; end if;
  if not exists (select 1 from public.products p where p.product_id = p_product) then raise exception 'unknown product'; end if;
  me := public.app_user_id();
  perform set_config('app.admin_edit', 'on', true);
  insert into public.counts(session_id, round_no, product_id, qty, mode, counter_id, counter_name, client_op_id, client_ts)
  values (p_session, s.current_round, p_product, p_qty, 'set', me, 'edit', gen_random_uuid(), now())
  returning seq into sq;
  perform set_config('app.admin_edit', '', true);
  -- the edit is not "a counter's work": it settles any double count and stays out of the performance report
  insert into public.count_resolutions(session_id, round_no, product_id, chosen_qty, resolved_by, after_seq)
  values (p_session, s.current_round, p_product, p_qty, me, sq)
  on conflict (session_id, round_no, product_id) do update
    set chosen_qty = excluded.chosen_qty, resolved_by = excluded.resolved_by, after_seq = excluded.after_seq, resolved_at = now();
  insert into public.audit_log(actor_id, actor_email, action, table_name, row_id, detail)
  values (me, auth.jwt() ->> 'email', 'EDIT_COUNTED_QTY', 'counts', p_session::text,
          jsonb_build_object('session_id', p_session, 'product_id', p_product, 'new', p_qty));
end $$;

-- ---------- wipe a whole session: nothing is kept (no archive, no snapshot, no audit trail of its data) ----------
drop function if exists public.wipe_session_counts(uuid, text);
drop table if exists public.counts_archive;
drop table if exists public.unknown_archive;

create function public.wipe_session(p_session uuid, p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n_counts int; n_unknown int; snaps text[];
begin
  if not exists (select 1 from public.users u where u.id = public.app_user_id() and u.is_super) then raise exception 'not authorized'; end if;
  if encode(sha256(convert_to(coalesce(p_password, ''), 'utf8')), 'hex') is distinct from
     (select s.value from public.app_settings s where s.key = 'wipe_password_sha256') then
    raise exception 'wrong password';
  end if;
  if not exists (select 1 from public.sessions s where s.id = p_session) then raise exception 'session not found'; end if;
  select coalesce(array_agg(n.id::text), '{}') into snaps from public.snapshots n where n.session_id = p_session;
  delete from public.counts where session_id = p_session;
  get diagnostics n_counts = row_count;
  delete from public.unknown_barcodes where session_id = p_session;
  get diagnostics n_unknown = row_count;
  delete from public.audit_log
  where (table_name = 'sessions' and row_id = p_session::text)
     or (table_name = 'snapshots' and row_id = any (snaps))
     or detail ->> 'session_id' = p_session::text;
  delete from public.sessions where id = p_session; -- cascades snapshots, items, rounds, claims, resolutions; schedule keeps the plan
  return jsonb_build_object('counts', n_counts, 'unknown', n_unknown);
end $$;

revoke all on function public.resolve_conflict(uuid, text, numeric), public.counter_performance(uuid) from public, anon;
grant execute on function public.resolve_conflict(uuid, text, numeric), public.counter_performance(uuid) to authenticated;
revoke all on function public.delete_user(uuid), public.edit_system_qty(uuid, text, numeric), public.edit_counted_qty(uuid, text, numeric),
  public.wipe_session(uuid, text) from public, anon;
grant execute on function public.delete_user(uuid), public.edit_system_qty(uuid, text, numeric), public.edit_counted_qty(uuid, text, numeric),
  public.wipe_session(uuid, text) to authenticated;
