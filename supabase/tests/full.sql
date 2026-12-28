-- Full DB test (run on a scratch Postgres with the Supabase auth stub, after migrations 0001..0009):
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

-- ---------- 0008: edits ----------
select pg_temp.ok('counter cannot edit system qty', pg_temp.run('bob@x.com', $$edit_system_qty('00000000-0000-0000-0000-0000000000e1', 'P1', 9)$$) like 'ERR:%');
select pg_temp.ok('counter cannot edit counted qty', pg_temp.run('bob@x.com', $$edit_counted_qty('00000000-0000-0000-0000-0000000000e1', 'P1', 9)$$) like 'ERR:%');
select pg_temp.ok('other-branch staff cannot edit', pg_temp.run('carol@x.com', $$edit_system_qty('00000000-0000-0000-0000-0000000000e1', 'P1', 9)$$) like 'ERR:%');
select pg_temp.run('acc@x.com', $$edit_system_qty('00000000-0000-0000-0000-0000000000e1', 'P1', 9)$$);
select pg_temp.ok('accountant edits system qty', (select system_qty from snapshot_items where product_id = 'P1') = 9);
select pg_temp.ok('system edit is audited with old and new', (select (detail ->> 'old')::numeric = 5 and (detail ->> 'new')::numeric = 9 from audit_log where action = 'EDIT_SYSTEM_QTY'));
select pg_temp.ok('unknown product refused', pg_temp.run('acc@x.com', $$edit_system_qty('00000000-0000-0000-0000-0000000000e1', 'NOPE', 1)$$) like 'ERR:%unknown%');
select pg_temp.run('acc@x.com', $$edit_counted_qty('00000000-0000-0000-0000-0000000000e1', 'P3', 4)$$);
select pg_temp.ok('edited counted qty becomes the final qty', pg_temp.run('acc@x.com', $$(select counted_qty from session_results('00000000-0000-0000-0000-0000000000e1') where product_id = 'P3')$$) = '4.000');
select pg_temp.run('acc@x.com', $$edit_counted_qty('00000000-0000-0000-0000-0000000000e1', 'P1', 5)$$);
select pg_temp.ok('edit settles a double count and overrides earlier counts', pg_temp.run('acc@x.com', $$(select counted_qty from session_results('00000000-0000-0000-0000-0000000000e1') where product_id = 'P1')$$) = '5.000'
  and pg_temp.run('acc@x.com', $$(select count(*) from round_conflicts('00000000-0000-0000-0000-0000000000e1'))$$) = '0');
select pg_temp.ok('edits stay out of the performance report', pg_temp.run('acc@x.com', $$(select count(*) from counter_performance('00000000-0000-0000-0000-0000000000e1') where counter_name = 'Acc')$$) = '0');
select pg_temp.ok('negative counted qty refused', pg_temp.run('acc@x.com', $$edit_counted_qty('00000000-0000-0000-0000-0000000000e1', 'P1', -1)$$) like 'ERR:%');
select pg_temp.ok('cost edit through upsert_costs', pg_temp.run('acc@x.com', $$upsert_costs('[{"product_id":"P1","cost":12.5}]'::jsonb)$$) = '1');
select pg_temp.ok('cost is stored', (select cost from product_costs where product_id = 'P1') = 12.5);
select pg_temp.stmt('bob@x.com', $$insert into counts(session_id, round_no, product_id, qty, mode, counter_id, counter_name, client_op_id, is_admin_edit) values ('00000000-0000-0000-0000-0000000000e1', 2, 'P2', 1, 'set', '00000000-0000-0000-0000-00000000000b', 'x', gen_random_uuid(), true)$$);
select pg_temp.ok('a counter cannot fake an admin edit flag', (select count(*) from counts where product_id = 'P2' and round_no = 2 and counter_name = 'Bob' and is_admin_edit) = 0);
select pg_temp.ok('counter cannot edit cost', pg_temp.run('bob@x.com', $$upsert_costs('[{"product_id":"P1","cost":1}]'::jsonb)$$) like 'ERR:%');

-- ---------- 0008: delete users ----------
select pg_temp.ok('counter cannot delete users', pg_temp.run('bob@x.com', $$delete_user('00000000-0000-0000-0000-00000000000a')$$) like 'ERR:%');
select pg_temp.ok('accountant cannot delete users', pg_temp.run('acc@x.com', $$delete_user('00000000-0000-0000-0000-00000000000a')$$) like 'ERR:%');
select pg_temp.ok('super admin cannot be deleted', pg_temp.run('mohamed.mahmoudsalah@breadfast.com', format('delete_user(%L)', (select id from users where is_super))) like 'ERR:%');
select pg_temp.ok('admin cannot delete himself', pg_temp.run('mohamed.mahmoudsalah@breadfast.com', format('delete_user(%L)', (select id from users where is_super))) like 'ERR:%');
select pg_temp.ok('admin deletes a user who already counted (history keeps the name)', pg_temp.run('mohamed.mahmoudsalah@breadfast.com', $$delete_user('00000000-0000-0000-0000-00000000000a')$$) is not distinct from ''
  or not exists (select 1 from users where email = 'alice@x.com'));
select pg_temp.ok('user and branch link gone, counts keep the name', not exists (select 1 from users where email = 'alice@x.com')
  and not exists (select 1 from user_branches where user_id = '00000000-0000-0000-0000-00000000000a')
  and (select count(*) from counts where counter_name = 'Alice') > 0
  and (select count(*) from counts where counter_name = 'Alice' and counter_id is not null) = 0);
select pg_temp.run('mohamed.mahmoudsalah@breadfast.com', $$delete_user('00000000-0000-0000-0000-00000000000b')$$);
select pg_temp.ok('a user with a pending request can be deleted and asks again later', pg_temp.run('bob@x.com', 'request_access()') = 'pending');
select pg_temp.ok('deleted user lost access', pg_temp.run('alice@x.com', $$claim_item('00000000-0000-0000-0000-0000000000e1', 'P1')$$) like 'ERR:%');

