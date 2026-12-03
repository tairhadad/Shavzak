/**
 * Map names as people write them ("שמעון", "דניאל כ", "שג") to ids.
 * Handles first-name only, last-name only, prefixes, final letters, quotes/dots and one typo.
 */
import type { Platoon, Soldier, Task } from '../types';

export type Match<T> = { kind: 'one'; item: T } | { kind: 'many'; items: T[] } | { kind: 'none' };

const FINALS: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };

/** Lower-case, no niqqud/quotes/dots, final letters folded, single spaces. */
export function normalizeHe(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[֑-ׇ]/g, '') // niqqud and cantillation
    .replace(/[״"׳'`.]/g, '')
    .replace(/[-_/\\,]+/g, ' ')
    .replace(/[ךםןףץ]/g, (c) => FINALS[c])
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

function tokenScore(q: string, n: string, minPrefix = 2): number {
  if (q === n) return 3;
  if (q.length >= minPrefix && n.startsWith(q)) return 2;
  if (q.length >= 3 && editDistance(q, n) <= 1) return 1;
  return 0;
}

/** 0 = no match; higher is better. */
export function soldierScore(query: string, s: Pick<Soldier, 'firstName' | 'lastName'>): number {
  const q = normalizeHe(query);
  if (!q) return 0;
  const first = normalizeHe(s.firstName);
  const last = normalizeHe(s.lastName);
  const full = `${first} ${last}`.trim();
  if (q === full || q === `${last} ${first}`) return 100;
  const qt = q.split(' ');
  const nt = full.split(' ');
  // every query token must match a distinct name token
  const used = new Set<number>();
  let sum = 0;
  for (const [k, t] of qt.entries()) {
    let best = 0;
    let bestIdx = -1;
    nt.forEach((n, i) => {
      if (used.has(i)) return;
      const sc = tokenScore(t, n, k === 0 ? 2 : 1); // "דניאל כ" = initial of the last name
      if (sc > best) [best, bestIdx] = [sc, i];
    });
    if (!best) return 0;
    used.add(bestIdx);
    sum += best;
  }
  // full first name alone beats a last name alone, which beats prefixes / typos
  const firstOnly = qt.length === 1 && q === first ? 5 : 0;
  return sum * 10 + firstOnly + qt.length;
}

export function matchSoldier<S extends Pick<Soldier, 'id' | 'firstName' | 'lastName'>>(query: string, soldiers: S[]): Match<S> {
  const byId = soldiers.find((s) => s.id === query);
  if (byId) return { kind: 'one', item: byId };
  return pickBest(soldiers, (s) => soldierScore(query, s));
}

export function matchTask<T extends Pick<Task, 'id' | 'name'>>(query: string, tasks: T[]): Match<T> {
  const byId = tasks.find((t) => t.id === query);
  if (byId) return { kind: 'one', item: byId };
  const q = normalizeHe(query).replace(/ /g, '');
  if (!q) return { kind: 'none' };
  return pickBest(tasks, (t) => {
    const n = normalizeHe(t.name).replace(/ /g, '');
    if (n === q) return 100;
    if (n.startsWith(q) && q.length >= 2) return 60;
    if (n.includes(q) && q.length >= 3) return 50;
    if (q.length >= 3 && editDistance(q, n) <= 1) return 40;
    return 0;
  });
}

/** "מחלקה 5", "מ-5", "5", "מפלג" */
export function matchPlatoon<P extends Pick<Platoon, 'id' | 'name'>>(query: string, platoons: P[]): Match<P> {
  const byId = platoons.find((p) => p.id === query);
  if (byId) return { kind: 'one', item: byId };
  const q = normalizeHe(query).replace(/^מחלקה\s*/, '').replace(/^מ\s+(?=\d)/, '');
  const digits = q.match(/\d+/)?.[0];
  return pickBest(platoons, (p) => {
    const n = normalizeHe(p.name);
    if (n === q || n.replace(/ /g, '') === q.replace(/ /g, '')) return 100;
    if (digits && n.match(/\d+/)?.[0] === digits) return 90;
    if (q.length >= 3 && editDistance(q, n) <= 1) return 40;
    return 0;
  });
}

function pickBest<T>(items: T[], score: (x: T) => number): Match<T> {
  let best = 0;
  let list: T[] = [];
  for (const it of items) {
    const sc = score(it);
    if (sc > best) [best, list] = [sc, [it]];
    else if (sc === best && sc > 0) list.push(it);
  }
  if (!best) return { kind: 'none' };
  return list.length === 1 ? { kind: 'one', item: list[0] } : { kind: 'many', items: list };
}
