#!/usr/bin/env bash
# Scratch-Postgres test run: builds a throwaway DB with a Supabase auth stub, applies every migration in order, runs full.sql.
# Usage (as a user who can create databases, e.g. `su postgres -c`):  bash supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
DB=${DB:-st_test}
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
for f in supabase/migrations/*.sql; do
  echo "-- applying $f" >&2
  psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$f"
done
psql -d "$DB" -f supabase/tests/full.sql