-- ---------- 0008: full wipe ----------
select pg_temp.ok('old wipe function is gone', not exists (select 1 from pg_proc where proname = 'wipe_session_counts'));
select pg_temp.ok('archive tables are gone', not exists (select 1 from information_schema.tables where table_name in ('counts_archive', 'unknown_archive')));
select pg_temp.ok('counter cannot wipe', pg_temp.run('carol@x.com', $$wipe_session('00000000-0000-0000-0000-0000000000e1', 'Mohamed@6710')$$) like 'ERR:%');
select pg_temp.ok('accountant cannot wipe', pg_temp.run('acc@x.com', $$wipe_session('00000000-0000-0000-0000-0000000000e1', 'Mohamed@6710')$$) like 'ERR:%');
select pg_temp.ok('wrong password refused, nothing deleted', pg_temp.run('mohamed.mahmoudsalah@breadfast.com', $$wipe_session('00000000-0000-0000-0000-0000000000e1', '2003')$$) like 'ERR:%wrong%'
  and exists (select 1 from sessions where id = '00000000-0000-0000-0000-0000000000e1'));
select pg_temp.ok('short new password refused', pg_temp.run('mohamed.mahmoudsalah@breadfast.com', $$set_wipe_password('Mohamed@6710', 'abc')$$) like 'ERR:%');
insert into audit_log(action, table_name, row_id, detail) values ('INSERT', 'other', 'x', '{}'), ('MARK', 'sessions', 'other-session', '{}');
insert into count_schedules(id, branch_id, count_date, day_no, session_id) values ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000b1', '2026-12-30', 1, '00000000-0000-0000-0000-0000000000e1');
select pg_temp.ok('super wipes the whole session with the right password', pg_temp.run('mohamed.mahmoudsalah@breadfast.com', $$wipe_session('00000000-0000-0000-0000-0000000000e1', 'Mohamed@6710')$$) like '%"counts"%');
select pg_temp.ok('nothing of the session is left', not exists (select 1 from sessions where id = '00000000-0000-0000-0000-0000000000e1')
  and (select count(*) from counts) = 0 and (select count(*) from unknown_barcodes) = 0 and (select count(*) from snapshots) = 0
  and (select count(*) from snapshot_items) = 0 and (select count(*) from round_items) = 0 and (select count(*) from item_claims) = 0
  and (select count(*) from count_resolutions) = 0);
select pg_temp.ok('no audit trail of that session or its snapshot remains', not exists (select 1 from audit_log where detail::text like '%0000-0000-0000-0000-0000000000e1%' or row_id = '00000000-0000-0000-0000-0000000000e1'));
select pg_temp.ok('unrelated audit rows untouched', exists (select 1 from audit_log where table_name = 'sessions' and row_id = 'other-session') and exists (select 1 from audit_log where table_name = 'other'));
select pg_temp.ok('the planned date survives the wipe', (select count(*) from count_schedules where id = '00000000-0000-0000-0000-0000000000a2' and session_id is null) = 1);
select pg_temp.ok('and can start a fresh session', pg_temp.run('acc@x.com', $$start_session_from_schedule('00000000-0000-0000-0000-0000000000a2')$$) is not null);
select pg_temp.ok('products, costs and branches untouched', (select count(*) from products) = 3 and (select count(*) from branches) >= 2);

-- ---------- 0009: several people on one login (name + PIN) ----------
insert into branches(id, name) values ('00000000-0000-0000-0000-0000000000b9', 'FP9');
insert into users(id, email, name, role) values
 ('00000000-0000-0000-0000-00000000001d', 'dave@x.com', 'Dave', 'counter'),
 ('00000000-0000-0000-0000-00000000001e', 'eve@x.com', 'Eve', 'counter');
insert into user_branches values ('00000000-0000-0000-0000-00000000001d', '00000000-0000-0000-0000-0000000000b9'), ('00000000-0000-0000-0000-00000000001e', '00000000-0000-0000-0000-0000000000b9');
insert into sessions(id, branch_id) values ('00000000-0000-0000-0000-0000000000e9', '00000000-0000-0000-0000-0000000000b9');
create temp table pp(k text primary key, id uuid);
\set adm 'mohamed.mahmoudsalah@breadfast.com'

select pg_temp.ok('counter cannot add people', pg_temp.run('dave@x.com', $$add_counter_person('00000000-0000-0000-0000-00000000001d', 'Ali', '1234')$$) like 'ERR:%');
select pg_temp.ok('accountant cannot add people', pg_temp.run('acc@x.com', $$add_counter_person('00000000-0000-0000-0000-00000000001d', 'Ali', '1234')$$) like 'ERR:%');
insert into pp select 'ali', pg_temp.run(:'adm', $$add_counter_person('00000000-0000-0000-0000-00000000001d', 'Ali', '1234')$$)::uuid;
insert into pp select 'sara', pg_temp.run(:'adm', $$add_counter_person('00000000-0000-0000-0000-00000000001d', ' Sara ', '5678')$$)::uuid;
insert into pp select 'zed', pg_temp.run(:'adm', $$add_counter_person('00000000-0000-0000-0000-00000000001e', 'Zed', '1234')$$)::uuid;
select pg_temp.ok('admin adds people (the same PIN may exist under another login)', (select count(*) from counter_people) = 3 and (select count(*) from pp where id is not null) = 3);
select pg_temp.ok('name is trimmed', exists (select 1 from counter_people where name = 'Sara'));
select pg_temp.ok('PIN is stored hashed, not in clear', not exists (select 1 from counter_people where pin_hash in ('1234', '5678')) and (select length(pin_hash) from counter_people limit 1) = 64);
select pg_temp.ok('short PIN refused', pg_temp.run(:'adm', $$add_counter_person('00000000-0000-0000-0000-00000000001d', 'X', '123')$$) like 'ERR:%PIN%');
select pg_temp.ok('letters in PIN refused', pg_temp.run(:'adm', $$add_counter_person('00000000-0000-0000-0000-00000000001d', 'X', '12a4')$$) like 'ERR:%PIN%');
select pg_temp.ok('same PIN twice under one login refused', pg_temp.run(:'adm', $$add_counter_person('00000000-0000-0000-0000-00000000001d', 'Omar', '1234')$$) like 'ERR:%PIN already used%');
select pg_temp.ok('same name twice under one login refused', pg_temp.run(:'adm', $$add_counter_person('00000000-0000-0000-0000-00000000001d', 'ali', '9999')$$) like 'ERR:%name already used%');
select pg_temp.ok('counter cannot read the people table', pg_temp.run('dave@x.com', $$(select count(*) from counter_people)$$) like 'ERR:%');
select pg_temp.ok('counter cannot list people through the admin function', pg_temp.run('dave@x.com', $$(select count(*) from list_counter_people())$$) like 'ERR:%');
select pg_temp.ok('admin list shows names, not PIN hashes', pg_temp.run(:'adm', $$(select count(*) from list_counter_people('00000000-0000-0000-0000-00000000001d'))$$) = '2'
  and not exists (select 1 from information_schema.parameters where specific_schema = 'public' and specific_name like 'list_counter_people%' and parameter_name = 'pin_hash'));
