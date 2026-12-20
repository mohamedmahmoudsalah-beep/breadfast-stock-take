-- run after setup.sh: starts round 2 on the first session and builds the tables the pgbench scripts read
drop table if exists bench_users;
create table bench_users as
select row_number() over (order by u.email) rn, u.email, s.id as sid
from users u join user_branches ub on ub.user_id = u.id join sessions s on s.branch_id = ub.branch_id
where u.role = 'counter' and s.current_round = 1;
grant select on bench_users to authenticated;

select set_config('request.jwt.claims', json_build_object('email', 'mohamed.mahmoudsalah@breadfast.com', 'sub', gen_random_uuid())::text, false);
set role authenticated;
select start_next_round(s.id, (select jsonb_agg(jsonb_build_object('product_id', product_id, 'kind', 'variance', 'dir', 'increase'))
                               from (select si.product_id from snapshot_items si join snapshots n on n.id = si.snapshot_id where n.session_id = s.id limit 2000) x))
from (select id from sessions where current_round = 1 order by id limit 1) s;
reset role;

drop table if exists bench_r2;
create table bench_r2 as
select row_number() over (order by ri.product_id) rn, ri.product_id, ri.session_id as sid
from round_items ri join sessions s on s.id = ri.session_id and s.current_round = ri.round_no where ri.round_no = 2;
grant select on bench_r2 to authenticated;
drop table if exists bench_c2;
create table bench_c2 as
select row_number() over (order by u.email) rn, u.email from users u join user_branches ub on ub.user_id = u.id
where u.role = 'counter' and ub.branch_id = (select branch_id from sessions where current_round = 2 limit 1);
grant select on bench_c2 to authenticated;
-- sessions still in round 1 for the scan workload
delete from bench_users where sid in (select id from sessions where current_round = 2);
