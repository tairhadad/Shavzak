import { publicationPeriod, withDefaults, type Soldier } from '@shavzak/scheduler';
import { describe, expect, it } from 'vitest';
import type { AppData } from '@/data/model';
import { removeSoldier, runSolve, swap, upsertSoldier } from '@/data/ops';
import { EMPTY_SYNC, SyncCore, queueAll, type PushItem, type RemoteDoc, type Transport } from './core';
import { applyDocs, changedDocs, toDocs } from './docs';

/** Same rules as push_docs in the SQL migration. */
class FakeServer implements Transport {
  rows = new Map<string, RemoteDoc>();
  seq = 0;
  offline = false;

  async push(_unit: string, docs: PushItem[]) {
    if (this.offline) throw new Error('offline');
    const applied: Array<{ kind: string; id: string; rev: number; seq: number }> = [];
    const conflicts: RemoteDoc[] = [];
    for (const d of docs) {
      const key = `${d.kind}:${d.id}`;
      const cur = this.rows.get(key);
      if (cur && d.kind === 'schedule' && d.base_rev !== cur.rev) {
        conflicts.push(structuredClone(cur));
        continue;
      }
      const row: RemoteDoc = { kind: d.kind, id: d.id, data: d.deleted ? null : structuredClone(d.data), deleted: d.deleted, rev: (cur?.rev ?? 0) + 1, seq: ++this.seq };
      this.rows.set(key, row);
      applied.push({ kind: d.kind, id: d.id, rev: row.rev, seq: row.seq });
    }
    return { applied, conflicts };
  }

  async pull(_unit: string, after: number, limit: number) {
    if (this.offline) throw new Error('offline');
    return [...this.rows.values()].filter((r) => r.seq > after).sort((a, b) => a.seq - b.seq).slice(0, limit).map((r) => structuredClone(r));
  }
}

/** A phone: its data, plus the sync core wired the way src/sync/index.ts wires it. */
class Device {
  data: AppData;
  core: SyncCore;
  conflicts: string[] = [];
  constructor(server: Transport, data: AppData = empty()) {
    this.data = data;
    this.core = new SyncCore(server, 'unit', EMPTY_SYNC, {
      getData: () => this.data,
      applyRemote: (fn) => {
        this.data = fn(this.data);
      },
      saveState: () => {},
      onConflict: (docs) => this.conflicts.push(...docs.map((d) => d.id)),
    });
  }
  edit(fn: (d: AppData) => AppData) {
    const prev = this.data;
    this.data = fn(prev);
    this.core.noteLocal(prev, this.data);
  }
}

const soldier = (id: string, partial: Partial<Soldier> = {}): Soldier => ({
  id,
  firstName: id,
  lastName: 'בדיקה',
  platoonId: 'p1',
  commanderLevel: 0,
  isDriver: false,
  qualifications: [],
  active: true,
  ...partial,
});

function empty(): AppData {
  return { platoons: [], soldiers: [], tasks: [], availability: [], constraints: [], settings: withDefaults(), schedules: {} };
}

function seeded(): AppData {
  return {
    ...empty(),
    platoons: [{ id: 'p1', name: 'מ-1', countInAvailability: true }],
    soldiers: ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => soldier(id)),
    tasks: [{ id: 't1', name: 'ש.ג.', shiftDurationMin: 240, firstShiftStart: '06:00', requiredSoldiers: 1, requiredCommanders: 0, requiredDrivers: 0, showInPrint: true, difficultyWeight: 1, order: 0 }],
  };
}

const period = (d: AppData) => publicationPeriod('2026-12-07', d.settings);
const strip = (d: unknown) => JSON.parse(JSON.stringify(d));