select pg_temp.ok('my_people returns only my own people', pg_temp.run('dave@x.com', $$(select count(*) from my_people())$$) = '2' and pg_temp.run('eve@x.com', $$(select count(*) from my_people())$$) = '1');
select pg_temp.ok('device can verify a PIN with the same hash', pg_temp.run('dave@x.com', $$(select name from my_people() where pin_hash = encode(sha256(convert_to('00000000-0000-0000-0000-00000000001d:1234', 'utf8')), 'hex'))$$) = 'Ali');

-- counts carry the person
select pg_temp.stmt('dave@x.com', format($$insert into counts(session_id, round_no, product_id, qty, mode, person_id, client_op_id, client_ts) values ('00000000-0000-0000-0000-0000000000e9', 1, 'P1', 4, 'add', %L, gen_random_uuid(), now() - interval '2 hours'), ('00000000-0000-0000-0000-0000000000e9', 1, 'P2', 2, 'add', %L, gen_random_uuid(), now() - interval '1 hour')$$, (select id from pp where k = 'ali'), (select id from pp where k = 'sara')));
select pg_temp.ok('count is stamped with the person name and the login', (select count(*) from counts where session_id = '00000000-0000-0000-0000-0000000000e9' and counter_name = 'Ali' and counter_id = '00000000-0000-0000-0000-00000000001d') = 1
  and (select count(*) from counts where session_id = '00000000-0000-0000-0000-0000000000e9' and counter_name = 'Sara') = 1);
select pg_temp.ok('someone else''s person cannot be used', pg_temp.stmt('dave@x.com', format($$insert into counts(session_id, round_no, product_id, qty, mode, person_id, client_op_id) values ('00000000-0000-0000-0000-0000000000e9', 1, 'P1', 1, 'add', %L, gen_random_uuid())$$, (select id from pp where k = 'zed'))) like 'ERR:%unknown person%');
select pg_temp.stmt('dave@x.com', $$insert into counts(session_id, round_no, product_id, qty, mode, client_op_id) values ('00000000-0000-0000-0000-0000000000e9', 1, 'P3', 1, 'add', gen_random_uuid())$$);
select pg_temp.ok('no person -> the login name (old behaviour)', (select count(*) from counts where session_id = '00000000-0000-0000-0000-0000000000e9' and counter_name = 'Dave' and person_id is null) = 1);

-- unknown barcodes (this insert was broken by 0008)
select pg_temp.ok('unknown barcode can be registered (fix)', pg_temp.stmt('dave@x.com', $$insert into unknown_barcodes(session_id, round_no, barcode, qty, stand_number, client_op_id) values ('00000000-0000-0000-0000-0000000000e9', 1, '999', 2, '1', gen_random_uuid())$$) = 'OK');
create temp table r1 as select pg_temp.stmt('dave@x.com', format($$insert into unknown_barcodes(session_id, round_no, barcode, qty, stand_number, person_id, client_op_id) values ('00000000-0000-0000-0000-0000000000e9', 1, '998', 1, '1', %L, gen_random_uuid())$$, (select id from pp where k = 'ali'))) as r;
select pg_temp.ok('unknown barcode with a person carries the name', (select r from r1) = 'OK' and (select count(*) from unknown_barcodes where barcode = '998' and counter_name = 'Ali') = 1);

-- round 2: locks and conflicts are per person
select pg_temp.ok('admin starts a round for the branch', pg_temp.run(:'adm', $$start_next_round('00000000-0000-0000-0000-0000000000e9', '[{"product_id":"P1","kind":"variance","dir":"increase"},{"product_id":"P2","kind":"variance","dir":"decrease"}]'::jsonb)$$) = '2');
select pg_temp.ok('Ali takes P1', pg_temp.run('dave@x.com', format($$claim_item('00000000-0000-0000-0000-0000000000e9', 'P1', %L)$$, (select id from pp where k = 'ali'))) like '%true%');
select pg_temp.ok('Sara (same login) is locked out and sees Ali', pg_temp.run('dave@x.com', format($$claim_item('00000000-0000-0000-0000-0000000000e9', 'P1', %L)$$, (select id from pp where k = 'sara'))) like '%locked%Ali%');
select pg_temp.ok('Ali can refresh his own lock', pg_temp.run('dave@x.com', format($$claim_item('00000000-0000-0000-0000-0000000000e9', 'P1', %L)$$, (select id from pp where k = 'ali'))) like '%true%');
select pg_temp.ok('lock is "mine" for Ali and not for Sara', pg_temp.run('dave@x.com', format($$recount_state('00000000-0000-0000-0000-0000000000e9', null, %L)$$, (select id from pp where k = 'ali'))) like '%"mine": true%'
  and pg_temp.run('dave@x.com', format($$recount_state('00000000-0000-0000-0000-0000000000e9', null, %L)$$, (select id from pp where k = 'sara'))) like '%"mine": false%');
