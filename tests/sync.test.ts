import { beforeEach, describe, expect, it } from 'vitest';
import { openStockDb, type StockDb } from '@/lib/db';
import { BATCH_SIZE, SyncEngine, TransportError, backoffMs, type Transport } from '@/lib/sync';

let n = 0;
const fresh = () => openStockDb(`t-${++n}-${Math.random()}`);

class FakeServer implements Transport {
  rows = new Map<string, Record<string, unknown>>(); // keyed by client_op_id = idempotency
  calls = 0;
  failWith: TransportError | null = null;
  poison = new Set<string>();
  async insertBatch(_k: string, rows: Record<string, unknown>[]) {
    this.calls++;
    if (this.failWith) throw this.failWith;
    if (rows.some((r) => this.poison.has(r.client_op_id as string))) throw new TransportError('rls violation', false);
    for (const r of rows) if (!this.rows.has(r.client_op_id as string)) this.rows.set(r.client_op_id as string, r);
  }
}

const op = (id: string) => ({ op_id: id, kind: 'count' as const, payload: { client_op_id: id, qty: 1 } });
const mine = (id: string, session = 's1', at = Date.now()) => ({ op_id: id, session_id: session, round_no: 1, product_id: 'P', name: 'N', qty: 1, mode: 'add' as const, at });

let db: StockDb;
let server: FakeServer;
let clock: number;
let engine: SyncEngine;
beforeEach(async () => {
  db = await fresh();
  server = new FakeServer();
  clock = 1_000_000;
  engine = new SyncEngine(db, server, () => clock);
});

describe('sync queue', () => {
  it('queues offline, nothing reaches the server until flushed', async () => {
    await engine.enqueue(op('a'), mine('a'));
    await engine.enqueue(op('b'), mine('b'));
    expect((await engine.state()).pending).toBe(2);
    expect(server.rows.size).toBe(0);
  });

  it('flush sends everything and empties the queue', async () => {
    for (const id of ['a', 'b', 'c']) await engine.enqueue(op(id));
    await engine.flush();
    expect(server.rows.size).toBe(3);
    expect((await engine.state()).pending).toBe(0);
    expect((await engine.state()).lastSyncedAt).toBe(clock);
  });

  it('batches in chunks of BATCH_SIZE', async () => {
    for (let i = 0; i < BATCH_SIZE * 2 + 1; i++) await engine.enqueue(op(`o${i}`));
    await engine.flush();
    expect(server.calls).toBe(3);
    expect(server.rows.size).toBe(BATCH_SIZE * 2 + 1);
  });

  it('is idempotent: a re-sent op never duplicates', async () => {
    await engine.enqueue(op('a'));
    await engine.flush();
    await engine.enqueue(op('a')); // same client_op_id again (e.g. response lost)
    await engine.flush();
    expect(server.rows.size).toBe(1);
  });

  it('survives an app restart (queue is persisted in IndexedDB)', async () => {
    await engine.enqueue(op('a'), mine('a'));
    const again = new SyncEngine(db, server, () => clock);
    expect((await again.state()).pending).toBe(1);
    await again.flush();
    expect(server.rows.has('a')).toBe(true);
  });

  it('network failure keeps data, backs off exponentially, then recovers', async () => {
    await engine.enqueue(op('a'));
    server.failWith = new TransportError('Failed to fetch', true);
    await engine.flush();
    expect((await engine.state()).pending).toBe(1);
    const first = (await db.get('queue', 'a'))!;
    expect(first.attempts).toBe(1);
    expect(first.next_at).toBe(clock + backoffMs(1));

    const callsBefore = server.calls;
    await engine.flush(); // too early -> skipped
    expect(server.calls).toBe(callsBefore);

    clock += backoffMs(1) + 1;
    await engine.flush(); // fails again -> longer wait
    expect((await db.get('queue', 'a'))!.attempts).toBe(2);
    expect(backoffMs(2)).toBeGreaterThan(backoffMs(1));

    server.failWith = null;
    await engine.flush({ force: true }); // manual "sync now" ignores backoff
    expect(server.rows.has('a')).toBe(true);
    expect((await engine.state()).pending).toBe(0);
  });

  it('backoff is capped at 60s', () => expect(backoffMs(30)).toBe(60_000));

  it('a poison row is isolated; the good rows in the same batch still sync', async () => {
    for (const id of ['a', 'bad', 'c']) await engine.enqueue(op(id));
    server.poison.add('bad');
    await engine.flush();
    expect([...server.rows.keys()].sort()).toEqual(['a', 'c']);
    const s = await engine.state();
    expect(s.pending).toBe(0);
    expect(s.failed).toBe(1);
    expect((await engine.failedOps())[0].error).toContain('rls');
  });

  it('failed ops can be retried after the cause is fixed', async () => {
    await engine.enqueue(op('bad'));
    server.poison.add('bad');
    await engine.flush();
    expect((await engine.state()).failed).toBe(1);
    server.poison.clear();
    await engine.retryFailed();
    await engine.flush();
    expect(server.rows.has('bad')).toBe(true);
    expect((await engine.state()).failed).toBe(0);
  });

  it('concurrent flushes share one run', async () => {
    await engine.enqueue(op('a'));
    await Promise.all([engine.flush(), engine.flush(), engine.flush()]);
    expect(server.calls).toBe(1);
  });

  it('preserves scan order (matters for add/set corrections)', async () => {
    const seen: string[] = [];
    const t: Transport = { insertBatch: async (_k, rows) => void rows.forEach((r) => seen.push(r.client_op_id as string)) };
    const e = new SyncEngine(db, t, () => clock);
    for (const id of ['1', '2', '3', '4']) {
      await e.enqueue(op(id));
      clock += 1;
    }
    await e.flush();
    expect(seen).toEqual(['1', '2', '3', '4']);
  });
});

describe('undo', () => {
  it('removes the newest op while it is still unsynced', async () => {
    await engine.enqueue(op('a'), mine('a', 's1', 1));
    await engine.enqueue(op('b'), mine('b', 's1', 2));
    const undone = await engine.undoLast('s1');
    expect(undone?.op_id).toBe('b');
    expect((await engine.state()).pending).toBe(1);
    expect(await db.get('mycounts', 'b')).toBeUndefined();
  });
  it('refuses once the newest op was already synced', async () => {
    await engine.enqueue(op('a'), mine('a', 's1', 1));
    await engine.flush();
    expect(await engine.undoLast('s1')).toBeNull();
    expect(server.rows.has('a')).toBe(true);
  });
  it('only touches the given session', async () => {
    await engine.enqueue(op('a'), mine('a', 's1', 1));
    expect(await engine.undoLast('other')).toBeNull();
    expect((await engine.state()).pending).toBe(1);
  });
});
