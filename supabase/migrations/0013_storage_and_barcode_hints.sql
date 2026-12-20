-- 0013: (1) smaller database (the free plan stops at 500 MB), (2) "similar barcodes" for the scanned-but-unknown list,
--       (3) dashboard numbers computed on the server so the dashboard does not download every result row.

-- ---------- (1) drop indexes nobody needs ----------
-- Measured on 190k counts: 509 bytes per count including indexes; these indexes were 40% of it.
--   counts_counter_idx      (counter_id, created_at)  never used by a query that also filters by session
--   counts_session_created_idx / counts_session_product_idx   added in 0012, not needed after measuring
--   counts_id_key           a second unique uuid per count that nothing references
--   round_items_session_idx / snapshots_session_idx / snapshot_items_product_idx   0012 duplicates of the primary keys
--   products_updated_at_idx replaced by products_updated_pid_idx
drop index if exists public.counts_counter_idx;
drop index if exists public.counts_session_created_idx;
drop index if exists public.counts_session_product_idx;
alter table public.counts drop constraint if exists counts_id_key;
drop index if exists public.round_items_session_idx;
drop index if exists public.snapshots_session_idx;
drop index if exists public.snapshot_items_product_idx;
drop index if exists public.products_updated_at_idx;

-- ---------- (2) barcodes that differ from the scanned one by a single character ----------
-- A guard's scan is usually the right barcode with ONE digit missing / extra / wrong. The 280 possible one-edit versions
-- of the code are looked up by index, so this is instant on a 47k-product catalog. Ranking: products that are in this
-- session's system pull and not counted yet come first (that is almost always the one the guard was holding).
create function public.similar_barcodes(p_session uuid, p_barcode text, p_limit int default 12)
returns table(product_id text, name text, internal_category text, barcode text, kind text, system_qty numeric, counted boolean)
language plpgsql stable security definer set search_path = '' as $$
declare code text := btrim(coalesce(p_barcode, '')); n int; alphabet text; variants text[]; snap uuid;
begin
  if not (public.is_staff() and public.can_access_session(p_session)) then raise exception 'not authorized'; end if;
  n := length(code);
  if n < 4 or n > 40 then return; end if;
  alphabet := case when code ~ '^[0-9]+$' then '0123456789' else '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ' end;
  select array_agg(distinct v) into variants from (
    select substr(code, 1, i - 1) || substr(code, i + 1) as v from generate_series(1, n) i                                   -- one character too many
    union all
    select substr(code, 1, i - 1) || c || substr(code, i + 1) from generate_series(1, n) i, regexp_split_to_table(alphabet, '') c
      where c <> substr(code, i, 1)                                                                                          -- one character different
    union all
    select substr(code, 1, i) || c || substr(code, i + 1) from generate_series(0, n) i, regexp_split_to_table(alphabet, '') c  -- one character missing
    union all
    select substr(code, 1, i - 1) || substr(code, i + 1, 1) || substr(code, i, 1) || substr(code, i + 2) from generate_series(1, n - 1) i
      where substr(code, i, 1) <> substr(code, i + 1, 1)                                                                     -- two neighbours swapped
  ) x where v <> code and v <> '';
  select s.id into snap from public.snapshots s where s.session_id = p_session order by s.version desc limit 1;
  return query
  with cand as (
    select pr.product_id as pid, pr.barcode as bc from public.products pr where pr.barcode = any (variants)
    union
    select b.product_id, b.barcode from public.product_barcodes b where b.barcode = any (variants)
  )
  select p.product_id, p.name, coalesce(nullif(btrim(si.internal_category), ''), p.internal_category), c.bc,
         (case when length(c.bc) = n + 1 then 'missing'
               when length(c.bc) = n - 1 then 'extra'
               when exists (select 1 from generate_series(1, n - 1) i
                            where substr(code, 1, i - 1) || substr(code, i + 1, 1) || substr(code, i, 1) || substr(code, i + 2) = c.bc) then 'swapped'
               else 'different' end)::text,
         si.system_qty,
         exists (select 1 from public.counts ct where ct.session_id = p_session and ct.product_id = p.product_id)
  from cand c
  join public.products p on p.product_id = c.pid
  left join public.snapshot_items si on si.snapshot_id = snap and si.product_id = p.product_id
  order by (si.system_qty is not null) desc,
           not exists (select 1 from public.counts ct where ct.session_id = p_session and ct.product_id = p.product_id) desc,
           p.name
  limit greatest(1, least(coalesce(p_limit, 12), 50));
end $$;

-- ---------- (3) dashboard progress without the full result set ----------
create or replace function public.session_progress(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.sessions; res jsonb; snap uuid; expected int := 0; counted int := 0;
begin
  if not (public.is_staff() and public.can_access_session(p_session)) then raise exception 'not authorized'; end if;
  select * into s from public.sessions where id = p_session;
  select n.id into snap from public.snapshots n where n.session_id = p_session order by n.version desc limit 1;
  if snap is not null then
    -- same definition as the result rows: expected = items in the pull that have a quantity or were counted
    select count(*) filter (where si.system_qty <> 0 or f.product_id is not null), count(*) filter (where f.product_id is not null)
    into expected, counted
    from public.snapshot_items si
    left join (select distinct c.product_id from public.counts c where c.session_id = p_session) f
      on f.product_id = si.product_id
    where si.snapshot_id = snap;
  end if;
  select jsonb_build_object(
    'round', s.current_round,
    'expected', expected,
    'counted', counted,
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

revoke all on function public.similar_barcodes(uuid, text, int) from public, anon;
grant execute on function public.similar_barcodes(uuid, text, int) to authenticated;

-- ---------- keep-alive target ----------
-- A free project is paused after a quiet week. keepalive/ (a tiny Cloudflare Worker with a cron) calls this twice a week;
-- it runs one trivial query and returns nothing private.
create function public.ping() returns int language sql stable set search_path = '' as $$ select 1 $$;
grant execute on function public.ping() to anon, authenticated;