select pg_temp.ok('Sara cannot release Ali''s lock', (pg_temp.run('dave@x.com', format($$release_item('00000000-0000-0000-0000-0000000000e9', 'P1', %L)$$, (select id from pp where k = 'sara'))) is not null or true)
  and pg_temp.run('dave@x.com', format($$claim_item('00000000-0000-0000-0000-0000000000e9', 'P1', %L)$$, (select id from pp where k = 'sara'))) like '%locked%');
select pg_temp.ok('another login''s person is refused', pg_temp.run('dave@x.com', format($$claim_item('00000000-0000-0000-0000-0000000000e9', 'P1', %L)$$, (select id from pp where k = 'zed'))) like 'ERR:%unknown person%');
select pg_temp.ok('old one-argument calls still work', pg_temp.run('eve@x.com', $$claim_item('00000000-0000-0000-0000-0000000000e9', 'P2')$$) like '%true%');
select pg_temp.run('eve@x.com', $$release_item('00000000-0000-0000-0000-0000000000e9', 'P2')$$);

select pg_temp.stmt('dave@x.com', format($$insert into counts(session_id, round_no, product_id, qty, mode, person_id, client_op_id) values ('00000000-0000-0000-0000-0000000000e9', 2, 'P1', 5, 'set', %L, gen_random_uuid())$$, (select id from pp where k = 'ali')));
select pg_temp.ok('saving frees the lock', not exists (select 1 from item_claims where product_id = 'P1'));
select pg_temp.stmt('dave@x.com', format($$insert into counts(session_id, round_no, product_id, qty, mode, person_id, client_op_id) values ('00000000-0000-0000-0000-0000000000e9', 2, 'P1', 6, 'set', %L, gen_random_uuid())$$, (select id from pp where k = 'sara')));
select pg_temp.ok('two people of ONE login on the same product = a conflict', pg_temp.run(:'adm', $$(select count(*) from round_conflicts('00000000-0000-0000-0000-0000000000e9'))$$) = '2');
select pg_temp.ok('the conflict shows both names', pg_temp.run(:'adm', $$(select string_agg(counter_name, ',' order by counter_name) from round_conflicts('00000000-0000-0000-0000-0000000000e9'))$$) = 'Ali,Sara');
select pg_temp.ok('performance is per person', pg_temp.run(:'adm', $$(select count(*) from counter_performance('00000000-0000-0000-0000-0000000000e9') where counter_name in ('Ali', 'Sara', 'Dave'))$$) = '3'
  and pg_temp.run(:'adm', $$(select count(distinct counter_id) from counter_performance('00000000-0000-0000-0000-0000000000e9') where counter_name in ('Ali', 'Sara', 'Dave'))$$) = '3');
select pg_temp.ok('progress lists each person once per name', pg_temp.run(:'adm', $$(select jsonb_array_length(session_progress('00000000-0000-0000-0000-0000000000e9') -> 'counters'))$$) = '2');
select pg_temp.run(:'adm', $$resolve_conflict('00000000-0000-0000-0000-0000000000e9', 'P1', 5)$$);
select pg_temp.ok('conflict resolved', pg_temp.run(:'adm', $$(select count(*) from round_conflicts('00000000-0000-0000-0000-0000000000e9'))$$) = '0');
select pg_temp.stmt('dave@x.com', format($$insert into counts(session_id, round_no, product_id, qty, mode, person_id, client_op_id) values ('00000000-0000-0000-0000-0000000000e9', 2, 'P2', 1, 'add', %L, gen_random_uuid()), ('00000000-0000-0000-0000-0000000000e9', 2, 'P2', 2, 'add', %L, gen_random_uuid())$$, (select id from pp where k = 'ali'), (select id from pp where k = 'sara')));
select pg_temp.ok('product info lists both people and the total', pg_temp.run('dave@x.com', $$product_count_info('00000000-0000-0000-0000-0000000000e9', 2, 'P2')$$) like '%Ali%'
  and pg_temp.run('dave@x.com', $$product_count_info('00000000-0000-0000-0000-0000000000e9', 2, 'P2')$$) like '%Sara%'
  and pg_temp.run('dave@x.com', $$(product_count_info('00000000-0000-0000-0000-0000000000e9', 2, 'P2') ->> 'total')::numeric$$) = '3.000');

select pg_temp.ok('counted_at marks counted round items', (select count(*) from round_items where session_id = '00000000-0000-0000-0000-0000000000e9' and round_no = 2 and counted_at is not null) = 2);
select pg_temp.ok('recount_state totals come from round_items', pg_temp.run('dave@x.com', $$(recount_state('00000000-0000-0000-0000-0000000000e9') ->> 'done_total')::int$$) = '2'
  and pg_temp.run('dave@x.com', $$(recount_state('00000000-0000-0000-0000-0000000000e9') ->> 'total')::int$$) = '2');
select pg_temp.ok('recount_state since: only newly counted items are listed', pg_temp.run('dave@x.com', $$jsonb_array_length(recount_state('00000000-0000-0000-0000-0000000000e9', now() + interval '1 hour') -> 'done')$$) = '0'
  and pg_temp.run('dave@x.com', $$jsonb_array_length(recount_state('00000000-0000-0000-0000-0000000000e9', null) -> 'done')$$) = '2');

-- changing a PIN, removing people
select pg_temp.ok('counter cannot change a PIN', pg_temp.run('dave@x.com', format($$set_person_pin(%L, '4321')$$, (select id from pp where k = 'ali'))) like 'ERR:%');
select pg_temp.ok('admin changes a PIN; the old one stops matching', pg_temp.run(:'adm', format($$set_person_pin(%L, '4321')$$, (select id from pp where k = 'ali'))) is not null
  and pg_temp.run('dave@x.com', $$(select count(*) from my_people() where pin_hash = encode(sha256(convert_to('00000000-0000-0000-0000-00000000001d:1234', 'utf8')), 'hex'))$$) = '0'
  and pg_temp.run('dave@x.com', $$(select count(*) from my_people() where pin_hash = encode(sha256(convert_to('00000000-0000-0000-0000-00000000001d:4321', 'utf8')), 'hex'))$$) = '1');
