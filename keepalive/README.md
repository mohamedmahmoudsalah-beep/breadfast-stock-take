# Keep the free Supabase project awake

A free Supabase project is paused after a quiet week (resume it from the dashboard; it keeps its data).
This Worker pings the database twice a week (Mon and Thu 06:00 UTC) so it never pauses between count periods.

1. Run migration `0013` (it creates `public.ping()`).
2. Put your publishable key in `wrangler.jsonc` (`SUPABASE_PUBLISHABLE_KEY`).
3. `cd keepalive && npx wrangler deploy`
4. Open the Worker's URL once: it should answer `Supabase answered 200: 1`.
