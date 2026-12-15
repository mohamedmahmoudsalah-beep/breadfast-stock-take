create table public.branches (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text not null,
  role text not null check (role in ('admin','accountant','counter')),
  active boolean not null default true,
  is_super boolean not null default false,
  auth_id uuid unique,
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index users_email_lower_uq on public.users (lower(email));

create table public.user_branches (
  user_id uuid not null references public.users(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  primary key (user_id, branch_id)
);
create index user_branches_branch_idx on public.user_branches(branch_id);

create table public.products (
  product_id text primary key,
  barcode text,
  name text not null,
  internal_category text,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);
create index products_updated_at_idx on public.products(updated_at);
create index products_barcode_idx on public.products(barcode);

create table public.product_costs (
  product_id text primary key references public.products(product_id) on delete cascade,
  cost numeric(14,4) not null default 0,
  price numeric(14,4),
  updated_at timestamptz not null default now()
);

create table public.product_barcodes (
  barcode text primary key,
  product_id text not null references public.products(product_id) on delete cascade
);
create index product_barcodes_product_idx on public.product_barcodes(product_id);

create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  session_date date not null default ((now() at time zone 'Africa/Cairo')::date),
  status text not null default 'open' check (status in ('open','closed')),
  current_round int not null default 1,
  created_by uuid references public.users(id),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create index sessions_branch_idx on public.sessions(branch_id, session_date desc);

create table public.snapshots (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  version int not null,
  source_filename text,
  row_count int,
  uploaded_at timestamptz not null default now(),
  uploaded_by uuid references public.users(id),
  unique (session_id, version)
);

create table public.snapshot_items (
  snapshot_id uuid not null references public.snapshots(id) on delete cascade,
  product_id text not null,
  system_qty numeric(14,3) not null,
  primary key (snapshot_id, product_id)
);

create table public.counts (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  session_id uuid not null references public.sessions(id),
  round_no int not null default 1,
  product_id text not null,
  barcode text,
  qty numeric(12,3) not null check (qty >= 0),
  mode text not null default 'add' check (mode in ('add','set')),
  counter_id uuid not null references public.users(id),
  counter_name text not null,
  stand_number text,
  client_op_id uuid not null unique,
  client_ts timestamptz,
  created_at timestamptz not null default now()
);
create index counts_lookup_idx on public.counts(session_id, round_no, product_id);
create index counts_counter_idx on public.counts(counter_id, created_at desc);

create table public.round_items (
  session_id uuid not null references public.sessions(id) on delete cascade,
  round_no int not null,
  product_id text not null,
  assigned_to uuid references public.users(id),
  primary key (session_id, round_no, product_id)
);

create table public.unknown_barcodes (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id),
  round_no int not null default 1,
  barcode text not null,
  qty numeric(12,3) not null check (qty >= 0),
  counter_id uuid not null references public.users(id),
  counter_name text not null,
  stand_number text,
  client_op_id uuid not null unique,
  created_at timestamptz not null default now()
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  actor_email text,
  action text not null,
  table_name text not null,
  row_id text,
  detail jsonb
);
create index audit_log_at_idx on public.audit_log(at desc);
