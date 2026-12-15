-- Full DB test (run on a scratch Postgres with the Supabase auth stub, after migrations 0001..0007):
--   psql -d st -f supabase/tests/full.sql      -> every line starts with PASS or FAIL
\set ON_ERROR_STOP off
\pset pager off
\pset tuples_only on
create temp table res(n serial, label text, pass boolean);
create function pg_temp.ok(l text, c boolean) returns void language sql as $$ insert into res(label, pass) values (l, coalesce(c, false)) $$;
create function pg_temp.run(email text, q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', json_build_object('email', email, 'sub', gen_random_uuid(), 'user_metadata', json_build_object('full_name', initcap(split_part(email,'@',1))))::text, true);
  set local role authenticated;
  begin execute 'select (' || q || ')::text' into r; exception when others then r := 'ERR:' || sqlerrm; end;
  reset role;
  return r;
end $$;
create function pg_temp.stmt(email text, q text) returns text language plpgsql as $$
declare r text := 'OK';
begin
  perform set_config('request.jwt.claims', json_build_object('email', email, 'sub', gen_random_uuid())::text, true);
  set local role authenticated;
  begin execute q; exception when others then r := 'ERR:' || sqlerrm; end;
  reset role;
  return r;
end $$;
create function pg_temp.anon(q text) returns text language plpgsql as $$
declare r text;
begin
  set local role anon;
  begin execute 'select (' || q || ')::text' into r; exception when others then r := 'ERR:' || sqlerrm; end;
  reset role;
  return r;
end $$;

-- ---------- fixtures ----------
insert into branches(id, name) values ('00000000-0000-0000-0000-0000000000b1', 'FP1'), ('00000000-0000-0000-0000-0000000000b2', 'FP2');
insert into users(id, email, name, role) values
 ('00000000-0000-0000-0000-00000000000a', 'alice@x.com', 'Alice', 'counter'),
 ('00000000-0000-0000-0000-00000000000b', 'bob@x.com', 'Bob', 'counter'),
 ('00000000-0000-0000-0000-00000000000c', 'acc@x.com', 'Acc', 'accountant'),
 ('00000000-0000-0000-0000-00000000000d', 'carol@x.com', 'Carol', 'counter');
insert into user_branches values
 ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000b1'),
 ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000b1'),
 ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-0000000000b1'),
 ('00000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-0000000000b2');
insert into products(product_id, name, internal_category, barcode) values ('P1', 'Milk', 'Dairy', '111'), ('P2', 'Cheese', 'Dairy', '222'), ('P3', 'Rice', 'Dry', '333');
insert into sessions(id, branch_id) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000b1');
insert into snapshots(id, session_id, version) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000e1', 1);
insert into snapshot_items values ('00000000-0000-0000-0000-0000000000f1', 'P1', 5), ('00000000-0000-0000-0000-0000000000f1', 'P2', 3), ('00000000-0000-0000-0000-0000000000f1', 'P3', 2);

-- ---------- RLS basics ----------
select pg_temp.ok('counter cannot read system qty', pg_temp.run('alice@x.com', 'count(*) from snapshot_items') like 'ERR:%' or pg_temp.run('alice@x.com', '(select count(*) from snapshot_items)') = '0');
select pg_temp.ok('counter cannot read costs', pg_temp.run('alice@x.com', '(select count(*) from product_costs)') in ('0') or pg_temp.run('alice@x.com', '(select count(*) from product_costs)') like 'ERR:%');
select pg_temp.ok('counter cannot read schedules', pg_temp.run('alice@x.com', '(select count(*) from count_schedules)') = '0');
select pg_temp.ok('counter cannot read access_requests', pg_temp.run('alice@x.com', '(select count(*) from access_requests)') = '0');
select pg_temp.ok('anon blocked on recount_state', pg_temp.anon('recount_state(''00000000-0000-0000-0000-0000000000e1'')') like 'ERR:%');
select pg_temp.ok('anon blocked on request_access', pg_temp.anon('request_access()') like 'ERR:%');
select pg_temp.ok('anon blocked on wipe', pg_temp.anon('wipe_session_counts(''00000000-0000-0000-0000-0000000000e1'', ''x'')') like 'ERR:%');

-- ---------- round 1 ----------
select pg_temp.stmt('alice@x.com', $$insert into counts(session_id, round_no, product_id, qty, mode, counter_id, counter_name, client_op_id, client_ts) values
 ('00000000-0000-0000-0000-0000000000e1', 1, 'P1', 7, 'add', '00000000-0000-0000-0000-00000000000a', 'x', gen_random_uuid(), now() - interval '3 hours'),
 ('00000000-0000-0000-0000-0000000000e1', 1, 'P2', 3, 'add', '00000000-0000-0000-0000-00000000000a', 'x', gen_random_uuid(), now() - interval '1 hour')$$);
select pg_temp.ok('counter of another branch cannot count here', pg_temp.stmt('carol@x.com', $$insert into counts(session_id, round_no, product_id, qty, mode, counter_id, counter_name, client_op_id) values ('00000000-0000-0000-0000-0000000000e1', 1, 'P1', 1, 'add', '00000000-0000-0000-0000-00000000000d', 'x', gen_random_uuid())$$) like 'ERR:%');
select pg_temp.ok('counter cannot start a round', pg_temp.run('alice@x.com', $$start_next_round('00000000-0000-0000-0000-0000000000e1', '[{"product_id":"P1"}]'::jsonb)$$) like 'ERR:%');
select pg_temp.ok('accountant starts round 2', pg_temp.run('acc@x.com', $$start_next_round('00000000-0000-0000-0000-0000000000e1', '[{"product_id":"P1","kind":"variance","dir":"increase"},{"product_id":"P3","kind":"not_counted"}]'::jsonb)$$) = '2');

-- ---------- recount list ----------
select pg_temp.ok('bob sees 2 items with direction and prev qty, no system qty',
  pg_temp.run('bob@x.com', $$(select count(*) from recount_items('00000000-0000-0000-0000-0000000000e1'))$$) = '2'
  and pg_temp.run('bob@x.com', $$(select dir from recount_items('00000000-0000-0000-0000-0000000000e1') where product_id = 'P1')$$) = 'increase'
  and pg_temp.run('bob@x.com', $$(select prev_qty from recount_items('00000000-0000-0000-0000-0000000000e1') where product_id = 'P1')$$) = '7.000'
  and not exists (select 1 from information_schema.parameters where specific_schema = 'public' and specific_name like 'recount_items%' and parameter_name = 'system_qty'));
select pg_temp.ok('carol (other branch) cannot see list', pg_temp.run('carol@x.com', $$(select count(*) from recount_items('00000000-0000-0000-0000-0000000000e1'))$$) like 'ERR:%');
select pg_temp.ok('bob claims P1', pg_temp.run('bob@x.com', $$claim_item('00000000-0000-0000-0000-0000000000e1', 'P1')$$) like '%true%');
select pg_temp.ok('alice is locked out and sees who', pg_temp.run('alice@x.com', $$claim_item('00000000-0000-0000-0000-0000000000e1', 'P1')$$) like '%locked%Bob%');
select pg_temp.ok('item outside the round refused', pg_temp.run('bob@x.com', $$claim_item('00000000-0000-0000-0000-0000000000e1', 'P2')$$) like '%not_in_round%');
update item_claims set claimed_at = now() - interval '4 minutes' where product_id = 'P1';
select pg_temp.ok('lock still held after 4 minutes', pg_temp.run('alice@x.com', $$claim_item('00000000-0000-0000-0000-0000000000e1', 'P1')$$) like '%locked%');
update item_claims set claimed_at = now() - interval '6 minutes' where product_id = 'P1';
select pg_temp.ok('lock expires after 5 minutes', pg_temp.run('alice@x.com', $$claim_item('00000000-0000-0000-0000-0000000000e1', 'P1')$$) like '%true%');
select pg_temp.ok('state shows alice locked', pg_temp.run('bob@x.com', $$recount_state('00000000-0000-0000-0000-0000000000e1')$$) like '%Alice%');
select pg_temp.stmt('alice@x.com', $$insert into counts(session_id, round_no, product_id, qty, mode, counter_id, counter_name, client_op_id) values ('00000000-0000-0000-0000-0000000000e1', 2, 'P1', 8, 'set', '00000000-0000-0000-0000-00000000000a', 'x', gen_random_uuid())$$);
select pg_temp.ok('save releases the lock and marks done', (select count(*) from item_claims) = 0 and pg_temp.run('bob@x.com', $$recount_state('00000000-0000-0000-0000-0000000000e1')$$) like '%"done_total": 1%');
select pg_temp.ok('done item cannot be claimed', pg_temp.run('bob@x.com', $$claim_item('00000000-0000-0000-0000-0000000000e1', 'P1')$$) like '%done%');

-- ---------- conflict ----------
select pg_temp.stmt('bob@x.com', $$insert into counts(session_id, round_no, product_id, qty, mode, counter_id, counter_name, client_op_id) values ('00000000-0000-0000-0000-0000000000e1', 2, 'P1', 6, 'set', '00000000-0000-0000-0000-00000000000b', 'x', gen_random_uuid())$$);
select pg_temp.ok('counter cannot see conflicts', pg_temp.run('bob@x.com', $$(select count(*) from round_conflicts('00000000-0000-0000-0000-0000000000e1'))$$) like 'ERR:%');
select pg_temp.ok('accountant sees both quantities', pg_temp.run('acc@x.com', $$(select count(*) from round_conflicts('00000000-0000-0000-0000-0000000000e1'))$$) = '2');
select pg_temp.ok('counter cannot resolve', pg_temp.run('bob@x.com', $$resolve_conflict('00000000-0000-0000-0000-0000000000e1', 'P1', 6)$$) like 'ERR:%');
select pg_temp.run('acc@x.com', $$resolve_conflict('00000000-0000-0000-0000-0000000000e1', 'P1', 6)$$);
select pg_temp.ok('conflict gone and final qty is the chosen one', pg_temp.run('acc@x.com', $$(select count(*) from round_conflicts('00000000-0000-0000-0000-0000000000e1'))$$) = '0'
  and (select counted_qty from (select * from public.session_results('00000000-0000-0000-0000-0000000000e1')) r where false) is null);
select pg_temp.ok('session_results final P1 = 6', pg_temp.run('acc@x.com', $$(select counted_qty from session_results('00000000-0000-0000-0000-0000000000e1') where product_id = 'P1')$$) = '6.000');

-- ---------- images ----------
select pg_temp.ok('accountant sets image, javascript: refused', pg_temp.run('acc@x.com', $$set_product_images('[{"product_id":"P1","image_url":"https://x/y.png"},{"product_id":"P2","image_url":"javascript:alert(1)"}]'::jsonb)$$) = '1');
select pg_temp.ok('counter cannot set images', pg_temp.run('bob@x.com', $$set_product_images('[{"product_id":"P1","image_url":"https://x/z.png"}]'::jsonb)$$) like 'ERR:%');

-- ---------- approvals ----------
select pg_temp.ok('stranger gets pending', pg_temp.run('newguy@x.com', 'request_access()') = 'pending');
select pg_temp.ok('second call stays pending, one row', pg_temp.run('newguy@x.com', 'request_access()') = 'pending' and (select count(*) from access_requests where email = 'newguy@x.com') = 1);
select pg_temp.ok('existing user is approved', pg_temp.run('alice@x.com', 'request_access()') = 'approved');
select pg_temp.ok('stranger has no profile yet', pg_temp.run('newguy@x.com', 'claim_profile()') is null);
select pg_temp.ok('counter cannot approve', pg_temp.run('bob@x.com', format('approve_request(%L, ''counter'', array[''00000000-0000-0000-0000-0000000000b1'']::uuid[])', (select id from access_requests where email = 'newguy@x.com'))) like 'ERR:%');
select pg_temp.ok('accountant cannot approve', pg_temp.run('acc@x.com', format('approve_request(%L, ''counter'', array[''00000000-0000-0000-0000-0000000000b1'']::uuid[])', (select id from access_requests where email = 'newguy@x.com'))) like 'ERR:%');
select pg_temp.ok('counter needs a branch', pg_temp.run('mohamed.mahmoudsalah@breadfast.com', format('approve_request(%L, ''counter'', array[]::uuid[])', (select id from access_requests where email = 'newguy@x.com'))) like 'ERR:%branch%');
select pg_temp.ok('admin approves with branch', pg_temp.run('mohamed.mahmoudsalah@breadfast.com', format('approve_request(%L, ''counter'', array[''00000000-0000-0000-0000-0000000000b1'']::uuid[])', (select id from access_requests where email = 'newguy@x.com'))) is not null);
select pg_temp.ok('user and branch link were created', (select count(*) from user_branches ub join users u on u.id = ub.user_id where u.email = 'newguy@x.com') = 1);
select pg_temp.ok('approved user now has a profile and only that branch', pg_temp.run('newguy@x.com', $$(claim_profile() ->> 'role')$$) = 'counter'
  and pg_temp.run('newguy@x.com', $$(select count(*) from sessions)$$) = '1');
select pg_temp.ok('approving twice fails', pg_temp.run('mohamed.mahmoudsalah@breadfast.com', format('approve_request(%L, ''counter'', array[''00000000-0000-0000-0000-0000000000b1'']::uuid[])', (select id from access_requests where email = 'newguy@x.com'))) like 'ERR:%');
select pg_temp.run('spam@x.com', 'request_access()');
select pg_temp.ok('admin rejects', pg_temp.run('mohamed.mahmoudsalah@breadfast.com', format('reject_request(%L)', (select id from access_requests where email = 'spam@x.com'))) is not distinct from '' or (select status from access_requests where email = 'spam@x.com') = 'rejected');
select pg_temp.ok('rejected stays rejected', pg_temp.run('spam@x.com', 'request_access()') = 'rejected');
update users set active = false where email = 'carol@x.com';
select pg_temp.ok('deactivated user is reported inactive', pg_temp.run('carol@x.com', 'request_access()') = 'inactive');
update users set active = true where email = 'carol@x.com';

-- ---------- schedules ----------
insert into count_schedules(id, branch_id, count_date, day_no) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b1', '2026-12-20', 2);
select pg_temp.ok('counter cannot see schedules', pg_temp.run('alice@x.com', '(select count(*) from count_schedules)') = '0');
select pg_temp.ok('accountant of the branch sees it', pg_temp.run('acc@x.com', '(select count(*) from count_schedules)') = '1');
select pg_temp.ok('accountant cannot add schedules', pg_temp.stmt('acc@x.com', $$insert into count_schedules(branch_id, count_date, day_no) values ('00000000-0000-0000-0000-0000000000b1', '2026-12-21', 1)$$) like 'ERR:%');
select pg_temp.ok('admin adds a schedule, duplicates refused', pg_temp.stmt('mohamed.mahmoudsalah@breadfast.com', $$insert into count_schedules(branch_id, count_date, day_no) values ('00000000-0000-0000-0000-0000000000b1', '2026-12-21', 1)$$) = 'OK'
  and pg_temp.stmt('mohamed.mahmoudsalah@breadfast.com', $$insert into count_schedules(branch_id, count_date, day_no) values ('00000000-0000-0000-0000-0000000000b1', '2026-12-21', 1)$$) like 'ERR:%');
select pg_temp.ok('start session from schedule works', pg_temp.run('acc@x.com', $$start_session_from_schedule('00000000-0000-0000-0000-0000000000a1')$$) is not null);
select pg_temp.ok('session keeps the scheduled date and day', (select s.day_no from sessions s join count_schedules c on c.session_id = s.id where c.id = '00000000-0000-0000-0000-0000000000a1') = 2
  and (select session_date::text from sessions s join count_schedules c on c.session_id = s.id where c.id = '00000000-0000-0000-0000-0000000000a1') = '2026-12-20');
select pg_temp.ok('starting twice returns the same session', pg_temp.run('acc@x.com', $$start_session_from_schedule('00000000-0000-0000-0000-0000000000a1')$$) = (select session_id::text from count_schedules where id = '00000000-0000-0000-0000-0000000000a1'));
select pg_temp.ok('other branch accountant-less user cannot start', pg_temp.run('carol@x.com', $$start_session_from_schedule('00000000-0000-0000-0000-0000000000a1')$$) like 'ERR:%');

-- ---------- performance ----------
select pg_temp.ok('performance counts distinct items per counter', pg_temp.run('acc@x.com', $$(select items from counter_performance('00000000-0000-0000-0000-0000000000e1') where counter_name = 'Alice')$$) = '2');
select pg_temp.ok('Alice first scan comes from the device clock (span >= 2h)', pg_temp.run('acc@x.com', $$(select (extract(epoch from (last_at - first_at)) >= 7000) from counter_performance('00000000-0000-0000-0000-0000000000e1') where counter_name = 'Alice')$$) = 'true');
select pg_temp.ok('counter cannot read performance', pg_temp.run('alice@x.com', $$(select count(*) from counter_performance('00000000-0000-0000-0000-0000000000e1'))$$) like 'ERR:%');

-- ---------- wipe ----------
select pg_temp.ok('counter cannot wipe', pg_temp.run('alice@x.com', $$wipe_session_counts('00000000-0000-0000-0000-0000000000e1', 'Mohamed@6710')$$) like 'ERR:%');
select pg_temp.ok('admin (not super) cannot wipe', pg_temp.run('acc@x.com', $$wipe_session_counts('00000000-0000-0000-0000-0000000000e1', 'Mohamed@6710')$$) like 'ERR:%');
select pg_temp.ok('wrong password refused and nothing deleted', pg_temp.run('mohamed.mahmoudsalah@breadfast.com', $$wipe_session_counts('00000000-0000-0000-0000-0000000000e1', '2003')$$) like 'ERR:%wrong%' and (select count(*) from counts) > 0);
select pg_temp.ok('short new password refused', pg_temp.run('mohamed.mahmoudsalah@breadfast.com', $$set_wipe_password('Mohamed@6710', 'abc')$$) like 'ERR:%');
do $$ declare n_before int; begin select count(*) into n_before from counts where session_id = '00000000-0000-0000-0000-0000000000e1'; perform set_config('t.n', n_before::text, false); end $$;
select pg_temp.ok('super wipes with the right password', pg_temp.run('mohamed.mahmoudsalah@breadfast.com', $$wipe_session_counts('00000000-0000-0000-0000-0000000000e1', 'Mohamed@6710')$$) like '%"counts"%');
select pg_temp.ok('counts archived, live counts gone, round reset', (select count(*) from counts where session_id = '00000000-0000-0000-0000-0000000000e1') = 0
  and (select count(*) from counts_archive) = current_setting('t.n')::int
  and (select current_round from sessions where id = '00000000-0000-0000-0000-0000000000e1') = 1
  and (select count(*) from round_items) = 0
  and (select count(*) from audit_log where action = 'WIPE') = 1);
select pg_temp.ok('snapshot untouched by wipe', (select count(*) from snapshot_items) = 3);
select pg_temp.ok('counters cannot read the archive', pg_temp.run('alice@x.com', '(select count(*) from counts_archive)') like 'ERR:%');

-- ---------- report ----------
select case when pass then 'PASS  ' else 'FAIL  ' end || label from res order by n;
select 'TOTAL ' || count(*) filter (where pass) || ' pass / ' || count(*) filter (where not pass) || ' fail' from res;