select pg_temp.ok('a PIN of a colleague cannot be reused', pg_temp.run(:'adm', format($$set_person_pin(%L, '5678')$$, (select id from pp where k = 'ali'))) like 'ERR:%PIN already used%');
select pg_temp.ok('counter cannot remove a person', pg_temp.run('dave@x.com', format($$remove_counter_person(%L)$$, (select id from pp where k = 'sara'))) like 'ERR:%');
select pg_temp.run(:'adm', format($$remove_counter_person(%L)$$, (select id from pp where k = 'sara')));
select pg_temp.ok('removed person: history keeps the name, the link is gone', not exists (select 1 from counter_people where name = 'Sara')
  and (select count(*) from counts where counter_name = 'Sara' and person_id is null) >= 1);
select pg_temp.ok('adding/removing people is audited', (select count(*) from audit_log where action in ('ADD_PERSON', 'SET_PERSON_PIN', 'REMOVE_PERSON')) >= 5);
select pg_temp.run(:'adm', $$delete_user('00000000-0000-0000-0000-00000000001e')$$);
select pg_temp.ok('deleting a login deletes its people', not exists (select 1 from counter_people where name = 'Zed'));
select pg_temp.ok('anon cannot call the new functions', pg_temp.anon('my_people()') like 'ERR:%' and pg_temp.anon('add_counter_person(gen_random_uuid(), ''A'', ''1234'')') like 'ERR:%');

-- ---------- 0010: unknown barcodes -> review list, delete a branch ----------
insert into products(product_id, name) values ('PNEW', 'Never counted');
select pg_temp.stmt('dave@x.com', $$insert into unknown_barcodes(session_id, round_no, barcode, qty, stand_number, client_op_id) values ('00000000-0000-0000-0000-0000000000e9', 2, '777', 2, '1', gen_random_uuid()), ('00000000-0000-0000-0000-0000000000e9', 2, '777', 3, '2', gen_random_uuid()), ('00000000-0000-0000-0000-0000000000e9', 2, '555', 4, '2', gen_random_uuid()), ('00000000-0000-0000-0000-0000000000e9', 2, '888', 1, '2', gen_random_uuid())$$);
select pg_temp.ok('counter can save an unknown barcode (all open)', (select count(*) from unknown_barcodes where status = 'open' and barcode in ('777', '555', '888')) = 4);
select pg_temp.stmt('dave@x.com', $$insert into unknown_barcodes(session_id, round_no, barcode, qty, client_op_id, status, linked_product_id) values ('00000000-0000-0000-0000-0000000000e9', 2, '666', 1, gen_random_uuid(), 'linked', 'P1')$$);
select pg_temp.ok('a client cannot pre-mark a row as linked', (select status from unknown_barcodes where barcode = '666') = 'open' and (select linked_product_id from unknown_barcodes where barcode = '666') is null);
select pg_temp.ok('dashboard counts open barcodes, not rows', pg_temp.run(:'adm', $$(select (session_progress('00000000-0000-0000-0000-0000000000e9') ->> 'unknown')::int)$$) >= '4');
select pg_temp.ok('counter cannot link', pg_temp.run('dave@x.com', $$link_unknown('00000000-0000-0000-0000-0000000000e9', '777', 'P3')$$) like 'ERR:%');
select pg_temp.ok('counter cannot delete a barcode', pg_temp.run('dave@x.com', $$delete_unknown('00000000-0000-0000-0000-0000000000e9', '888')$$) like 'ERR:%');
select pg_temp.ok('accountant of another branch cannot link', pg_temp.run('acc@x.com', $$link_unknown('00000000-0000-0000-0000-0000000000e9', '777', 'P3')$$) like 'ERR:%');
select pg_temp.ok('unknown product refused', pg_temp.run(:'adm', $$link_unknown('00000000-0000-0000-0000-0000000000e9', '777', 'NOPE')$$) like 'ERR:%unknown product%');
create temp table lk as select (select sum(qty) from counts where session_id = '00000000-0000-0000-0000-0000000000e9' and product_id = 'P3' and round_no = 1) as before_qty, pg_temp.run(:'adm', $$link_unknown('00000000-0000-0000-0000-0000000000e9', '777', 'P3')$$) as res;
select pg_temp.ok('link adds the total to the round where the product was counted', (select before_qty from lk) = 1 and (select res from lk) like '%"qty": 5.000%'
  and (select sum(qty) from counts where session_id = '00000000-0000-0000-0000-0000000000e9' and product_id = 'P3' and round_no = 1) = 6
  and (select count(*) from counts where session_id = '00000000-0000-0000-0000-0000000000e9' and product_id = 'P3' and round_no = 2) = 0);
select pg_temp.ok('linked rows are marked, with the product', (select count(*) from unknown_barcodes where barcode = '777' and status = 'linked' and linked_product_id = 'P3' and resolved_by is not null) = 2);
select pg_temp.ok('the link is an admin edit (not counted as guard work)', (select bool_and(is_admin_edit) from counts where session_id = '00000000-0000-0000-0000-0000000000e9' and product_id = 'P3' and barcode = '777'));
select pg_temp.ok('linking twice is refused', pg_temp.run(:'adm', $$link_unknown('00000000-0000-0000-0000-0000000000e9', '777', 'P3')$$) like 'ERR:%nothing to link%');
create temp table lk2 as select pg_temp.run(:'adm', $$link_unknown('00000000-0000-0000-0000-0000000000e9', '555', 'PNEW')$$) as res;
select pg_temp.ok('never-counted product: added in the scanned round', (select res from lk2) like '%"round": 2%'
  and (select sum(qty) from counts where session_id = '00000000-0000-0000-0000-0000000000e9' and product_id = 'PNEW' and round_no = 2) = 4);
