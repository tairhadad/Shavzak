/**
 * AppData <-> server documents. Every record (soldier, task, schedule, ...) is one document keyed by
 * kind+id, so two editors changing different records never collide. Pure: no network, no storage.
 */
import { DEFAULT_SETTINGS } from '@shavzak/scheduler';
import type { AppData } from '@/data/model';

export const DOC_KINDS = ['platoon', 'soldier', 'task', 'availability', 'constraint', 'schedule', 'settings'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export interface Doc {
  kind: DocKind;
  id: string;
  /** null when deleted */
  data: unknown;
  deleted: boolean;
}

export const docKey = (d: { kind: string; id: string }) => `${d.kind}:${d.id}`;

const SETTINGS_ID = 'main';

type ListKind = Exclude<DocKind, 'schedule' | 'settings'>;
const LISTS: Record<ListKind, 'platoons' | 'soldiers' | 'tasks' | 'availability' | 'constraints'> = {
  platoon: 'platoons',
  soldier: 'soldiers',
  task: 'tasks',
  availability: 'availability',
  constraint: 'constraints',
};

/** Every record of the app as a document, by key. */
export function toDocs(data: AppData): Map<string, Doc> {
  const out = new Map<string, Doc>();
  const add = (kind: DocKind, id: string, value: unknown) => out.set(docKey({ kind, id }), { kind, id, data: value, deleted: false });
  for (const kind of Object.keys(LISTS) as ListKind[]) for (const r of data[LISTS[kind]]) add(kind, r.id, r);
  for (const [key, rec] of Object.entries(data.schedules)) add('schedule', key, rec);
  add('settings', SETTINGS_ID, data.settings);
  return out;
}

/** Documents that differ between two versions of the data (added, changed or removed). */
export function changedDocs(prev: AppData, next: AppData): Doc[] {
  if (prev === next) return [];
  const a = toDocs(prev);
  const b = toDocs(next);
  const out: Doc[] = [];
  for (const [key, doc] of b) {
    const old = a.get(key);
    if (!old || (old.data !== doc.data && JSON.stringify(old.data) !== JSON.stringify(doc.data))) out.push(doc);
  }
  for (const [key, doc] of a) if (!b.has(key)) out.push({ kind: doc.kind, id: doc.id, data: null, deleted: true });
  return out;
}

/** Apply documents from the server. Unknown kinds are ignored; list order is kept. */
export function applyDocs(data: AppData, docs: Doc[]): AppData {
  if (!docs.length) return data;
  const next: AppData = { ...data };
  for (const doc of docs) {
    if (doc.kind === 'settings') {
      if (!doc.deleted && doc.data) next.settings = { ...DEFAULT_SETTINGS, ...(doc.data as AppData['settings']) };
    } else if (doc.kind === 'schedule') {
      const schedules = { ...next.schedules };
      if (doc.deleted) delete schedules[doc.id];
      else schedules[doc.id] = doc.data as AppData['schedules'][string];
      next.schedules = schedules;
    } else if (doc.kind in LISTS) {
      const field = LISTS[doc.kind];
      const list = next[field] as Array<{ id: string }>;
      const i = list.findIndex((r) => r.id === doc.id);
      let updated: Array<{ id: string }>;
      if (doc.deleted) updated = i < 0 ? list : list.filter((r) => r.id !== doc.id);
      else if (i < 0) updated = [...list, doc.data as { id: string }];
      else updated = list.map((r, j) => (j === i ? (doc.data as { id: string }) : r));
      (next as unknown as Record<string, unknown>)[field] = updated;
    }
  }
  return next;
}
