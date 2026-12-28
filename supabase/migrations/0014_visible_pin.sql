-- 0014: the admin can see each person's PIN (people forget it and the admin forgets too).
-- The PIN is now also kept readable, but ONLY the admin screen can read it (list_counter_people is admin-only and the table has
-- no direct access). Devices still receive only the hash (my_people), exactly as before. A 4-8 digit PIN is a "who is counting"
-- tag, not a secret: its hash was already easy to guess, so this does not make the PIN weaker.
alter table public.counter_people add column if not exists pin text;

-- People added before this migration only have a hash: recover the short PINs (4-5 digits) from it once.
create or replace function public.recover_person_pins() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; d int; v_pin text; n int := 0;
begin
  for r in select id, user_id, pin_hash from public.counter_people where pin is null loop
    v_pin := null;
    for d in 4..5 loop
      select lpad(g::text, d, '0') into v_pin from generate_series(0, (10 ^ d)::int - 1) g
      where public.person_pin_hash(r.user_id, lpad(g::text, d, '0')) = r.pin_hash limit 1;
      exit when v_pin is not null;
    end loop;
    if v_pin is not null then
      update public.counter_people set pin = v_pin where id = r.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke all on function public.recover_person_pins() from public, anon, authenticated;
select public.recover_person_pins();

create or replace function public.add_counter_person(p_user uuid, p_name text, p_pin text) returns uuid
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
  insert into public.counter_people(user_id, name, pin_hash, pin, created_by) values (p_user, nm, h, p_pin, public.app_user_id()) returning id into pid;
  insert into public.audit_log(actor_id, actor_email, action, table_name, row_id, detail)
  values (public.app_user_id(), auth.jwt() ->> 'email', 'ADD_PERSON', 'counter_people', pid::text, jsonb_build_object('user_id', p_user, 'name', nm));
  return pid;
end $$;

create or replace function public.set_person_pin(p_id uuid, p_pin text) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.counter_people; h text;
begin
  if not public.is_admin() then raise exception 'not authorized'; end if;
  select * into p from public.counter_people where id = p_id;
  if not found then raise exception 'person not found'; end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then raise exception 'PIN must be 4 to 8 digits'; end if;
  h := public.person_pin_hash(p.user_id, p_pin);
  if exists (select 1 from public.counter_people c where c.user_id = p.user_id and c.pin_hash = h and c.id <> p.id) then raise exception 'PIN already used'; end if;
  update public.counter_people set pin_hash = h, pin = p_pin where id = p_id;
  insert into public.audit_log(actor_id, actor_email, action, table_name, row_id, detail)
  values (public.app_user_id(), auth.jwt() ->> 'email', 'SET_PERSON_PIN', 'counter_people', p_id::text, jsonb_build_object('user_id', p.user_id, 'name', p.name));
end $$;

drop function public.list_counter_people(uuid);
create function public.list_counter_people(p_user uuid default null)
returns table(id uuid, user_id uuid, name text, pin text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not authorized'; end if;
  return query select c.id, c.user_id, c.name, c.pin, c.created_at from public.counter_people c
  where p_user is null or c.user_id = p_user order by c.created_at;
end $$;
revoke all on function public.list_counter_people(uuid) from public, anon;
grant execute on function public.list_counter_people(uuid) to authenticated;