describe('docs mapping', () => {
  it('round-trips the whole app through documents', () => {
    const d = runSolve(seeded(), period(seeded())).data;
    const rebuilt = applyDocs(empty(), [...toDocs(d).values()]);
    expect(strip(rebuilt)).toEqual(strip(d));
  });

  it('finds only the records that changed, including deletions', () => {
    const a = seeded();
    const b = removeSoldier(upsertSoldier(a, { ...a.soldiers[0], firstName: 'אבי' }), 'f');
    expect(changedDocs(a, b).map((d) => [d.kind, d.id, d.deleted])).toEqual([
      ['soldier', 'a', false],
      ['soldier', 'f', true],
    ]);
    expect(changedDocs(a, a)).toEqual([]);
  });
});

describe('two editors syncing', () => {
  it('uploads a new unit and brings a second device up to date', async () => {
    const server = new FakeServer();
    const a = new Device(server, runSolve(seeded(), period(seeded())).data);
    a.core.state = queueAll(a.core.state, a.data);
    await a.core.sync();
    expect(a.core.pending).toBe(0);

    const b = new Device(server);
    await b.core.sync();
    expect(strip(b.data)).toEqual(strip(a.data));
  });

  it('passes edits both ways and keeps a pending local edit over an older server copy', async () => {
    const server = new FakeServer();
    const a = new Device(server, seeded());
    a.core.state = queueAll(a.core.state, a.data);
    await a.core.sync();
    const b = new Device(server);
    await b.core.sync();

    a.edit((d) => upsertSoldier(d, soldier('g')));
    b.edit((d) => upsertSoldier(d, { ...d.soldiers[0], firstName: 'אברהם' }));
    await a.core.sync();
    await b.core.sync();
    await a.core.sync();
    expect(a.data.soldiers.map((s) => s.firstName)).toEqual(['אברהם', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(strip(b.data)).toEqual(strip(a.data));

    // b edits while offline; a's older change to the same soldier must not wipe it on pull
    a.edit((d) => upsertSoldier(d, { ...d.soldiers[1], firstName: 'מ-a' }));
    await a.core.sync();
    server.offline = true;
    b.edit((d) => upsertSoldier(d, { ...d.soldiers[1], firstName: 'מ-b' }));
    await expect(b.core.sync()).rejects.toThrow('offline');
    expect(b.core.pending).toBe(1);
    server.offline = false;
    await b.core.sync();
    await a.core.sync();
    expect(a.data.soldiers[1].firstName).toBe('מ-b');
    expect(b.data.soldiers[1].firstName).toBe('מ-b');
  });

  it('propagates deletions', async () => {
    const server = new FakeServer();
    const a = new Device(server, seeded());
    a.core.state = queueAll(a.core.state, a.data);
    await a.core.sync();
    const b = new Device(server);
    await b.core.sync();
    a.edit((d) => removeSoldier(d, 'f'));
    await a.core.sync();
    await b.core.sync();
    expect(b.data.soldiers.map((s) => s.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('never silently overwrites a schedule edited on another device', async () => {
    const server = new FakeServer();
    const a = new Device(server, runSolve(seeded(), period(seeded())).data);
    a.core.state = queueAll(a.core.state, a.data);
    await a.core.sync();
    const b = new Device(server);
    await b.core.sync();

    const key = Object.keys(a.data.schedules)[0];
    const [x, y] = a.data.schedules[key].assignments;
    a.edit((d) => swap(d, key, x.id, y.id));
    b.edit((d) => ({ ...d, schedules: { ...d.schedules, [key]: { ...d.schedules[key], unfilled: ['b edited'] } } }));
    await a.core.sync(); // first to save wins
    await b.core.sync(); // b is told, and gets a's version

    expect(b.conflicts).toEqual([key]);
    expect(strip(b.data.schedules[key])).toEqual(strip(a.data.schedules[key]));
    expect(b.core.pending).toBe(0);

    // after the conflict b is up to date and can save again
    b.edit((d) => ({ ...d, schedules: { ...d.schedules, [key]: { ...d.schedules[key], unfilled: ['b again'] } } }));
    await b.core.sync();
    await a.core.sync();
    expect(a.data.schedules[key].unfilled).toEqual(['b again']);
    expect(a.conflicts).toEqual([]);
  });
});
