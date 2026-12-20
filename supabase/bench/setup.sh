#!/usr/bin/env bash
# Builds a throwaway DB with a count-day sized data set to measure the hot paths:
# 47k products, ~60k barcodes, 10 branches x 1 open session with a 8k-item system pull, 120 counters, 150k existing counts.
set -euo pipefail
cd "$(dirname "$0")/../.."
DB=${DB:-st_bench}
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -v ON_ERROR_STOP=1 -q -d "$DB" <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
create schema auth;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
create publication supabase_realtime;
SQL
for f in supabase/migrations/*.sql; do psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$f"; done
psql -v ON_ERROR_STOP=1 -q -d "$DB" <<'SQL'
-- catalog
insert into products(product_id, name, internal_category, barcode)
select 'P' || g, 'Product number ' || g || ' ' || md5(g::text), 'Cat ' || (g % 40), '6' || lpad(g::text, 12, '0') from generate_series(1, 47000) g;
insert into product_barcodes(barcode, product_id) select '7' || lpad(g::text, 12, '0'), 'P' || g from generate_series(1, 47000) g where g % 3 <> 0;
insert into product_costs(product_id, cost) select 'P' || g, 5 + (g % 90) from generate_series(1, 47000) g;
-- branches, counters, sessions
insert into branches(id, name) select gen_random_uuid(), 'FP ' || g from generate_series(1, 10) g;
insert into users(id, email, name, role) select gen_random_uuid(), 'c' || g || '@x.com', 'Counter ' || g, 'counter' from generate_series(1, 120) g;
insert into users(id, email, name, role) values (gen_random_uuid(), 'acc1@x.com', 'Acc 1', 'accountant');
create temp table bn as select id, row_number() over (order by name) rn from branches;
create temp table un as select id, row_number() over (order by email) rn from users where role = 'counter';
insert into user_branches select u.id, b.id from un u join bn b on b.rn = 1 + ((u.rn - 1) % 10);
insert into user_branches select (select id from users where email = 'acc1@x.com'), id from branches;
insert into sessions(id, branch_id, session_date, day_no) select gen_random_uuid(), id, current_date, 1 from branches;
-- system pull: 8000 items per session
insert into snapshots(id, session_id, version, row_count) select gen_random_uuid(), id, 1, 8000 from sessions;
insert into snapshot_items(snapshot_id, product_id, system_qty, internal_category)
select n.id, 'P' || (1 + ((g * 5 + s.rn * 997) % 47000)), (g % 30) + 1, 'Cat ' || (g % 40)
from snapshots n join (select id, row_number() over () rn from sessions) s on s.id = n.session_id, generate_series(1, 8000) g
on conflict do nothing;
-- history: 150k counts spread over the sessions (round 1), as counters
set session_replication_role = replica;
insert into counts(session_id, round_no, product_id, barcode, qty, mode, counter_id, counter_name, stand_number, client_op_id, created_at, client_ts)
select s.id, 1, si.product_id, null, (g % 7) + 1, case when g % 11 = 0 then 'set' else 'add' end, u.id, u.name, (g % 6 + 1)::text, gen_random_uuid(),
       now() - (g || ' seconds')::interval, now() - (g || ' seconds')::interval
from generate_series(1, 150000) g
join (select id, row_number() over () rn from sessions) s on s.rn = 1 + (g % 10)
join lateral (select product_id from snapshot_items si2 join snapshots n2 on n2.id = si2.snapshot_id where n2.session_id = s.id offset (g % 7000) limit 1) si on true
join (select id, name, row_number() over () rn from users where role = 'counter') u on u.rn = 1 + (g % 120);
set session_replication_role = origin;
analyze;
SQL
psql -d "$DB" -Atc "select 'products', count(*) from products union all select 'counts', count(*) from counts union all select 'snapshot_items', count(*) from snapshot_items"
