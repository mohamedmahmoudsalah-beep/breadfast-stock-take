// Calls public.ping() (migration 0013) so Supabase sees database activity.
async function ping(env) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/ping`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${env.SUPABASE_PUBLISHABLE_KEY}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  return { status: res.status, body: await res.text() };
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(ping(env).then((r) => console.log('supabase ping', r.status, r.body)));
  },
  // open the Worker's URL to test it by hand
  async fetch(_request, env) {
    const r = await ping(env);
    return new Response(`Supabase answered ${r.status}: ${r.body}\n`, { status: r.status === 200 ? 200 : 502 });
  },
};
