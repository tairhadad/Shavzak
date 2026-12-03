/**
 * The sync loop, independent of Supabase so it can be tested with an in-memory server.
 *
 *  - Local edits go to an outbox (persisted), and are pushed in batches.
 *  - Pull asks for every document with seq > lastSeq. A document with a local edit still waiting in
 *    the outbox is not overwritten: the local edit is newer and will be pushed.
 *  - Ordinary records: last write wins. Schedules carry the rev this device last saw; if someone
 *    else saved the same schedule meanwhile, the server refuses, the server copy is loaded here and
 *    the user is told (never a silent overwrite of a hand-edited schedule).
 */
import type { AppData } from '@/data/model';
import { applyDocs, changedDocs, docKey, type Doc } from './docs';

export interface RemoteDoc extends Doc {
  rev: number;
  seq: number;
}

export interface PushItem extends Doc {
  base_rev: number | null;
}

export interface PushResult {
  applied: Array<{ kind: string; id: string; rev: number; seq: number }>;
  conflicts: RemoteDoc[];
}

export interface Transport {
  push(unitId: string, docs: PushItem[]): Promise<PushResult>;
  /** documents with seq > afterSeq, ascending, at most `limit` */
  pull(unitId: string, afterSeq: number, limit: number): Promise<RemoteDoc[]>;
}

export interface SyncState {
  lastSeq: number;
  /** last server rev seen per document key */
  revs: Record<string, number>;
  /** local changes not yet accepted by the server, by key */
  outbox: Record<string, Doc>;
}

export const EMPTY_SYNC: SyncState = { lastSeq: 0, revs: {}, outbox: {} };

export interface SyncIO {
  getData(): AppData;
  /** apply server changes to the app without them coming back as local edits */
  applyRemote(fn: (d: AppData) => AppData): void;
  saveState(state: SyncState): void;
  /** schedules that were edited on another device and replaced here */
  onConflict?(docs: RemoteDoc[]): void;
}

const PUSH_BATCH = 200;
const PULL_PAGE = 500;

/** Record local edits in the outbox. */
export function recordLocal(state: SyncState, prev: AppData, next: AppData): SyncState {
  const changes = changedDocs(prev, next);
  if (!changes.length) return state;
  const outbox = { ...state.outbox };
  for (const d of changes) outbox[docKey(d)] = d;
  return { ...state, outbox };
}

/** Queue everything (a new unit uploads the device's data). */
export function queueAll(state: SyncState, data: AppData): SyncState {
  return recordLocal(state, { ...data, platoons: [], soldiers: [], tasks: [], availability: [], constraints: [], schedules: {}, settings: {} as AppData['settings'] }, data);
}

export class SyncCore {
  private running: Promise<void> | null = null;
  private again = false;

  constructor(
    private readonly transport: Transport,
    private readonly unitId: string,
    public state: SyncState,
    private readonly io: SyncIO,
  ) {}

  /** Call with the data before and after every local edit. */
  noteLocal(prev: AppData, next: AppData): void {
    const s = recordLocal(this.state, prev, next);
    if (s !== this.state) this.set(s);
  }

  get pending(): number {
    return Object.keys(this.state.outbox).length;
  }

  /** Push, then pull. Calls while a sync is running are folded into one more round. */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.push();
          await this.pull();
        } while (this.again);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private set(state: SyncState) {
    this.state = state;
    this.io.saveState(state);
  }

  private async push(): Promise<void> {
    const entries = Object.entries(this.state.outbox);
    for (let i = 0; i < entries.length; i += PUSH_BATCH) {
      const batch = entries.slice(i, i + PUSH_BATCH);
      const res = await this.transport.push(
        this.unitId,
        batch.map(([key, d]) => ({ ...d, base_rev: this.state.revs[key] ?? null })),
      );
      const sent = new Map(batch);
      const outbox = { ...this.state.outbox };
      const revs = { ...this.state.revs };
      for (const a of res.applied) {
        const key = docKey(a);
        revs[key] = a.rev;
        // only clear it if it wasn't edited again while the request was in flight
        if (outbox[key] === sent.get(key)) delete outbox[key];
      }
      for (const c of res.conflicts) {
        const key = docKey(c);
        revs[key] = c.rev;
        delete outbox[key];
      }
      this.set({ ...this.state, outbox, revs });
      if (res.conflicts.length) {
        this.io.applyRemote((d) => applyDocs(d, res.conflicts));
        this.io.onConflict?.(res.conflicts);
      }
    }
  }

  private async pull(): Promise<void> {
    for (;;) {
      const page = await this.transport.pull(this.unitId, this.state.lastSeq, PULL_PAGE);
      if (!page.length) return;
      const revs = { ...this.state.revs };
      const apply: Doc[] = [];
      let lastSeq = this.state.lastSeq;
      for (const d of page) {
        lastSeq = Math.max(lastSeq, d.seq);
        const key = docKey(d);
        if (key in this.state.outbox) continue; // local edit pending: keep it (and keep the old rev for schedules)
        revs[key] = d.rev;
        apply.push(d);
      }
      this.set({ ...this.state, revs, lastSeq });
      if (apply.length) this.io.applyRemote((data) => applyDocs(data, apply));
      if (page.length < PULL_PAGE) return;
    }
  }
}