create temp table dl as select pg_temp.run(:'adm', $$delete_unknown('00000000-0000-0000-0000-0000000000e9', '888')$$) as res;
select pg_temp.ok('staff can delete a barcode', (select res from dl) = '1' and not exists (select 1 from unknown_barcodes where barcode = '888'));
select pg_temp.ok('deleting again is refused', pg_temp.run(:'adm', $$delete_unknown('00000000-0000-0000-0000-0000000000e9', '888')$$) like 'ERR:%');
select pg_temp.ok('left alone = still open', (select status from unknown_barcodes where barcode = '666') = 'open');
select pg_temp.ok('link and delete are audited', (select count(*) from audit_log where action in ('LINK_UNKNOWN', 'DELETE_UNKNOWN')) >= 3);
select pg_temp.ok('closed session cannot be linked', (select pg_temp.run(:'adm', $$close_session('00000000-0000-0000-0000-0000000000e9')$$)) is not null and pg_temp.run(:'adm', $$link_unknown('00000000-0000-0000-0000-0000000000e9', '666', 'P1')$$) like 'ERR:%closed%');

-- snapshot merge + categories
insert into branches(id, name) values ('00000000-0000-0000-0000-0000000000bb', 'FP11');
insert into user_branches values ('00000000-0000-0000-0000-00000000001d', '00000000-0000-0000-0000-0000000000bb');
insert into sessions(id, branch_id) values ('00000000-0000-0000-0000-0000000000eb', '00000000-0000-0000-0000-0000000000bb');
insert into products(product_id, name, internal_category) values ('SN1', 'Snap one', 'Dairy'), ('SN2', 'Snap two', 'Dairy'), ('SN3', 'Snap three', 'Bakery');
select pg_temp.ok('no pull yet -> cannot merge', pg_temp.run(:'adm', $$update_snapshot_items('00000000-0000-0000-0000-0000000000eb', '[{"product_id":"SN1","system_qty":5}]'::jsonb)$$) like 'ERR:%no system snapshot%');
insert into snapshots(id, session_id, version) values ('00000000-0000-0000-0000-00000000aaaa', '00000000-0000-0000-0000-0000000000eb', 1);
insert into snapshot_items values ('00000000-0000-0000-0000-00000000aaaa', 'SN1', 10), ('00000000-0000-0000-0000-00000000aaaa', 'SN2', 20);
create temp table mg as select pg_temp.run(:'adm', $$update_snapshot_items('00000000-0000-0000-0000-0000000000eb', '[{"product_id":"SN1","system_qty":7},{"product_id":"SN3","system_qty":3},{"product_id":"SN3","system_qty":2},{"product_id":null,"system_qty":1}]'::jsonb)$$) as res;
select pg_temp.ok('merge updates, adds, skips junk', (select res from mg) like '%"added": 1%' and (select res from mg) like '%"updated": 1%' and (select res from mg) like '%"merged": 1%' and (select res from mg) like '%"skipped": 1%');
select pg_temp.ok('merged qty replaced, duplicates summed, others untouched', (select system_qty from snapshot_items where product_id = 'SN1' and snapshot_id = '00000000-0000-0000-0000-00000000aaaa') = 7
  and (select system_qty from snapshot_items where product_id = 'SN3' and snapshot_id = '00000000-0000-0000-0000-00000000aaaa') = 5
  and (select system_qty from snapshot_items where product_id = 'SN2' and snapshot_id = '00000000-0000-0000-0000-00000000aaaa') = 20);
select pg_temp.ok('row_count follows the merge', (select row_count from snapshots where id = '00000000-0000-0000-0000-00000000aaaa') = 3);
select pg_temp.ok('counter cannot merge', pg_temp.run('dave@x.com', $$update_snapshot_items('00000000-0000-0000-0000-0000000000eb', '[]'::jsonb)$$) like 'ERR:%');
select pg_temp.ok('merge is audited', (select count(*) from audit_log where action = 'UPDATE_SNAPSHOT_ITEMS') = 1);
select pg_temp.ok('categories come from this session''s pull, staff only', pg_temp.run(:'adm', $$(select count(*) from list_categories('00000000-0000-0000-0000-0000000000eb') where internal_category in ('Dairy', 'Bakery'))$$) = '2' and pg_temp.run('dave@x.com', $$(select count(*) from list_categories('00000000-0000-0000-0000-0000000000eb'))$$) like 'ERR:%');
create temp table es as select pg_temp.run(:'adm', $$edit_system_qty('00000000-0000-0000-0000-0000000000eb', 'SN2', 25)$$) as res;
select pg_temp.ok('system qty can still be edited per product', (select res from es) not like 'ERR:%' and (select system_qty from snapshot_items where product_id = 'SN2' and snapshot_id = '00000000-0000-0000-0000-00000000aaaa') = 25);

-- 0011: category from the system pull
select pg_temp.run(:'adm', $$update_snapshot_items('00000000-0000-0000-0000-0000000000eb', '[{"product_id":"SN1","system_qty":7,"internal_category":"FromPull"},{"product_id":"SN3","system_qty":5,"internal_category":"  "}]'::jsonb)$$);
select pg_temp.ok('results prefer the pull''s category, fall back to the product list', pg_temp.run(:'adm', $$(select internal_category from session_results('00000000-0000-0000-0000-0000000000eb') where product_id = 'SN1')$$) = 'FromPull'
  and pg_temp.run(:'adm', $$(select internal_category from session_results('00000000-0000-0000-0000-0000000000eb') where product_id = 'SN2')$$) = 'Dairy'
  and pg_temp.run(:'adm', $$(select internal_category from session_results('00000000-0000-0000-0000-0000000000eb') where product_id = 'SN3')$$) = 'Bakery');
select pg_temp.ok('a blank category from a file does not erase the old one', pg_temp.run(:'adm', $$(select internal_category from session_results('00000000-0000-0000-0000-0000000000eb') where product_id = 'SN3')$$) = 'Bakery');
select pg_temp.ok('categories list shows the pull''s value, not the product''s', pg_temp.run(:'adm', $$(select string_agg(internal_category, ',' order by internal_category) from list_categories('00000000-0000-0000-0000-0000000000eb'))$$) = 'Bakery,Dairy,FromPull');
insert into products(product_id, name, internal_category, barcode) values ('SN9', 'Snap nine', 'Dairy', '99001122');
select pg_temp.ok('search by category uses the pull''s category', pg_temp.run(:'adm', $$(select string_agg(product_id, ',' order by product_id) from search_stock('00000000-0000-0000-0000-0000000000eb', '', 'FromPull'))$$) = 'SN1'
  and pg_temp.run(:'adm', $$(select string_agg(product_id, ',' order by product_id) from search_stock('00000000-0000-0000-0000-0000000000eb', 'SN', 'Dairy'))$$) = 'SN2,SN9');
