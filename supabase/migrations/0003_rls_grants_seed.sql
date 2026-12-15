revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

alter table public.branches enable row level security;
alter table public.users enable row level security;
alter table public.user_branches enable row level security;
alter table public.products enable row level security;
alter table public.product_costs enable row level security;
alter table public.product_barcodes enable row level security;
alter table public.sessions enable row level security;
alter table public.snapshots enable row level security;
alter table public.snapshot_items enable row level security;
alter table public.counts enable row level security;
alter table public.round_items enable row level security;
alter table public.unknown_barcodes enable row level security;
alter table public.audit_log enable row level security;

create policy branches_select on public.branches for select to authenticated using (public.has_branch(id));
create policy branches_admin_write on public.branches for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy users_select on public.users for select to authenticated using (public.is_staff() or id = public.app_user_id());
create policy users_admin_insert on public.users for insert to authenticated with check (public.is_admin());
create policy users_admin_update on public.users for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy users_admin_delete on public.users for delete to authenticated using (public.is_admin());

create policy ub_select on public.user_branches for select to authenticated using (public.is_staff() or user_id = public.app_user_id());
create policy ub_admin_write on public.user_branches for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy products_select on public.products for select to authenticated using (public.app_user_id() is not null);
create policy products_staff_insert on public.products for insert to authenticated with check (public.is_staff());
create policy products_staff_update on public.products for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy products_admin_delete on public.products for delete to authenticated using (public.is_admin());

create policy barcodes_select on public.product_barcodes for select to authenticated using (public.app_user_id() is not null);
create policy barcodes_staff_write on public.product_barcodes for all to authenticated using (public.is_staff()) with check (public.is_staff());

create policy costs_staff_select on public.product_costs for select to authenticated using (public.is_staff());
create policy costs_staff_insert on public.product_costs for insert to authenticated with check (public.is_staff());
create policy costs_staff_update on public.product_costs for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy costs_admin_delete on public.product_costs for delete to authenticated using (public.is_admin());

create policy sessions_select on public.sessions for select to authenticated using (public.has_branch(branch_id));
create policy sessions_staff_insert on public.sessions for insert to authenticated with check (public.is_staff() and public.has_branch(branch_id));
create policy sessions_staff_update on public.sessions for update to authenticated
  using (public.is_staff() and public.has_branch(branch_id)) with check (public.is_staff() and public.has_branch(branch_id));
create policy sessions_admin_delete on public.sessions for delete to authenticated using (public.is_admin());

create policy snapshots_staff_select on public.snapshots for select to authenticated using (public.is_staff() and public.can_access_session(session_id));
create policy snapshots_staff_insert on public.snapshots for insert to authenticated with check (public.is_staff() and public.can_access_session(session_id));
create policy snapshots_staff_update on public.snapshots for update to authenticated
  using (public.is_staff() and public.can_access_session(session_id)) with check (public.is_staff() and public.can_access_session(session_id));
create policy snapshots_admin_delete on public.snapshots for delete to authenticated using (public.is_admin());

create policy snapitems_staff_select on public.snapshot_items for select to authenticated using (public.is_staff() and public.can_access_snapshot(snapshot_id));
create policy snapitems_staff_insert on public.snapshot_items for insert to authenticated with check (public.is_staff() and public.can_access_snapshot(snapshot_id));
create policy snapitems_staff_update on public.snapshot_items for update to authenticated
  using (public.is_staff() and public.can_access_snapshot(snapshot_id)) with check (public.is_staff() and public.can_access_snapshot(snapshot_id));
create policy snapitems_staff_delete on public.snapshot_items for delete to authenticated using (public.is_staff() and public.can_access_snapshot(snapshot_id));

create policy counts_insert on public.counts for insert to authenticated
  with check (counter_id = public.app_user_id() and public.can_count(session_id, round_no));
create policy counts_select on public.counts for select to authenticated
  using (counter_id = public.app_user_id() or (public.is_staff() and public.can_access_session(session_id)));
create policy unknown_insert on public.unknown_barcodes for insert to authenticated
  with check (counter_id = public.app_user_id() and public.can_count(session_id, round_no));
create policy unknown_select on public.unknown_barcodes for select to authenticated
  using (counter_id = public.app_user_id() or (public.is_staff() and public.can_access_session(session_id)));

create policy round_items_select on public.round_items for select to authenticated
  using (public.can_access_session(session_id) and (public.is_staff() or assigned_to is null or assigned_to = public.app_user_id()));
create policy round_items_staff_write on public.round_items for all to authenticated
  using (public.is_staff() and public.can_access_session(session_id)) with check (public.is_staff() and public.can_access_session(session_id));

create policy audit_admin_select on public.audit_log for select to authenticated using (public.is_admin());

grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.branches, public.users, public.user_branches, public.products, public.product_costs,
  public.product_barcodes, public.sessions, public.snapshots, public.snapshot_items, public.round_items
to authenticated;
grant select, insert on public.counts, public.unknown_barcodes to authenticated;
grant select on public.audit_log to authenticated;
grant select on public.counts_effective to authenticated;

insert into public.users (email, name, role, active, is_super)
values ('mohamed.mahmoudsalah@breadfast.com', 'Mohamed Mahmoud Salah', 'admin', true, true);
