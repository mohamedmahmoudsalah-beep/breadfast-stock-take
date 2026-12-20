# Load test (count day)

Measures the hot paths on a count-day sized database (47k products, 150k counts, 10 open sessions, 100+ counters).

```bash
su postgres -c "bash supabase/bench/setup.sh"                        # ~3 min: builds DB st_bench
su postgres -c "psql -q -d st_bench -f supabase/bench/prepare.sql"   # starts round 2 + helper tables
su postgres -c "pgbench -n -r -c 100 -j 1 -T 20 -f supabase/bench/scan.pgb st_bench"      # 100 counters scanning
su postgres -c "pgbench -n -r -c 100 -j 1 -T 20 -f supabase/bench/recount.pgb st_bench"   # 100 counters in a Check
```

Results on one shared CPU core (before -> after migration 0012), 100 clients going flat out:

| what | before | after |
| --- | --- | --- |
| catalog page (1000 products) | ~250 ms | ~1 ms (cursor) / ~29 ms (with barcodes) |
| recount_state (every counter polls it) | 313 ms | 39 ms |
| Check workload (state + lock + save) | 144 tx/s | 298 tx/s |
| scan workload (info + save) | 599 tx/s | 685 tx/s |

A real count day is far below this: 100 people scanning once every 3 s is about 33 saves per second.
