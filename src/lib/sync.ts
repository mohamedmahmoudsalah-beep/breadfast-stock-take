import type { MyCount, QueueOp, StockDb } from './db';

export class TransportError extends Error {
  constructor(message: string, public retryable: boolean) {
    super(message);
  }
}

export interface Transport {
  /** Must be idempotent on client_op_id; throw TransportError on failure. */
  insertBatch(kind: QueueOp['kind'], rows: Record<string, unknown>[]): Promise<void>;
}

export const BATCH_SIZE = 50;
export const backoffMs = (attempts: number) => Math.min(60_000, 1000 * 2 ** Math.max(0, attempts));

export interface SyncState {
  pending: number;
  failed: number;
  syncing: boolean;
  lastSyncedAt: number | null;
}

export class SyncEngine {
  private flushing: Promise<void> | null = null;
  private listeners = new Set<(s: SyncState) => void>();
  private lastSyncedAt: number | null = null;

  constructor(private db: StockDb, private transport: Transport, private now: () => number = Date.now) {}

  subscribe(fn: (s: SyncState) => void) {
    this.listeners.add(fn);
    void this.state().then(fn);
    return () => this.listeners.delete(fn);
  }

  async state(): Promise<SyncState> {
    const all = await this.db.getAll('queue');
    return {
      pending: all.filter((o) => o.status === 'pending').length,
      failed: all.filter((o) => o.status === 'failed').length,
      syncing: this.flushing !== null,
      lastSyncedAt: this.lastSyncedAt,
    };
  }

  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  /** Listeners only draw badges, so bursts of changes are folded into one update (each one reads the whole queue). */
  private emit(): Promise<void> {
    if (this.listeners.size === 0 || this.emitTimer) return Promise.resolve();
    return new Promise((resolve) => {
      this.emitTimer = setTimeout(async () => {
        this.emitTimer = null;
        const s = await this.state();
        this.listeners.forEach((l) => l(s));
        resolve();
      }, 120);
    });
  }

  async enqueue(op: Omit<QueueOp, 'created' | 'status' | 'attempts' | 'next_at'>, mine?: MyCount) {
    const tx = this.db.transaction(['queue', 'mycounts'], 'readwrite');
    await tx.objectStore('queue').put({ ...op, created: this.now(), status: 'pending', attempts: 0, next_at: 0 });
    if (mine) await tx.objectStore('mycounts').put(mine);
    await tx.done;
    void this.emit();
  }

  /** Undo the newest operation of this session that has not left the device yet. */
  async undoLast(sessionId: string): Promise<MyCount | null> {
    const mine = (await this.db.getAllFromIndex('mycounts', 'by-session', sessionId)).sort((a, b) => b.at - a.at);
    for (const m of mine) {
      const op = await this.db.get('queue', m.op_id);
      if (op && op.status === 'pending') {
        const tx = this.db.transaction(['queue', 'mycounts'], 'readwrite');
        await tx.objectStore('queue').delete(m.op_id);
        await tx.objectStore('mycounts').delete(m.op_id);
        await tx.done;
        void this.emit();
        return m;
      }
      return null; // newest op already synced -> undo not allowed
    }
    return null;
  }

  flush(opts: { force?: boolean } = {}): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = this.doFlush(!!opts.force).finally(() => {
      this.flushing = null;
      void this.emit();
    });
    void this.emit();
    return this.flushing;
  }

  private async doFlush(force: boolean) {
    const t = this.now();
    const ops = (await this.db.getAllFromIndex('queue', 'by-created')).filter(
      (o) => o.status === 'pending' && (force || o.next_at <= t),
    );
    for (const kind of ['count', 'unknown'] as const) {
      const list = ops.filter((o) => o.kind === kind);
      for (let i = 0; i < list.length; i += BATCH_SIZE) {
        const batch = list.slice(i, i + BATCH_SIZE);
        const ok = await this.sendBatch(kind, batch);
        if (!ok) return; // network trouble: stop, retry later with backoff
      }
    }
  }

  /** returns false when we should stop flushing (retryable failure) */
  private async sendBatch(kind: QueueOp['kind'], batch: QueueOp[]): Promise<boolean> {
    try {
      await this.transport.insertBatch(kind, batch.map((o) => o.payload));
      await this.drop(batch);
      this.lastSyncedAt = this.now();
      return true;
    } catch (e) {
      const err = e as TransportError;
      if (err.retryable !== false) {
        await this.bump(batch, err.message);
        return false;
      }
      if (batch.length === 1) {
        await this.markFailed(batch[0], err.message);
        return true;
      }
      // a poison row hides inside the batch: isolate it by sending one by one
      for (const op of batch) {
        const ok = await this.sendBatch(kind, [op]);
        if (!ok) return false;
      }
      return true;
    }
  }

  private async drop(batch: QueueOp[]) {
    const tx = this.db.transaction('queue', 'readwrite');
    for (const o of batch) await tx.store.delete(o.op_id);
    await tx.done;
  }

  private async bump(batch: QueueOp[], error: string) {
    const tx = this.db.transaction('queue', 'readwrite');
    for (const o of batch) {
      const attempts = o.attempts + 1;
      await tx.store.put({ ...o, attempts, next_at: this.now() + backoffMs(attempts), error });
    }
    await tx.done;
  }

  private async markFailed(op: QueueOp, error: string) {
    await this.db.put('queue', { ...op, status: 'failed', error });
  }

  async failedOps(): Promise<QueueOp[]> {
    return (await this.db.getAll('queue')).filter((o) => o.status === 'failed');
  }

  async retryFailed() {
    const tx = this.db.transaction('queue', 'readwrite');
    for (const o of await tx.store.getAll()) {
      if (o.status === 'failed') await tx.store.put({ ...o, status: 'pending', attempts: 0, next_at: 0 });
    }
    await tx.done;
    void this.emit();
  }
}