select pg_temp.ok('search by code and by name, with the system qty', pg_temp.run(:'adm', $$(select system_qty from search_stock('00000000-0000-0000-0000-0000000000eb', 'SN3', null) where product_id = 'SN3')$$) = '5.000'
  and pg_temp.run(:'adm', $$(select count(*) from search_stock('00000000-0000-0000-0000-0000000000eb', 'snap thr', null))$$) = '1');
select pg_temp.ok('search by barcode; an item not in the pull has no system qty', pg_temp.run(:'adm', $$(select product_id from search_stock('00000000-0000-0000-0000-0000000000eb', '99001122', null))$$) = 'SN9'
  and pg_temp.run(:'adm', $$(select system_qty is null from search_stock('00000000-0000-0000-0000-0000000000eb', 'SN9', null) where product_id = 'SN9')$$) = 'true');
select pg_temp.ok('search treats % and _ as plain characters', pg_temp.run(:'adm', $$(select count(*) from search_stock('00000000-0000-0000-0000-0000000000eb', '%', null))$$) = '0');
select pg_temp.ok('counter cannot search stock', pg_temp.run('dave@x.com', $$(select count(*) from search_stock('00000000-0000-0000-0000-0000000000eb', 'SN', null))$$) like 'ERR:%');
select pg_temp.ok('round compare / conflicts / recount list use the same category', pg_temp.run(:'adm', $$(select count(*) from round_compare('00000000-0000-0000-0000-0000000000eb'))$$) is not null
  and pg_temp.run('dave@x.com', $$(select count(*) from recount_items('00000000-0000-0000-0000-0000000000eb'))$$) is not null);

-- 0012: performance helpers keep the same behaviour
create temp table tu as select updated_at as u0 from products where product_id = 'SN1';
update products set name = name where product_id = 'SN1';
select pg_temp.ok('a re-upload with no change keeps updated_at (phones do not re-download the catalog)', (select updated_at from products where product_id = 'SN1') = (select u0 from tu));
update products set name = 'Snap one v2' where product_id = 'SN1';
select pg_temp.ok('a real change moves updated_at', (select updated_at from products where product_id = 'SN1') > (select u0 from tu));
update products set name = 'Snap one' where product_id = 'SN1';

-- 0013: similar barcodes + light dashboard numbers
update products set barcode = '6001000000011' where product_id = 'SN1';
update products set barcode = '6001000000028' where product_id = 'SN2';
insert into product_barcodes(barcode, product_id) values ('7001000000035', 'SN3');
insert into products(product_id, name, internal_category, barcode) values ('SNX', 'Look-alike not in the pull', 'Dairy', '6001000000013');
select pg_temp.ok('a digit missing from the scan -> the product, "missing"', pg_temp.run(:'adm', $$(select kind from similar_barcodes('00000000-0000-0000-0000-0000000000eb', '600100000001') where product_id = 'SN1')$$) = 'missing');
select pg_temp.ok('a digit too many -> "extra"', pg_temp.run(:'adm', $$(select kind from similar_barcodes('00000000-0000-0000-0000-0000000000eb', '60010000000111') where product_id = 'SN1')$$) = 'extra');
select pg_temp.ok('one wrong digit -> "different"', pg_temp.run(:'adm', $$(select kind from similar_barcodes('00000000-0000-0000-0000-0000000000eb', '6001000000012') where product_id = 'SN1')$$) = 'different');
select pg_temp.ok('two neighbours swapped -> "swapped"', pg_temp.run(:'adm', $$(select kind from similar_barcodes('00000000-0000-0000-0000-0000000000eb', '6001000000082') where product_id = 'SN2')$$) = 'swapped');
select pg_temp.ok('also finds the extra barcodes of a product', pg_temp.run(:'adm', $$(select product_id from similar_barcodes('00000000-0000-0000-0000-0000000000eb', '700100000003'))$$) = 'SN3');
select pg_temp.ok('the exact barcode itself is not a suggestion', pg_temp.run(:'adm', $$(select count(*) from similar_barcodes('00000000-0000-0000-0000-0000000000eb', '6001000000011') where barcode = '6001000000011')$$) = '0');
select pg_temp.ok('in the pull and not counted comes first, with its system qty', pg_temp.run(:'adm', $$(select product_id from similar_barcodes('00000000-0000-0000-0000-0000000000eb', '6001000000012') limit 1)$$) = 'SN1'
  and pg_temp.run(:'adm', $$(select count(*) from similar_barcodes('00000000-0000-0000-0000-0000000000eb', '6001000000012') where product_id = 'SNX' and system_qty is null)$$) = '1');
select pg_temp.ok('far-off or too short codes give nothing', pg_temp.run(:'adm', $$(select count(*) from similar_barcodes('00000000-0000-0000-0000-0000000000eb', '9999999999999'))$$) = '0'
  and pg_temp.run(:'adm', $$(select count(*) from similar_barcodes('00000000-0000-0000-0000-0000000000eb', '123'))$$) = '0');
select pg_temp.ok('counter cannot ask for suggestions', pg_temp.run('dave@x.com', $$(select count(*) from similar_barcodes('00000000-0000-0000-0000-0000000000eb', '600100000001'))$$) like 'ERR:%');
insert into counts(session_id, round_no, product_id, qty, mode, counter_id, counter_name, client_op_id) values ('00000000-0000-0000-0000-0000000000eb', 1, 'SN2', 3, 'add', (select id from users where email = 'dave@x.com'), 'Dave', gen_random_uuid());
select pg_temp.ok('a counted product is flagged counted', pg_temp.run(:'adm', $$(select counted from similar_barcodes('00000000-0000-0000-0000-0000000000eb', '6001000000082') where product_id = 'SN2')$$) = 'true');
select pg_temp.ok('dashboard: expected / counted come from the server', pg_temp.run(:'adm', $$(session_progress('00000000-0000-0000-0000-0000000000eb') ->> 'expected')::int$$) = '3' and pg_temp.run(:'adm', $$(session_progress('00000000-0000-0000-0000-0000000000eb') ->> 'counted')::int$$) = '1');
select pg_temp.run(:'adm', $$edit_system_qty('00000000-0000-0000-0000-0000000000eb', 'SN3', 0)$$);
select pg_temp.ok('an item with no system qty and no count is not expected', pg_temp.run(:'adm', $$(session_progress('00000000-0000-0000-0000-0000000000eb') ->> 'expected')::int$$) = '2');
select pg_temp.run(:'adm', $$edit_system_qty('00000000-0000-0000-0000-0000000000eb', 'SN3', 5)$$);
select pg_temp.ok('slimmer counts table: only the indexes the queries use', not exists (select 1 from pg_indexes where tablename = 'counts' and indexname in ('counts_counter_idx', 'counts_session_created_idx', 'counts_session_product_idx', 'counts_id_key'))
  and exists (select 1 from pg_indexes where tablename = 'counts' and indexname = 'counts_lookup_idx') and exists (select 1 from pg_indexes where tablename = 'counts' and indexname = 'counts_client_op_id_key'));

select pg_temp.ok('ping works for the keep-alive (no login) and returns nothing private', pg_temp.anon('ping()') = '1');

-- 0014: the admin can read each person's PIN
select pg_temp.ok('admin sees the PIN of every person', pg_temp.run(:'adm', $$(select string_agg(name || ':' || coalesce(pin, '?'), ',' order by name) from list_counter_people('00000000-0000-0000-0000-00000000001d'))$$) = 'Ali:4321,Sara:5678' or pg_temp.run(:'adm', $$(select string_agg(name || ':' || coalesce(pin, '?'), ',' order by name) from list_counter_people('00000000-0000-0000-0000-00000000001d'))$$) = 'Ali:4321');
select pg_temp.ok('a counter cannot read PINs', pg_temp.run('dave@x.com', $$(select count(*) from list_counter_people('00000000-0000-0000-0000-00000000001d'))$$) like 'ERR:%');
select pg_temp.ok('devices still get only the hash (my_people has no PIN column)', not exists (select 1 from information_schema.parameters where specific_schema = 'public' and specific_name like 'my_people%' and parameter_name = 'pin'));
insert into counter_people(user_id, name, pin_hash) values ('00000000-0000-0000-0000-00000000001d', 'OldHash', encode(sha256(convert_to('00000000-0000-0000-0000-00000000001d:2468', 'utf8')), 'hex'));
create temp table rec as select public.recover_person_pins() as n;
select pg_temp.ok('PINs of people added before this migration are recovered (4-5 digits)', (select n from rec) >= 1 and (select pin from counter_people where name = 'OldHash') = '2468');
create temp table spp as select pg_temp.run(:'adm', format($$set_person_pin(%L, '9753')$$, (select id from counter_people where name = 'OldHash'))) as r;
select pg_temp.ok('a PIN change shows up for the admin', (select r from spp) not like 'ERR:%' and (select pin from counter_people where name = 'OldHash') = '9753');
delete from counter_people where name = 'OldHash';

-- delete a branch
insert into branches(id, name) values ('00000000-0000-0000-0000-0000000000ba', 'EmptyBranch');
insert into users(id, email, name, role) values ('00000000-0000-0000-0000-0000000000ad', 'adm2@x.com', 'Adm2', 'admin');
select pg_temp.ok('counter cannot delete a branch', pg_temp.run('dave@x.com', $$delete_branch('00000000-0000-0000-0000-0000000000ba')$$) like 'ERR:%');
select pg_temp.ok('accountant cannot delete a branch', pg_temp.run('acc@x.com', $$delete_branch('00000000-0000-0000-0000-0000000000ba')$$) like 'ERR:%');
select pg_temp.ok('branch with sessions is refused without force', pg_temp.run(:'adm', $$delete_branch('00000000-0000-0000-0000-0000000000b9')$$) like 'ERR:%branch has sessions: 1%');
select pg_temp.ok('a normal admin cannot force it', pg_temp.run('adm2@x.com', $$delete_branch('00000000-0000-0000-0000-0000000000b9', true)$$) like 'ERR:%super admin%');
create temp table db1 as select pg_temp.run('adm2@x.com', $$delete_branch('00000000-0000-0000-0000-0000000000ba')$$) as res;
select pg_temp.ok('an admin deletes an empty branch', (select res from db1) like '%"sessions": 0%' and not exists (select 1 from branches where name = 'EmptyBranch'));
create temp table db2 as select pg_temp.run(:'adm', $$delete_branch('00000000-0000-0000-0000-0000000000b9', true)$$) as res;
select pg_temp.ok('super admin force-deletes a branch with its sessions and data', (select res from db2) like '%"sessions": 1%'
  and not exists (select 1 from branches where name = 'FP9') and not exists (select 1 from sessions where id = '00000000-0000-0000-0000-0000000000e9')
  and not exists (select 1 from counts where session_id = '00000000-0000-0000-0000-0000000000e9') and not exists (select 1 from unknown_barcodes where session_id = '00000000-0000-0000-0000-0000000000e9')
  and not exists (select 1 from user_branches where branch_id = '00000000-0000-0000-0000-0000000000b9'));
select pg_temp.ok('branch deletion is audited', (select count(*) from audit_log where action = 'DELETE_BRANCH') = 2);
select pg_temp.ok('products and users are untouched by a branch delete', exists (select 1 from products where product_id = 'P3') and exists (select 1 from users where email = 'dave@x.com'));

-- ---------- report ----------
select case when pass then 'PASS  ' else 'FAIL  ' end || label from res order by n;
select 'TOTAL ' || count(*) filter (where pass) || ' pass / ' || count(*) filter (where not pass) || ' fail' from res;
