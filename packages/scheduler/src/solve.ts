/**
 * The scheduler: greedy construction followed by simulated-annealing local search.
 *
 * Hard rules are never broken by the solver: every move is checked with `fits` and
 * rejected if it would break one. Seats that cannot be filled legally stay empty and
 * are reported in `unfilled` with the reason.
 */
import { buildContext, pairPartner, soldierHardMinRest, type Context } from './context';
import { Rng } from './rng';
import {
  autoAssignable,
  daysOnBase,
  heldAlongside,
  inDateRange,
  isLeaveKind,
  isNightWork,
  isOrganic,
  minCommanderLevel,
  requiredRestAfter,
  shiftBreaksConstraint,
  startsInWindow,
  weightedHours,
} from './rules';
import { withDefaults } from './settings';
import { generateShifts } from './shifts';
import { addDays, at, clockOf, dateOf, formatRange, overlaps } from './time';
import type {
  Assignment,
  Constraint,
  Role,
  ScheduleNote,
  Score,
  SeatKind,
  Shift,
  Soldier,
  SolveInput,
  SolveOptions,
  SolveResult,
  Task,
  UnfilledSeat,
} from './types';
import { validate } from './validate';

interface Seat {
  kind: SeatKind;
  tag?: string;
  /** commander seat: minimum level */
  level?: number;
}

interface Unit {
  idx: number;
  task: Task;
  shifts: Shift[];
  start: number;
  end: number;
  crewKey: string | null;
  hours: number;
  shiftsPerDay: Map<string, number>;
  seats: Seat[];
  /** soldier index per seat, -1 = empty */
  occ: number[];
  /** seats taken by locked assignments (not movable) */
  fixedSeat: boolean[];
  /** soldiers locked into this unit (with or without a seat) */
  locked: Set<number>;
}

interface Item {
  from: number;
  to: number;
  restAfter: number;
  crewKey: string | null;
  inPeriod: boolean;
  hours: number;
  day: string;
  taskId: string;
  shiftCount: number;
  /** light task: no minimum rest to another light task */
  light: boolean;
  /** counts toward the daily limit */
  counted: boolean;
  /** held alongside other tasks */
  concurrent: boolean;
  /** no rest needed before or after it (כרמל מוצב) */
  noRest: boolean;
  /** night work (see isNightWork) */
  night: boolean;
}

interface Stats {
  minGap: number; // minutes, Infinity if no gaps
  variety: number;
  shortfall: number;
  load: number;
  soft: number;
  pre: number;
  changes: number;
  /** hours over the daily limit, the next day's limit lowered by the day before's extra hours */
  over: number;
  /** night balance: (recent nights + nights now)² − (recent nights)² */
  nights: number;
  /** static preferences, in cost units (see prefStatic) */
  pref: number;
}

/** How many past days count for task variety. */
const VARIETY_DAYS = 4;

const ROLE_OF: Record<SeatKind, Role> = { commander: 'commander', driver: 'driver', qualification: 'soldier', general: 'soldier' };

export function solve(input: SolveInput, options: SolveOptions = {}): SolveResult {
  const started = Date.now();
  const seed = options.seed ?? 1;
  const timeLimit = options.timeLimitMs ?? 5000;
  const maxIter = options.maxIterations ?? 400_000;
  const rng = new Rng(seed);
  const { period } = input;
  // settings saved before a field existed get its default
  const settings = withDefaults(input.settings);
  const W = settings.weights;

  // ---------- shifts ----------
  const periodShifts = (input.shifts ?? generateShifts(input.tasks, period.from, period.to, settings)).filter(
    (s) => s.start >= period.from && s.start < period.to,
  );
  const periodIds = new Set(periodShifts.map((s) => s.id));
  const otherShifts = [...(input.historyShifts ?? []), ...(input.shifts ?? [])].filter((s) => !periodIds.has(s.id));
  const allShifts = dedupe([...periodShifts, ...otherShifts]);
  const ctx = buildContext(input, allShifts);

  // ---------- soldiers ----------
  const soldiers = input.soldiers;
  const N = soldiers.length;
  const sIndex = new Map(soldiers.map((s, i) => [s.id, i]));
  const canAuto = soldiers.map((s) => autoAssignable(s, ctx.platoonAuto));
  const hardMinRest = soldiers.map((s) => soldierHardMinRest(ctx, s.id));

  // ---------- assignments: fixed vs previous ----------
  const fixedItems: Item[][] = soldiers.map(() => []);
  const lockedByShift = new Map<string, Assignment[]>();
  const prevByShift = new Map<string, Set<number>>();
  const lockedOut: Assignment[] = [];
  for (const a of input.assignments) {
    const si = sIndex.get(a.soldierId);
    const shift = ctx.shifts.get(a.shiftId);
    if (si === undefined || !shift) continue;
    const task = ctx.tasks.get(shift.taskId);
    if (!task) continue;
    const inPeriod = periodIds.has(shift.id);
    if (inPeriod && !a.locked) {
      const set = prevByShift.get(shift.id) ?? new Set<number>();
      set.add(si);
      prevByShift.set(shift.id, set);
      continue;
    }
    const from = a.from ?? shift.start;
    const to = a.to ?? shift.end;
    fixedItems[si].push({
      from,
      to,
      restAfter: requiredRestAfter(task, settings, hardMinRest[si]),
      crewKey: task.sameCrewAllDay ? `${task.id}|${shift.day}` : null,
      inPeriod,
      hours: weightedHours(task, from, to, settings),
      day: shift.day,
      taskId: task.id,
      shiftCount: 1,
      light: !!task.light,
      counted: !task.noDailyLimit,
      concurrent: !!task.concurrent,
      noRest: !!task.noRestAround,
      night: isNightWork(task, from, to, settings),
    });
    if (inPeriod) {
      lockedOut.push(a);
      const l = lockedByShift.get(shift.id) ?? [];
      l.push(a);
      lockedByShift.set(shift.id, l);
    }
  }

  // ---------- units ----------
  const units: Unit[] = [];
  const groups = new Map<string, Shift[]>();
  for (const s of periodShifts) {
    const task = ctx.tasks.get(s.taskId)!;
    const blockKey = `${task.id}|${s.day}`;
    const key = task.sameCrewAllDay ? blockKey : s.id;
    const g = groups.get(key) ?? [];
    g.push(s);
    groups.set(key, g);
  }
  // ---------- platoon rotation (e.g. כרמל רכוב: מ-1 → מ-5 → מ-9, a platoon a day) ----------
  interface Turn { expected: string; chosen: string | null }
  const turns = new Map<string, Turn>(); // "taskId|day"
  for (const task of input.tasks) {
    const order = (task.platoonRotation ?? []).filter((p) => ctx.platoonNames.has(p));
    if (!order.length) continue;
    // who held it last, before this schedule: the platoon of most of the crew in its latest shift
    let last: { day: string; platoon: string } | null = null;
    let lastStart = -Infinity;
    const crewOf = new Map<string, string[]>();
    for (const a of input.assignments) {
      if (periodIds.has(a.shiftId) || a.role === 'driver') continue;
      const sh = ctx.shifts.get(a.shiftId);
      const p = ctx.soldiers.get(a.soldierId)?.platoonId;
      if (!sh || sh.taskId !== task.id || !p) continue;
      crewOf.set(sh.id, [...(crewOf.get(sh.id) ?? []), p]);
    }
    for (const [id, ps] of crewOf) {
      const sh = ctx.shifts.get(id)!;
      if (sh.start <= lastStart) continue;
      const count = new Map<string, number>();
      for (const p of ps) count.set(p, (count.get(p) ?? 0) + 1);
      const top = [...count].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0][0];
      if (!order.includes(top)) continue;
      lastStart = sh.start;
      last = { day: sh.day, platoon: top };
    }
    for (const day of period.days) {
      const g = periodShifts.filter((s) => s.taskId === task.id && s.day === day && !s.carryOver);
      if (!g.length) continue;
      const step = last ? Math.max(1, Math.round((Date.parse(day) - Date.parse(last.day)) / 86_400_000)) : 0;
      const start = last ? (order.indexOf(last.platoon) + step) % order.length : 0;
      const expected = order[start];
      let chosen: string | null = null;
      for (let i = 0; i < order.length && chosen === null; i++) {
        const p = order[(start + i) % order.length];
        if (crewPossible(task, g, p)) chosen = p;
      }
      turns.set(`${task.id}|${day}`, { expected, chosen });
      last = { day, platoon: chosen ?? expected };
    }
  }
  const turnOf = (task: Task, day: string) => turns.get(`${task.id}|${day}`);

  // A same-crew block is split into single shifts when it has locked/partial assignments, or
  // when no single crew can be on base for the whole block: then each shift gets its own crew.
  const splitCrew = new Set(options.splitCrewBlocks ?? []);
  const crewSplits: Shift[][] = [];
  for (const [key, g] of groups) {
    let split = false;
    if (g.length > 1) {
      if (g.some((s) => lockedByShift.has(s.id))) split = true;
      else if (splitCrew.has(key) || !crewPossible(ctx.tasks.get(g[0].taskId)!, g, turnOf(ctx.tasks.get(g[0].taskId)!, g[0].day)?.expected)) {
        split = true;
        crewSplits.push(g);
      }
    }
    for (const part of split ? g.map((s) => [s]) : [g]) units.push(makeUnit(units.length, part));
  }

  /** Could one crew (of one platoon, if organic) be on base for the whole block? A quick count, not a proof. */
  function crewPossible(task: Task, g: Shift[], only?: string): boolean {
    const from = Math.min(...g.map((s) => s.start));
    const to = Math.max(...g.map((s) => s.end));
    const per = new Map<string, { n: number; cmd: number; senior: number }>();
    let drivers = 0;
    for (let si = 0; si < N; si++) {
      const s = soldiers[si];
      if (!canAuto[si]) continue;
      if (task.allowedPlatoons?.length && !task.allowedPlatoons.includes(s.platoonId)) continue;
      if (only !== undefined && s.platoonId !== only && !s.isDriver) continue;
      if ((ctx.blocked.get(s.id) ?? []).some((b) => overlaps(b.from, b.to, from, to))) continue;
      if (ctx.constraints.get(s.id)!.perShift.some((c) => c.hard && g.some((sh) => shiftBreaksConstraint(c, sh, settings)))) continue;
      if (s.isDriver) drivers++;
      const key = isOrganic(task) ? s.platoonId : '';
      const e = per.get(key) ?? { n: 0, cmd: 0, senior: 0 };
      e.n++;
      if (s.commanderLevel >= minCommanderLevel(task)) e.cmd++;
      if (s.commanderLevel >= 2) e.senior++;
      per.set(key, e);
    }
    if (drivers < task.requiredDrivers) return false;
    const need = task.requiredSoldiers - task.requiredDrivers;
    const senior = Math.min(task.seniorCommanders ?? 0, task.requiredCommanders);
    return [...per.values()].some((e) => e.n >= need && e.cmd >= task.requiredCommanders && e.senior >= senior);
  }

  function makeUnit(idx: number, shifts: Shift[]): Unit {
    shifts.sort((a, b) => a.start - b.start);
    const task = ctx.tasks.get(shifts[0].taskId)!;
    const seats: Seat[] = [];
    const senior = Math.min(task.seniorCommanders ?? 0, task.requiredCommanders);
    for (let i = 0; i < task.requiredCommanders; i++) seats.push({ kind: 'commander', level: i < senior ? Math.max(2, minCommanderLevel(task)) : minCommanderLevel(task) });
    for (let i = 0; i < task.requiredDrivers; i++) seats.push({ kind: 'driver' });
    // a qualification with hours is needed when any shift of the unit starts inside them
    for (const q of task.requiredQualifications ?? []) {
      if (q.window && !shifts.some((s) => startsInWindow(q.window!, s.start))) continue;
      for (let i = 0; i < q.count; i++) seats.push({ kind: 'qualification', tag: q.tag });
    }
    while (seats.length < task.requiredSoldiers) seats.push({ kind: 'general' });
    const perDay = new Map<string, number>();
    for (const s of shifts) perDay.set(s.day, (perDay.get(s.day) ?? 0) + 1);
    const unit: Unit = {
      idx,
      task,
      shifts,
      start: shifts[0].start,
      end: shifts[shifts.length - 1].end,
      crewKey: task.sameCrewAllDay ? `${task.id}|${shifts[0].day}` : null,
      hours: shifts.reduce((acc, s) => acc + weightedHours(task, s.start, s.end, settings), 0),
      shiftsPerDay: perDay,
      seats,
      occ: seats.map(() => -1),
      fixedSeat: seats.map(() => false),
      locked: new Set(),
    };
    // seat the locked soldiers (single-shift units only, see split above)
    const locked = shifts.flatMap((s) => lockedByShift.get(s.id) ?? []);
    if (locked.length) {
      const len = unit.end - unit.start;
      const cover = locked
        .map((a) => ({ si: sIndex.get(a.soldierId)!, frac: ((a.to ?? unit.end) - (a.from ?? unit.start)) / len }))
        .sort((a, b) => b.frac - a.frac);
      for (const c of cover) unit.locked.add(c.si);
      const seatsUsed = Math.round(cover.reduce((acc, c) => acc + c.frac, 0));
      const holders = cover.slice(0, seatsUsed).map((c) => c.si);
      // special seats first, preferring holders that fit fewer special kinds
      const order = seats.map((_, i) => i).sort((a, b) => kindRank(seats[a].kind) - kindRank(seats[b].kind));
      const pool = new Set(holders);
      for (const k of order) {
        const cands = [...pool].filter((si) => acceptsSeat(si, unit, seats[k]));
        if (!cands.length) continue;
        cands.sort((a, b) => specialCount(a, unit) - specialCount(b, unit));
        unit.occ[k] = cands[0];
        unit.fixedSeat[k] = true;
        pool.delete(cands[0]);
      }
    }
    return unit;
  }

  function kindRank(k: SeatKind): number {
    return k === 'qualification' ? 0 : k === 'driver' ? 1 : k === 'commander' ? 2 : 3;
  }
  function acceptsSeat(si: number, unit: Unit, seat: Seat): boolean {
    const s = soldiers[si];
    switch (seat.kind) {
      case 'commander':
        return s.commanderLevel >= (seat.level ?? minCommanderLevel(unit.task));
      case 'driver':
        return s.isDriver;
      case 'qualification':
        return s.qualifications.includes(seat.tag!);
      default:
        return true;
    }
  }
  function specialCount(si: number, unit: Unit): number {
    return unit.seats.filter((seat) => seat.kind !== 'general' && acceptsSeat(si, unit, seat)).length;
  }

  const U = units.length;
  // keep time for a second pass if a same-crew day turns out to need a crew per shift
  const searchLimit = !options.splitCrewBlocks && units.some((u) => u.shifts.length > 1) ? timeLimit * 0.55 : timeLimit * 0.9;
  const organic = units.map((u) => isOrganic(u.task));
  const platoonOf = soldiers.map((s) => s.platoonId);
  /** Platoons of the people in u (drivers aside), leaving out `except`. */
  function crewPlatoons(u: Unit, except = -1): Set<string> {
    const out = new Set<string>();
    u.seats.forEach((seat, k) => {
      const x = u.occ[k];
      if (x >= 0 && x !== except && seat.kind !== 'driver') out.add(platoonOf[x]);
    });
    for (const x of u.locked) if (x !== except && !u.occ.includes(x) && !soldiers[x].isDriver) out.add(platoonOf[x]);
    return out;
  }
  /** Organic shifts: everyone but the drivers comes from one platoon. */
  function platoonOk(si: number, u: Unit, k: number): boolean {
    if (!organic[u.idx] || u.seats[k].kind === 'driver') return true;
    // hot path: no Set, stop at the first crew member of the same platoon
    const p = platoonOf[si];
    let anyone = false;
    for (let j = 0; j < u.seats.length; j++) {
      const x = u.occ[j];
      if (x < 0 || x === si || u.seats[j].kind === 'driver') continue;
      if (platoonOf[x] === p) return true;
      anyone = true;
    }
    for (const x of u.locked) {
      if (x === si || soldiers[x].isDriver || u.occ.includes(x)) continue;
      if (platoonOf[x] === p) return true;
      anyone = true;
    }
    return !anyone;
  }
  const unitsOfShift = new Map<string, number>();
  for (const u of units) for (const s of u.shifts) unitsOfShift.set(s.id, u.idx);

  // ---------- guideline preferences (soft, static per unit and soldier) ----------
  const DAY_MIN = 1440;
  const firstDayStart = at(period.days[0] ?? dateOf(period.from), settings.dayStart);
  /** nights in the last days before this schedule, yesterday 1, the day before 0.5, ... */
  const recentNights = soldiers.map((_, si) => {
    let n = 0;
    for (const x of fixedItems[si]) {
      if (x.inPeriod || !x.night || x.to > firstDayStart) continue;
      const ago = Math.ceil((firstDayStart - x.to) / DAY_MIN);
      if (ago >= 1 && ago <= VARIETY_DAYS) n += 0.5 ** (ago - 1);
    }
    return n;
  });
  /** rotation tasks (כרמל רכוב) done in the last two weeks */
  const rotationRecent = soldiers.map((_, si) => {
    const m = new Map<string, number>();
    for (const x of fixedItems[si]) {
      if (x.inPeriod || x.to > firstDayStart || firstDayStart - x.to > 14 * DAY_MIN) continue;
      if (!ctx.tasks.get(x.taskId)?.platoonRotation?.length) continue;
      m.set(x.taskId, (m.get(x.taskId) ?? 0) + 1 / Math.max(1, x.shiftCount));
    }
    return m;
  });
  /** when each platoon goes up to a rotation task, including tomorrow's turn after this schedule */
  const rotationStarts: Array<{ start: number; platoon: string }> = [];
  for (const [key, t] of turns) {
    const [taskId, day] = key.split('|');
    const first = periodShifts.filter((s) => s.taskId === taskId && s.day === day && !s.carryOver).sort((a, b) => a.start - b.start)[0];
    if (first) rotationStarts.push({ start: first.start, platoon: t.chosen ?? t.expected });
  }
  const lastDay = period.days[period.days.length - 1];
  for (const task of input.tasks) {
    const order = (task.platoonRotation ?? []).filter((p) => ctx.platoonNames.has(p));
    const t = lastDay ? turnOf(task, lastDay) : undefined;
    if (!order.length || !t) continue;
    rotationStarts.push({ start: at(addDays(lastDay, 1), task.firstShiftStart), platoon: order[(order.indexOf(t.chosen ?? t.expected) + 1) % order.length] });
  }
  /** home leaves: departure and return */
  const leaves = soldiers.map((s) =>
    (ctx.blocked.get(s.id) ?? []).filter((b) => !b.returnBuffer && isLeaveKind(b.availability)).map((b) => ({ dep: b.availability.from, ret: b.availability.to })),
  );

  /** The guidelines' soft preferences for soldier si in unit u, in cost units (negative = preferred). */
  function preferenceOf(u: Unit, si: number): number {
    const s = soldiers[si];
    let p = 0;
    const hard = !u.task.noRestAround && !u.task.concurrent && !u.task.light;
    // before כרמל רכוב: no hard night for whoever goes up the next day
    if (hard && !s.isDriver && u.shifts.some((sh) => isNightWork(u.task, sh.start, sh.end, settings))) {
      if (rotationStarts.some((r) => r.platoon === s.platoonId && r.start >= u.end && r.start - u.end < 16 * 60)) p += W.preLeaveRest / 2;
    }
    // כרמל רכוב: whoever did the fewest lately
    if (u.task.platoonRotation?.length) p += W.variety * (rotationRecent[si].get(u.task.id) ?? 0);
    for (const { dep, ret } of leaves[si]) {
      // back from home: rested, use them straight away
      if (u.start >= ret && u.start - ret < DAY_MIN) p -= W.variety;
      if (!hard || u.end > dep || dep - u.end >= 2 * DAY_MIN) continue;
      // the day of leaving: rather no task in the morning before departure
      const morning = at(dateOf(dep), settings.dayStart);
      if (morning < dep && overlaps(u.start, u.end, morning, dep)) p += W.preLeaveRest / 4;
      // the days before leaving: load the leavers (the night before is handled by preLeaveRest)
      else p -= W.variety / 2;
    }
    return p;
  }

  // ---------- static eligibility and static costs ----------
  const elig: Uint8Array[] = units.map(() => new Uint8Array(N));
  const softStatic: Uint16Array[] = units.map(() => new Uint16Array(N));
  const preStatic: Uint8Array[] = units.map(() => new Uint8Array(N));
  /** soft preferences of the guidelines, in cost units (negative = preferred) */
  const prefStatic: Float64Array[] = units.map(() => new Float64Array(N));
  const staticReason: Uint8Array[] = units.map(() => new Uint8Array(N)); // 0 ok, 1 inactive/manual, 2 unavailable, 3 constraint
  for (const u of units) {
    for (let si = 0; si < N; si++) {
      const s = soldiers[si];
      let reason = 0;
      if (!canAuto[si] || u.locked.has(si)) reason = 1;
      else if (u.task.allowedPlatoons?.length && !u.task.allowedPlatoons.includes(s.platoonId)) reason = 3;
      else if (!s.isDriver && turnPlatoon(u) !== undefined && s.platoonId !== turnPlatoon(u)) reason = 4;
      else if ((ctx.blocked.get(s.id) ?? []).some((b) => overlaps(b.from, b.to, u.start, u.end))) reason = 2;
      else {
        const cons = ctx.constraints.get(s.id)!;
        for (const c of cons.perShift) {
          const broken = u.shifts.filter((sh) => shiftBreaksConstraint(c, sh, settings)).length;
          if (!broken) continue;
          if (c.hard) {
            reason = 3;
            break;
          }
          softStatic[u.idx][si] += broken;
        }
      }
      staticReason[u.idx][si] = reason;
      elig[u.idx][si] = reason === 0 ? 1 : 0;
      if (reason === 0 && !u.task.noRestAround && !u.task.concurrent) {
        // כרמל מוצב until 06:00 is fine the night before going home
        const pre = (ctx.preLeave.get(s.id) ?? []).filter((w) => u.shifts.some((sh) => overlaps(w.from, w.to, sh.start, sh.end))).length;
        preStatic[u.idx][si] = pre;
      }
      if (reason === 0) prefStatic[u.idx][si] = preferenceOf(u, si);
    }
  }
  /** the platoon whose turn it is (rotation tasks only); the expected one if none can hold it */
  function turnPlatoon(u: Unit): string | undefined {
    if (u.shifts[0].carryOver) return undefined; // still yesterday's turn
    const t = turnOf(u.task, u.shifts[0].day);
    return t ? (t.chosen ?? t.expected) : undefined;
  }
  // candidates per unit per seat kind
  const seatCands: number[][][] = units.map((u) =>
    u.seats.map((seat) => {
      const out: number[] = [];
      for (let si = 0; si < N; si++) if (elig[u.idx][si] && acceptsSeat(si, u, seat)) out.push(si);
      return out;
    }),
  );

  // ---------- dynamic state ----------
  const memberUnits: Set<number>[] = soldiers.map(() => new Set());
  const unitRest = (u: Unit, si: number) => requiredRestAfter(u.task, settings, hardMinRest[si]);
  /** Rest needed between two shifts: none between two light tasks or next to a no-rest task (כרמל מוצב), beyond the soldier's own rest constraint. */
  const restBetween = (si: number, rest: number, x: { light: boolean; noRest: boolean }, task: Task) =>
    (x.light && task.light) || x.noRest || task.noRestAround ? hardMinRest[si] : rest;

  const prevUnits: Set<number>[] = soldiers.map(() => new Set());
  for (const [shiftId, set] of prevByShift) {
    const ui = unitsOfShift.get(shiftId);
    if (ui === undefined) continue;
    for (const si of set) prevUnits[si].add(ui);
  }

  const maxPerDayCons: Constraint[][] = soldiers.map((s) => ctx.constraints.get(s.id)!.maxPerDay);
  const pairCons: Constraint[][] = soldiers.map((s) => ctx.constraints.get(s.id)!.pairs);
  const softMinRest: Constraint[][] = soldiers.map((s) => ctx.constraints.get(s.id)!.minRest.filter((c) => !c.hard));

  // ---------- variety: which tasks each soldier did in the last days ----------
  // Yesterday's task weighs 1, the day before 0.5, and so on, so soldiers rotate between posts.
  // A task the soldier is fixed to (only_task, e.g. kitchen duty until leave) is exempt.
  const firstDayMs = Date.parse(period.days[0] ?? dateOf(period.from));
  const recentTask: Map<string, number>[] = soldiers.map((s, si) => {
    // Commanders and drivers are scarce: they go where they are needed, and rotating them
    // between tasks can leave a later day without a rested commander.
    if (s.commanderLevel > 0 || s.isDriver) return new Map<string, number>();
    const fixedTo = new Set(ctx.constraints.get(s.id)!.perShift.filter((c) => c.type === 'only_task').flatMap((c) => c.taskIds ?? []));
    const m = new Map<string, number>();
    const seen = new Set<string>();
    for (const x of fixedItems[si]) {
      if (x.inPeriod || fixedTo.has(x.taskId)) continue;
      const ago = Math.round((firstDayMs - Date.parse(x.day)) / 86_400_000);
      if (ago < 1 || ago > VARIETY_DAYS) continue;
      const key = x.taskId + '|' + x.day;
      if (seen.has(key)) continue;
      seen.add(key);
      m.set(x.taskId, (m.get(x.taskId) ?? 0) + 0.5 ** (ago - 1));
    }
    return m;
  });
  // soldiers whose stats depend on soldier i (pair owners)
  const dependents: number[][] = soldiers.map(() => []);
  for (let si = 0; si < N; si++) {
    for (const c of pairCons[si]) {
      if (c.soldierId !== soldiers[si].id) continue;
      const pi = sIndex.get(c.otherSoldierId!);
      if (pi !== undefined) dependents[pi].push(si);
    }
  }

  function inUnit(si: number, u: Unit): boolean {
    return memberUnits[si].has(u.idx) || u.locked.has(si);
  }

  function unitItem(u: Unit, si: number): Item {
    return {
      from: u.start,
      to: u.end,
      restAfter: unitRest(u, si),
      crewKey: u.crewKey,
      inPeriod: true,
      hours: u.hours,
      day: u.shifts[0].day,
      taskId: u.task.id,
      shiftCount: u.shifts.length,
      light: !!u.task.light,
      counted: !u.task.noDailyLimit,
      concurrent: !!u.task.concurrent,
      noRest: !!u.task.noRestAround,
      night: u.shifts.some((s) => isNightWork(u.task, s.start, s.end, settings)),
    };
  }

  /**
   * Can soldier `si` legally join unit `u` in seat `k` given the current state (it is not in `u`)?
   * k = -1 checks everything but the organic rule.
   */
  function fits(si: number, u: Unit, k: number): boolean {
    if (!elig[u.idx][si]) return false;
    if (k >= 0 && !platoonOk(si, u, k)) return false;
    const check = (x: { from: number; to: number; restAfter: number; crewKey: string | null; light: boolean; noRest: boolean; concurrent: boolean; taskId: string }) => {
      // a concurrent task and another one: no rest between them; together only inside the post
      if (x.concurrent !== !!u.task.concurrent) return heldAlongside(ctx.tasks.get(x.taskId)!, u.task) || !overlaps(x.from, x.to, u.start, u.end);
      if (x.crewKey && x.crewKey === u.crewKey) return !overlaps(x.from, x.to, u.start, u.end);
      if (x.to <= u.start) return u.start - x.to >= restBetween(si, x.restAfter, x, u.task);
      if (u.end <= x.from) return x.from - u.end >= restBetween(si, unitRest(u, si), x, u.task);
      return false;
    };
    for (const x of fixedItems[si]) if (!check(x)) return false;
    for (const ui of memberUnits[si]) {
      const o = units[ui];
      if (!check({ from: o.start, to: o.end, restAfter: unitRest(o, si), crewKey: o.crewKey, light: !!o.task.light, noRest: !!o.task.noRestAround, concurrent: !!o.task.concurrent, taskId: o.task.id })) return false;
    }
    for (const c of maxPerDayCons[si]) {
      if (!c.hard) continue;
      if (!u.shifts.some((s) => inDateRange(c, s) && (!c.taskIds?.length || c.taskIds.includes(u.task.id)))) continue;
      for (const [day, n] of u.shiftsPerDay) {
        let count = n;
        for (const x of fixedItems[si]) if (x.day === day && (!c.taskIds?.length || c.taskIds.includes(x.taskId))) count += x.shiftCount;
        for (const ui of memberUnits[si]) {
          const o = units[ui];
          if (!c.taskIds?.length || c.taskIds.includes(o.task.id)) count += o.shiftsPerDay.get(day) ?? 0;
        }
        if (count > (c.value ?? Infinity)) return false;
      }
    }
    for (const c of pairCons[si]) {
      if (c.type !== 'pair_apart' || !c.hard) continue;
      if (!u.shifts.some((s) => inDateRange(c, s))) continue;
      const pi = sIndex.get(pairPartner(c, soldiers[si].id)!);
      if (pi !== undefined && inUnit(pi, u)) return false;
    }
    return true;
  }

  function itemsOf(si: number): Item[] {
    const items = fixedItems[si].slice();
    for (const ui of memberUnits[si]) items.push(unitItem(units[ui], si));
    items.sort((a, b) => a.from - b.from);
    return items;
  }

  // fairness window and days on base
  const histStart = Math.min(period.from, ...fixedItems.flat().map((x) => x.from));
  const onBase = soldiers.map((s) => daysOnBase(ctx.blocked.get(s.id), histStart, period.to));
  const inPool = soldiers.map((_, i) => canAuto[i] && onBase[i] >= 0.5);
  const target = settings.targetRestMin;
  const dailyLimit = settings.dailyLimitMin / 60;
  const dayBefore = period.days.length ? addDays(period.days[0], -1) : '';

  /** Hours per schedule day of the soldier's items. */
  function hoursPerDay(items: Item[]): Map<string, number> {
    const m = new Map<string, number>();
    for (const x of items) if (x.counted) m.set(x.day, (m.get(x.day) ?? 0) + (x.to - x.from) / 60);
    return m;
  }
  // slot 0 = the day before the period, then the period's days (a reused buffer: this runs on every move)
  const daySlot = new Map<string, number>([[dayBefore, 0], ...period.days.map((d, i) => [d, i + 1] as [string, number])]);
  const dayHours = new Float64Array(period.days.length + 1);
  /** Hours over the limit in the period; a long day lowers the next day's limit by its extra hours. */
  function overtimeOf(items: Item[]): number {
    if (dailyLimit <= 0) return 0;
    dayHours.fill(0);
    for (const x of items) {
      const i = x.counted ? daySlot.get(x.day) : undefined;
      if (i !== undefined) dayHours[i] += (x.to - x.from) / 60;
    }
    let carry = Math.max(0, dayHours[0] - dailyLimit);
    let over = 0;
    for (let i = 1; i < dayHours.length; i++) {
      const h = dayHours[i];
      over += Math.max(0, h - Math.max(0, dailyLimit - carry));
      carry = Math.max(0, h - dailyLimit);
    }
    return over;
  }

  function computeStats(si: number): Stats {
    const items = itemsOf(si);
    // merge same-crew consecutive items; concurrent tasks don't break the rest between the others
    const merged: Item[] = [];
    for (const x of items) {
      if (x.concurrent || x.noRest) continue; // כרמל מוצב / ק מוצב count as rest
      const last = merged[merged.length - 1];
      if (last && x.crewKey && last.crewKey === x.crewKey) {
        merged[merged.length - 1] = { ...last, to: Math.max(last.to, x.to), inPeriod: last.inPeriod || x.inPeriod };
      } else merged.push(x);
    }
    let minGap = Infinity;
    let shortfall = 0;
    let soft = 0;
    for (let i = 0; i + 1 < merged.length; i++) {
      const a = merged[i];
      const b = merged[i + 1];
      if (!a.inPeriod && !b.inPeriod) continue;
      if (b.from >= period.to + target) continue;
      const gap = b.from - a.to;
      minGap = Math.min(minGap, gap);
      // a short rest before a harder task costs more: the less rested go to the lighter posts
      if (gap < target) shortfall += ((target - gap) / 60) ** 2 * (ctx.tasks.get(b.taskId)?.difficultyWeight ?? 1);
      for (const c of softMinRest[si]) if (gap < (c.value ?? 0)) soft++;
    }
    let load = 0;
    for (const x of items) load += x.hours;
    let pre = 0;
    let changes = 0;
    let variety = 0;
    let pref = 0;
    let nightsNow = 0;
    for (const x of items) if (x.inPeriod && x.night) nightsNow++;
    for (const ui of memberUnits[si]) {
      pref += prefStatic[ui][si];
      variety += recentTask[si].get(units[ui].task.id) ?? 0;
      soft += softStatic[ui][si];
      pre += preStatic[ui][si];
      if (!prevUnits[si].has(ui)) changes++;
    }
    for (const ui of prevUnits[si]) if (!memberUnits[si].has(ui)) changes++;
    // soft max-per-day
    for (const c of maxPerDayCons[si]) {
      if (c.hard) continue;
      const perDay = new Map<string, number>();
      for (const x of items) {
        if (c.taskIds?.length && !c.taskIds.includes(x.taskId)) continue;
        perDay.set(x.day, (perDay.get(x.day) ?? 0) + x.shiftCount);
      }
      for (const [, n] of perDay) if (n > (c.value ?? Infinity)) soft++;
    }
    // pairs (owner side only)
    for (const c of pairCons[si]) {
      if (c.soldierId !== soldiers[si].id) continue;
      const pi = sIndex.get(c.otherSoldierId!);
      if (pi === undefined) continue;
      if (c.type === 'pair_apart' && !c.hard) {
        for (const ui of memberUnits[si]) if (inUnit(pi, units[ui])) soft++;
      }
      if (c.type === 'pair_together') {
        for (const ui of memberUnits[si]) if (!inUnit(pi, units[ui])) soft++;
        for (const ui of memberUnits[pi]) if (!inUnit(si, units[ui])) soft++;
      }
    }
    const nights = (recentNights[si] + nightsNow) ** 2 - recentNights[si] ** 2;
    return { minGap, shortfall, load, soft, pre, changes, variety, over: overtimeOf(items), nights, pref };
  }

  const stats: Stats[] = soldiers.map(() => ({ minGap: Infinity, shortfall: 0, load: 0, soft: 0, pre: 0, changes: 0, variety: 0, over: 0, nights: 0, pref: 0 }));
  let sumShort = 0;
  let sumSoft = 0;
  let sumPre = 0;
  let sumChanges = 0;
  let sumVariety = 0;
  let sumOver = 0;
  let sumNights = 0;
  let sumPref = 0;
  let sumRate = 0;
  let sumRate2 = 0;
  let poolN = 0;
  for (let i = 0; i < N; i++) if (inPool[i]) poolN++;
  let unfilledCount = 0;
  /** an empty seat of a task that may be short costs a quarter of one that must be full (exact in binary) */
  const seatW = units.map((u) => (u.task.canBeShort ? 0.25 : 1));

  function rate(si: number, st: Stats): number {
    return st.load / onBase[si];
  }
  function addStats(si: number, st: Stats, sign: 1 | -1) {
    sumShort += sign * st.shortfall;
    sumSoft += sign * st.soft;
    sumPre += sign * st.pre;
    sumChanges += sign * st.changes;
    sumVariety += sign * st.variety;
    sumOver += sign * st.over;
    sumNights += sign * st.nights;
    sumPref += sign * st.pref;
    if (inPool[si]) {
      const r = rate(si, st);
      sumRate += sign * r;
      sumRate2 += sign * r * r;
    }
  }
  function refresh(si: number) {
    addStats(si, stats[si], -1);
    stats[si] = computeStats(si);
    addStats(si, stats[si], 1);
  }
  function globalMinGap(): number {
    let m = Infinity;
    for (let i = 0; i < N; i++) if (stats[i].minGap < m) m = stats[i].minGap;
    return m;
  }
  function fairnessStd(): number {
    if (poolN < 2) return 0;
    const mean = sumRate / poolN;
    return Math.sqrt(Math.max(0, sumRate2 / poolN - mean * mean));
  }
  const MIN_REST_CAP = 24 * 60;
  function cost(wUnfilled = W.unfilled): number {
    const mg = Math.min(globalMinGap(), MIN_REST_CAP);
    return (
      wUnfilled * unfilledCount -
      W.minRest * (mg / 60) +
      W.restShortfall * sumShort +
      W.fairness * fairnessStd() +
      W.softConstraint * sumSoft +
      W.preLeaveRest * sumPre +
      W.continuity * sumChanges +
      W.variety * sumVariety +
      W.overtime * sumOver +
      W.nights * sumNights +
      sumPref
    );
  }

  for (let i = 0; i < N; i++) refresh(i);
  // unfilledCount is weighted: a seat of a task that must be full counts more than one that may be short
  for (const u of units) for (let k = 0; k < u.seats.length; k++) if (u.occ[k] < 0) unfilledCount += seatW[u.idx];

  // ---------- seat operations ----------
  type Change = { u: number; k: number; prev: number };
  let journal: Change[] = [];
  function setSeat(ui: number, k: number, si: number) {
    const u = units[ui];
    const prev = u.occ[k];
    journal.push({ u: ui, k, prev });
    if (prev >= 0) memberUnits[prev].delete(ui);
    else unfilledCount -= seatW[ui];
    if (si >= 0) memberUnits[si].add(ui);
    else unfilledCount += seatW[ui];
    u.occ[k] = si;
  }
  function rollback(to: number) {
    while (journal.length > to) {
      const c = journal.pop()!;
      const u = units[c.u];
      const cur = u.occ[c.k];
      if (cur >= 0) memberUnits[cur].delete(c.u);
      else unfilledCount -= seatW[c.u];
      if (c.prev >= 0) memberUnits[c.prev].add(c.u);
      else unfilledCount += seatW[c.u];
      u.occ[c.k] = c.prev;
    }
  }

  // ---------- greedy construction ----------
  const order = units
    .map((u) => {
      let ratio = Infinity;
      u.seats.forEach((seat, k) => {
        if (u.fixedSeat[k]) return;
        const same = u.seats.filter((x, j) => !u.fixedSeat[j] && x.kind === seat.kind && x.tag === seat.tag).length;
        ratio = Math.min(ratio, seatCands[u.idx][k].length / same);
      });
      return { u, ratio };
    })
    // tasks that must be full pick first
    .sort((a, b) => seatW[b.u.idx] - seatW[a.u.idx] || a.ratio - b.ratio || b.u.end - b.u.start - (a.u.end - a.u.start) || a.u.start - b.u.start)
    .map((x) => x.u);

  for (const u of order) {
    const seatOrder = u.seats.map((_, k) => k).sort((a, b) => kindRank(u.seats[a].kind) - kindRank(u.seats[b].kind));
    // an organic shift goes to the platoon that can fill most of it
    const only = organic[u.idx] && crewPlatoons(u).size === 0 ? pickPlatoon(u, seatOrder) : null;
    fillGreedy(u, seatOrder, only, true);
  }
  journal = [];

  function fillGreedy(u: Unit, seatOrder: number[], only: string | null, real: boolean): { filled: number; key: number } {
    let filled = 0;
    let keySum = 0;
    for (const k of seatOrder) {
      if (u.occ[k] >= 0) continue;
      const restrict = only !== null && u.seats[k].kind !== 'driver';
      let best = -1;
      let bestKey = -Infinity;
      for (const si of seatCands[u.idx][k]) {
        if (restrict && platoonOf[si] !== only) continue;
        if (inUnit(si, u) || !fits(si, u, k)) continue;
        const key = greedyKey(si, u, k) + rng.next() * 1e-3;
        if (key > bestKey) {
          bestKey = key;
          best = si;
        }
      }
      if (best >= 0) {
        setSeat(u.idx, k, best);
        filled++;
        keySum += bestKey;
        if (real) {
          refresh(best);
          for (const d of dependents[best]) refresh(d);
        }
      }
    }
    return { filled, key: keySum };
  }

  function pickPlatoon(u: Unit, seatOrder: number[]): string | null {
    const ps = new Set<string>();
    u.seats.forEach((seat, k) => {
      if (seat.kind !== 'driver' && u.occ[k] < 0) for (const si of seatCands[u.idx][k]) ps.add(platoonOf[si]);
    });
    let best: string | null = null;
    let bestScore = -Infinity;
    for (const p of [...ps].sort()) {
      const mark = journal.length;
      const r = fillGreedy(u, seatOrder, p, false);
      rollback(mark);
      const score = r.filled * 1000 + r.key;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }

  /** Higher is better: rest around the unit, then low load, then not wasting a scarce soldier on a general seat. */
  function greedyKey(si: number, u: Unit, k: number): number {
    let before = Infinity;
    let after = Infinity;
    for (const x of itemsOf(si)) {
      if (x.to <= u.start) before = Math.min(before, u.start - x.to);
      else if (x.from >= u.end) after = Math.min(after, x.from - u.end);
    }
    const restH = Math.min(before, after, 48 * 60) / 60;
    const loadRate = stats[si].load / Math.max(onBase[si], 0.5);
    const scarce = u.seats[k].kind === 'general' ? specialCount(si, u) + (soldiers[si].commanderLevel > 0 ? 1 : 0) + (soldiers[si].isDriver ? 1 : 0) : 0;
    const prevBonus = prevUnits[si].has(u.idx) ? 2 : 0;
    const dayHours = hoursPerDay(itemsOf(si)).get(u.shifts[0].day) ?? 0;
    const overNow = dailyLimit > 0 ? Math.max(0, dayHours + (u.end - u.start) / 60 - dailyLimit) : 0;
    return restH * 10 - loadRate * 3 - overNow * 20 - scarce * 4 + prevBonus - preStatic[u.idx][si] * 50 - softStatic[u.idx][si] * 20 - prefStatic[u.idx][si] / 100;
  }

  // ---------- local search ----------
  const movable = units.filter((u) => u.fixedSeat.some((f) => !f));
  const organicMovable = movable.filter((u) => organic[u.idx]);
  let current = cost();
  let best = current;
  let bestOcc = units.map((u) => u.occ.slice());
  let iterations = 0;
  const T0 = 2000;
  const T1 = 1;
  const UNFILLED_START = 3000;
  const touched = new Set<number>();
  const saved = new Map<number, Stats>();
  const savedAgg = () => ({ sumShort, sumSoft, sumPre, sumChanges, sumVariety, sumOver, sumNights, sumPref, sumRate, sumRate2 });

  function touch(si: number) {
    if (si < 0) return;
    if (!touched.has(si)) {
      touched.add(si);
      saved.set(si, stats[si]);
    }
    for (const d of dependents[si]) if (!touched.has(d)) {
      touched.add(d);
      saved.set(d, stats[d]);
    }
  }

  if (movable.length) {
    while (iterations < maxIter) {
      // stop the search at 90% of the budget: restoring the best state and validating take the rest
      if ((iterations & 1023) === 0 && Date.now() - started > searchLimit) break;
      iterations++;
      const progress = iterations / maxIter;
      const T = T0 * Math.pow(T1 / T0, progress);
      // Early on an empty seat costs little, so the search can pass through partial
      // schedules to reach rearrangements that need several moves; the full penalty returns by 60%.
      const wu = progress < 0.6 ? Math.min(W.unfilled, UNFILLED_START * Math.pow(W.unfilled / UNFILLED_START, progress / 0.6)) : W.unfilled;
      current = cost(wu);
      touched.clear();
      saved.clear();
      const agg = savedAgg();
      const mark = journal.length;
      const ok = proposeMove();
      if (!ok) {
        rollback(mark);
        continue;
      }
      for (const si of touched) {
        stats[si] = computeStats(si);
      }
      // recompute aggregates incrementally
      for (const si of touched) {
        addStats(si, saved.get(si)!, -1);
        addStats(si, stats[si], 1);
      }
      const next = cost(wu);
      const delta = next - current;
      if (delta <= 0 || rng.next() < Math.exp(-delta / T)) {
        current = next;
        journal.length = 0;
        const trueCost = next + (W.unfilled - wu) * unfilledCount;
        if (trueCost < best - 1e-9) {
          best = trueCost;
          bestOcc = units.map((u) => u.occ.slice());
        }
      } else {
        rollback(mark);
        for (const si of touched) stats[si] = saved.get(si)!;
        ({ sumShort, sumSoft, sumPre, sumChanges, sumVariety, sumOver, sumNights, sumPref, sumRate, sumRate2 } = agg);
      }
    }
  }

  // restore best: free the changed seats first, then seat them, so a soldier is never in two seats
  // of one unit on the way (that would drop the unit from his memberships when one is freed)
  for (const u of units) for (let k = 0; k < u.seats.length; k++) if (u.occ[k] !== bestOcc[u.idx][k] && u.occ[k] >= 0) setSeat(u.idx, k, -1);
  for (const u of units) for (let k = 0; k < u.seats.length; k++) if (u.occ[k] !== bestOcc[u.idx][k]) setSeat(u.idx, k, bestOcc[u.idx][k]);
  // and rebuild the memberships from the seats, to be sure
  for (const m of memberUnits) m.clear();
  for (const u of units) for (const si of u.occ) if (si >= 0) memberUnits[si].add(u.idx);
  journal = [];
  for (let i = 0; i < N; i++) refresh(i);

  function proposeMove(): boolean {
    if (organicMovable.length && rng.next() < 0.03) return moveRePlatoon();
    const r = rng.next();
    if (unfilledCount > 0 && r < 0.3) return moveFillEmpty();
    if (r < 0.45) return moveReplace();
    if (r < 0.9) return moveSwap();
    return moveCrewSwap();
  }

  function randomSeat(u: Unit, wantEmpty?: boolean): number {
    const ks: number[] = [];
    for (let k = 0; k < u.seats.length; k++) {
      if (u.fixedSeat[k]) continue;
      if (wantEmpty === true && u.occ[k] >= 0) continue;
      if (wantEmpty === false && u.occ[k] < 0) continue;
      ks.push(k);
    }
    return ks.length ? rng.pick(ks) : -1;
  }

  /** Replace the soldier in a seat (or fill an empty seat) with another legal soldier. */
  function moveReplace(): boolean {
    const u = rng.pick(movable);
    const k = randomSeat(u);
    if (k < 0) return false;
    const cands = seatCands[u.idx][k];
    if (!cands.length) return false;
    const si = rng.pick(cands);
    const old = u.occ[k];
    if (si === old || inUnit(si, u)) return false;
    touch(old);
    if (old >= 0) setSeat(u.idx, k, -1);
    if (!fits(si, u, k)) return false;
    setSeat(u.idx, k, si);
    touch(si);
    return true;
  }

  /** Swap two soldiers between seats of different units. */
  function moveSwap(): boolean {
    const u1 = rng.pick(movable);
    const u2 = rng.pick(movable);
    if (u1 === u2) return false;
    const k1 = randomSeat(u1, false);
    const k2 = randomSeat(u2, false);
    if (k1 < 0 || k2 < 0) return false;
    const a = u1.occ[k1];
    const b = u2.occ[k2];
    if (a === b || inUnit(b, u1) || inUnit(a, u2)) return false;
    if (!acceptsSeat(b, u1, u1.seats[k1]) || !acceptsSeat(a, u2, u2.seats[k2])) return false;
    touch(a);
    touch(b);
    setSeat(u1.idx, k1, -1);
    setSeat(u2.idx, k2, -1);
    if (!fits(b, u1, k1)) return false;
    setSeat(u1.idx, k1, b);
    if (!fits(a, u2, k2)) return false;
    setSeat(u2.idx, k2, a);
    return true;
  }

  /** Swap whole crews between two units of the same task. */
  function moveCrewSwap(): boolean {
    const u1 = rng.pick(movable);
    const same = movable.filter((u) => u !== u1 && u.task.id === u1.task.id && u.seats.length === u1.seats.length);
    if (!same.length) return false;
    const u2 = rng.pick(same);
    const ks = u1.seats.map((_, k) => k).filter((k) => !u1.fixedSeat[k] && !u2.fixedSeat[k]);
    if (!ks.length) return false;
    const crew1 = ks.map((k) => u1.occ[k]);
    const crew2 = ks.map((k) => u2.occ[k]);
    for (const si of [...crew1, ...crew2]) touch(si);
    for (const k of ks) {
      setSeat(u1.idx, k, -1);
      setSeat(u2.idx, k, -1);
    }
    for (let i = 0; i < ks.length; i++) {
      const b = crew2[i];
      if (b >= 0) {
        if (inUnit(b, u1) || !fits(b, u1, ks[i])) return false;
        setSeat(u1.idx, ks[i], b);
      }
    }
    for (let i = 0; i < ks.length; i++) {
      const a = crew1[i];
      if (a >= 0) {
        if (inUnit(a, u2) || !fits(a, u2, ks[i])) return false;
        setSeat(u2.idx, ks[i], a);
      }
    }
    return true;
  }

  /** Hand an organic shift to another platoon: empty its seats (drivers aside) and fill them from that platoon. */
  function moveRePlatoon(): boolean {
    const u = rng.pick(organicMovable);
    const ks = u.seats
      .map((_, k) => k)
      .filter((k) => !u.fixedSeat[k] && u.seats[k].kind !== 'driver')
      .sort((a, b) => kindRank(u.seats[a].kind) - kindRank(u.seats[b].kind));
    if (!ks.length) return false;
    const current = crewPlatoons(u);
    const ps = new Set<string>();
    for (const k of ks) for (const si of seatCands[u.idx][k]) if (!current.has(platoonOf[si])) ps.add(platoonOf[si]);
    if (!ps.size) return false;
    const p = rng.pick([...ps].sort());
    for (const k of ks) {
      if (u.occ[k] < 0) continue;
      touch(u.occ[k]);
      setSeat(u.idx, k, -1);
    }
    // soldiers of p busy elsewhere may be pulled out, and their seats refilled (an ejection chain)
    const chain = new Set<number>();
    for (const k of ks) fillSeat(u, k, 2, chain, p);
    return true;
  }

  /** Fill an empty seat, ejecting the chosen soldier from conflicting units and refilling those (recursively). */
  function moveFillEmpty(): boolean {
    const withEmpty = movable.filter((u) => u.occ.some((x, k) => x < 0 && !u.fixedSeat[k]));
    if (!withEmpty.length) return false;
    const u = rng.pick(withEmpty);
    const k = randomSeat(u, true);
    return fillSeat(u, k, 3, new Set());
  }

  /** Units of soldier x that clash (overlap or rest) with unit u. */
  function conflictsOf(x: number, u: Unit): number[] {
    return [...memberUnits[x]].filter((vi) => {
      const v = units[vi];
      if (!!v.task.concurrent !== !!u.task.concurrent) return !heldAlongside(v.task, u.task) && overlaps(v.start, v.end, u.start, u.end);
      return v.end + unitRest(v, x) > u.start && u.end + unitRest(u, x) > v.start;
    });
  }

  /**
   * Try to put someone in empty seat (u, k). With depth > 0 a candidate may be pulled out of
   * up to 3 clashing units, whose seats are then refilled recursively (an ejection chain).
   * Returns false only if nothing changed; seats left empty are judged by the cost.
   */
  function fillSeat(u: Unit, k: number, depth: number, chain: Set<number>, only?: string): boolean {
    const cands = only === undefined ? seatCands[u.idx][k] : seatCands[u.idx][k].filter((si) => platoonOf[si] === only);
    if (!cands.length) return false;
    for (let t = 0; t < 6; t++) {
      const y = rng.pick(cands);
      if (chain.has(y) || inUnit(y, u)) continue;
      if (fits(y, u, k)) {
        touch(y);
        setSeat(u.idx, k, y);
        return true;
      }
    }
    if (depth <= 0) return false;
    for (let t = 0; t < 4; t++) {
      const y = rng.pick(cands);
      if (chain.has(y) || inUnit(y, u)) continue;
      const conf = conflictsOf(y, u);
      if (!conf.length || conf.length > 3) continue;
      const seats = conf.map((vi) => [units[vi], units[vi].occ.indexOf(y)] as const);
      if (seats.some(([v, j]) => j < 0 || v.fixedSeat[j])) continue;
      const mark = journal.length;
      touch(y);
      for (const [v, j] of seats) setSeat(v.idx, j, -1);
      if (!fits(y, u, k)) {
        rollback(mark);
        continue;
      }
      setSeat(u.idx, k, y);
      chain.add(y);
      for (const [v, j] of seats) fillSeat(v, j, depth - 1, chain);
      return true;
    }
    return false;
  }


  // ---------- splitting ----------
  // A seat of a splittable task that nobody can hold for the whole shift is shared by two
  // soldiers: one until a changeover time on the hour, the other from it to the end.
  const MIN_PART = 120;
  interface Split { u: Unit; k: number; cut: number; a: number; b: number }
  const splits: Split[] = [];

  function gapAround(si: number, from: number, to: number): number {
    let g = Infinity;
    for (const x of itemsOf(si)) {
      if (x.concurrent) continue;
      if (x.to <= from) g = Math.min(g, from - x.to);
      else if (x.from >= to) g = Math.min(g, x.from - to);
    }
    return g;
  }
  /** Can soldier `si` hold seat k of u during [from, to) only? */
  function fitsPart(si: number, u: Unit, k: number, from: number, to: number): boolean {
    const s = soldiers[si];
    if (!canAuto[si] || inUnit(si, u) || !acceptsSeat(si, u, u.seats[k])) return false;
    if (u.task.allowedPlatoons?.length && !u.task.allowedPlatoons.includes(s.platoonId)) return false;
    if (!platoonOk(si, u, k)) return false;
    if ((ctx.blocked.get(s.id) ?? []).some((b) => overlaps(b.from, b.to, from, to))) return false;
    const part: Shift = { ...u.shifts[0], start: from, end: to };
    const cons = ctx.constraints.get(s.id)!;
    for (const c of cons.perShift) if (c.hard && shiftBreaksConstraint(c, part, settings)) return false;
    for (const x of itemsOf(si)) {
      if (x.concurrent !== !!u.task.concurrent) {
        if (!heldAlongside(ctx.tasks.get(x.taskId)!, u.task) && overlaps(x.from, x.to, from, to)) return false;
        continue;
      }
      if (x.to <= from) {
        if (from - x.to < restBetween(si, x.restAfter, x, u.task)) return false;
      } else if (to <= x.from) {
        if (x.from - to < restBetween(si, unitRest(u, si), x, u.task)) return false;
      } else return false;
    }
    for (const c of maxPerDayCons[si]) {
      if (!c.hard || !inDateRange(c, part) || (c.taskIds?.length && !c.taskIds.includes(u.task.id))) continue;
      let count = 1;
      for (const x of itemsOf(si)) if (x.day === part.day && (!c.taskIds?.length || c.taskIds.includes(x.taskId))) count += x.shiftCount;
      if (count > (c.value ?? Infinity)) return false;
    }
    for (const c of pairCons[si]) {
      if (c.type !== 'pair_apart' || !c.hard || !inDateRange(c, part)) continue;
      const pi = sIndex.get(pairPartner(c, s.id)!);
      if (pi !== undefined && inUnit(pi, u)) return false;
    }
    return true;
  }
  /** The changeover with the most rest around it (up to the rest target), then the one nearest the middle. */
  function bestSplit(u: Unit, k: number): Omit<Split, 'u' | 'k'> | null {
    const sameP = organic[u.idx] && u.seats[k].kind !== 'driver';
    const mid = (u.start + u.end) / 2;
    let best: (Omit<Split, 'u' | 'k'> & { score: number }) | null = null;
    for (let cut = u.start + MIN_PART; cut <= u.end - MIN_PART; cut += 60) {
      const side = (from: number, to: number) =>
        seatCandsAll(u, k)
          .filter((si) => fitsPart(si, u, k, from, to))
          .map((si) => ({ si, g: Math.min(gapAround(si, from, to), target) }))
          .sort((x, y) => y.g - x.g || x.si - y.si);
      const A = side(u.start, cut);
      if (!A.length) continue;
      const B = side(cut, u.end);
      for (const a of A.slice(0, 5))
        for (const b of B.slice(0, 5)) {
          if (a.si === b.si || (sameP && platoonOf[a.si] !== platoonOf[b.si])) continue;
          const score = Math.min(a.g, b.g) * 10 - Math.abs(cut - mid) / 60;
          if (!best || score > best.score) best = { cut, a: a.si, b: b.si, score };
        }
    }
    return best && { cut: best.cut, a: best.a, b: best.b };
  }
  function seatCandsAll(u: Unit, k: number): number[] {
    const out: number[] = [];
    for (let si = 0; si < N; si++) if (acceptsSeat(si, u, u.seats[k])) out.push(si);
    return out;
  }
  function partItem(u: Unit, si: number, from: number, to: number): Item {
    return { ...unitItem(u, si), from, to, crewKey: null, hours: weightedHours(u.task, from, to, settings), shiftCount: 1 };
  }
  for (const u of units) {
    if (!u.task.splittable || u.shifts.length !== 1) continue;
    for (let k = 0; k < u.seats.length; k++) {
      if (u.occ[k] >= 0 || u.fixedSeat[k]) continue;
      const s = bestSplit(u, k);
      if (!s) continue;
      splits.push({ u, k, ...s });
      fixedItems[s.a].push(partItem(u, s.a, u.start, s.cut));
      fixedItems[s.b].push(partItem(u, s.b, s.cut, u.end));
      u.locked.add(s.a);
      u.locked.add(s.b);
      u.fixedSeat[k] = true;
      unfilledCount -= seatW[u.idx];
      refresh(s.a);
      refresh(s.b);
    }
  }

  // ---------- result ----------
  const assignments: Assignment[] = [...lockedOut];
  for (const { u, k, cut, a, b } of splits) {
    const sh = u.shifts[0];
    const role = ROLE_OF[u.seats[k].kind];
    assignments.push({ id: `${sh.id}#${soldiers[a].id}`, shiftId: sh.id, soldierId: soldiers[a].id, role, locked: false, from: sh.start, to: cut });
    assignments.push({ id: `${sh.id}#${soldiers[b].id}`, shiftId: sh.id, soldierId: soldiers[b].id, role, locked: false, from: cut, to: sh.end });
  }
  for (const u of units) {
    u.seats.forEach((seat, k) => {
      if (u.fixedSeat[k]) return;
      const si = u.occ[k];
      if (si < 0) return;
      for (const sh of u.shifts)
        assignments.push({ id: `${sh.id}#${soldiers[si].id}`, shiftId: sh.id, soldierId: soldiers[si].id, role: ROLE_OF[seat.kind], locked: false });
    });
  }

  const unfilled: UnfilledSeat[] = [];
  for (const u of units) {
    u.seats.forEach((seat, k) => {
      if (u.occ[k] >= 0 || u.fixedSeat[k]) return;
      unfilled.push({ shiftIds: u.shifts.map((s) => s.id), taskId: u.task.id, kind: seat.kind, tag: seat.tag, message: explainUnfilled(u, seat) });
    });
  }

  function explainUnfilled(u: Unit, seat: Seat): string {
    const label = `${formatRange(u.start, u.end)}, ${u.task.name}`;
    const what = seat.kind === 'commander' ? ((seat.level ?? 1) > 1 ? 'מפקד קצין/סמל' : 'מפקד') : seat.kind === 'driver' ? 'נהג' : seat.kind === 'qualification' ? seat.tag! : 'חייל';
    const plural = seat.kind === 'commander' ? 'מפקדים' : seat.kind === 'driver' ? 'נהגים' : seat.kind === 'qualification' ? `בעלי ${seat.tag}` : 'חיילים';
    let home = 0;
    let constraint = 0;
    let busy = 0;
    let rest = 0;
    let other = 0;
    let otherPlatoon = 0;
    let total = 0;
    const crew = organic[u.idx] && seat.kind !== 'driver' ? crewPlatoons(u) : new Set<string>();
    const busyTasks = new Set<string>();
    for (let si = 0; si < N; si++) {
      if (!canAuto[si] || !acceptsSeat(si, u, seat)) continue;
      const reason = staticReason[u.idx][si];
      if (reason === 4) continue; // not this platoon's turn
      total++;
      if (reason === 1) continue;
      if (reason === 2) { home++; continue; }
      if (reason === 3) { constraint++; continue; }
      if (inUnit(si, u)) { busy++; busyTasks.add(u.task.name); continue; }
      let overlap = false;
      let restHit = false;
      for (const x of itemsOf(si)) {
        if (x.concurrent !== !!u.task.concurrent && heldAlongside(ctx.tasks.get(x.taskId)!, u.task)) continue;
        if (overlaps(x.from, x.to, u.start, u.end)) {
          overlap = true;
          busyTasks.add(ctx.tasks.get(x.taskId)?.name ?? x.taskId);
        } else if (
          (x.to <= u.start && u.start - x.to < restBetween(si, x.restAfter, x, u.task)) ||
          (u.end <= x.from && x.from - u.end < restBetween(si, unitRest(u, si), x, u.task))
        )
          restHit = true;
      }
      if (overlap) busy++;
      else if (restHit) rest++;
      else if (crew.size && !crew.has(platoonOf[si])) otherPlatoon++;
      else other++;
    }
    const parts: string[] = [];
    if (home) parts.push(`${home} בבית או לא זמינים`);
    if (busy) parts.push(`${busy} משובצים במשימה אחרת (${[...busyTasks].join(', ')})`);
    if (rest) parts.push(`${rest} במנוחת חובה`);
    if (constraint) parts.push(`${constraint} חסומים באילוץ`);
    if (otherPlatoon) parts.push(`${otherPlatoon} פנויים ממחלקה אחרת (המשמרת אורגנית)`);
    if (other) parts.push(`${other} חסומים באילוץ יומי או זוגי`);
    const turn = turnPlatoon(u);
    if (turn !== undefined) {
      const tn = ctx.platoonNames.get(turn) ?? turn;
      if (total === 0) return `${label}: חסר ${what}. אין ${plural} ב${tn} (התור שלה)`;
      return `${label}: חסר ${what}. מתוך ${total} ${plural} ב${tn} (התור שלה): ${parts.join(', ') || 'אין מועמד חוקי'}`;
    }
    if (total === 0) return `${label}: חסר ${what}. אין ${plural} במחלקות שמשובצות אוטומטית`;
    return `${label}: חסר ${what}. מתוך ${total} ${plural}: ${parts.join(', ') || 'אין מועמד חוקי'}`;
  }

  const historyAssignments = input.assignments.filter((a) => !periodIds.has(a.shiftId));
  const notes = [...turnNotes(), ...crewNotes(), ...splitNotes(), ...platoonNotes(), ...overtimeNotes()];

  /** A rotation turn passed on: the platoon whose turn it was had no full crew on base. */
  function turnNotes(): ScheduleNote[] {
    const out: ScheduleNote[] = [];
    for (const [key, t] of turns) {
      const [taskId, day] = key.split('|');
      const task = ctx.tasks.get(taskId)!;
      const name = (p: string) => ctx.platoonNames.get(p) ?? p;
      if (t.chosen === null) out.push({ day, text: `${task.name}: תורה של ${name(t.expected)}, ואף מחלקה בסבב לא יכולה להעלות צוות מלא` });
      else if (t.chosen !== t.expected) out.push({ day, text: `${task.name}: תורה של ${name(t.expected)}, אבל אין לה צוות מלא פנוי, ולכן ${name(t.chosen)} עולה` });
    }
    return out;
  }

  /** A same-crew task staffed shift by shift. */
  function crewNotes(): ScheduleNote[] {
    return crewSplits.map((g) => {
      const task = ctx.tasks.get(g[0].taskId)!;
      return { day: g[0].day, text: `${formatRange(g[0].start, g[g.length - 1].end)}, ${task.name}: אין צוות אחד שיכול להחזיק את כל היום, ולכן צוות לכל משמרת` };
    });
  }

  /** A shift nobody could hold whole, split between two soldiers. */
  function splitNotes(): ScheduleNote[] {
    const name = (si: number) => `${soldiers[si].firstName} ${soldiers[si].lastName}`;
    return splits.map(({ u, cut, a, b }) => ({
      day: u.shifts[0].day,
      text: `${formatRange(u.start, u.end)}, ${u.task.name}: אין מי שיחזיק את כל המשמרת, ולכן ${name(a)} עד ${clockOf(cut)} ואז ${name(b)}`,
    }));
  }

  /** "מחלקה X לא יכלה לתפוס, ולכן Y": an organic task moved to another platoon because the one before could not hold it. */
  function platoonNotes(): ScheduleNote[] {
    const out: ScheduleNote[] = [];
    const majority = (ps: string[]) => {
      const c = new Map<string, number>();
      for (const p of ps) c.set(p, (c.get(p) ?? 0) + 1);
      return [...c].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
    };
    // who held each organic task, shift by shift: history first, then this schedule
    const held = new Map<string, Array<{ start: number; platoon: string; u?: Unit }>>();
    const add = (taskId: string, start: number, platoon: string | null, u?: Unit) => {
      if (!platoon) return;
      const l = held.get(taskId) ?? [];
      l.push({ start, platoon, u });
      held.set(taskId, l);
    };
    const histByShift = new Map<string, string[]>();
    for (const a of input.assignments) {
      if (periodIds.has(a.shiftId) || a.role === 'driver') continue;
      const p = ctx.soldiers.get(a.soldierId)?.platoonId;
      if (p) histByShift.set(a.shiftId, [...(histByShift.get(a.shiftId) ?? []), p]);
    }
    for (const [id, ps] of histByShift) {
      const sh = ctx.shifts.get(id);
      const task = sh && ctx.tasks.get(sh.taskId);
      if (sh && task && isOrganic(task) && !task.platoonRotation?.length) add(task.id, sh.start, majority(ps));
    }
    for (const u of units) {
      if (!organic[u.idx] || turnPlatoon(u) !== undefined) continue;
      const ps: string[] = [];
      u.seats.forEach((seat, k) => {
        if (seat.kind !== 'driver' && u.occ[k] >= 0) ps.push(platoonOf[u.occ[k]]);
      });
      for (const x of u.locked) if (!u.occ.includes(x) && !soldiers[x].isDriver) ps.push(platoonOf[x]);
      add(u.task.id, u.start, majority(ps), u);
    }
    const name = (p: string) => ctx.platoonNames.get(p) ?? p;
    for (const [, list] of held) {
      list.sort((a, b) => a.start - b.start);
      for (let i = 1; i < list.length; i++) {
        const { u, platoon: y } = list[i];
        const x = list[i - 1].platoon;
        if (!u || x === y) continue;
        const need = u.seats.filter((seat) => seat.kind !== 'driver').length;
        const lvl = minCommanderLevel(u.task);
        let free = 0;
        let commanders = 0;
        for (let si = 0; si < N; si++) {
          if (platoonOf[si] !== x || !elig[u.idx][si] || !(inUnit(si, u) || fits(si, u, -1))) continue;
          free++;
          if (soldiers[si].commanderLevel >= lvl) commanders++;
        }
        if (free >= need && commanders >= u.task.requiredCommanders) continue;
        const why = free >= need ? 'אין לה מפקד פנוי' : `יש לה ${free} פנויים מתוך ${need}`;
        out.push({ day: u.shifts[0].day, text: `${formatRange(u.start, u.end)}, ${u.task.name}: ${name(x)} לא יכלה לתפוס (${why}), ולכן ${name(y)} תופסת` });
      }
    }
    return out;
  }

  /** Soldiers over the daily limit, to be made up for the next day. */
  function overtimeNotes(): ScheduleNote[] {
    if (dailyLimit <= 0) return [];
    const out: ScheduleNote[] = [];
    for (let si = 0; si < N; si++) {
      const perDay = hoursPerDay(itemsOf(si));
      for (const d of period.days) {
        const h = perDay.get(d) ?? 0;
        if (h <= dailyLimit + 1e-9) continue;
        const hh = Number.isInteger(h) ? String(h) : h.toFixed(1);
        out.push({ day: d, text: `${soldiers[si].firstName} ${soldiers[si].lastName}: ${hh} שעות ב-${d.slice(8, 10)}/${d.slice(5, 7)} (מעל ${dailyLimit}). לפצות ביום שאחרי` });
      }
    }
    return out;
  }

  const violations = validate(input, allShifts, [...historyAssignments, ...assignments], { period });

  const mg = globalMinGap();
  const score: Score = {
    total: cost(),
    minRestMin: Number.isFinite(mg) ? mg : null,
    restShortfall: round2(sumShort),
    fairnessStd: round2(fairnessStd()),
    softBroken: sumSoft,
    preLeaveBroken: sumPre,
    changes: sumChanges,
    repeats: round2(sumVariety),
    overtime: round2(sumOver),
    unfilled: unfilled.length,
  };
  // a day's crew wasn't found after all: try once more with those blocks staffed shift by shift
  const retry = units.filter((u) => u.shifts.length > 1 && u.occ.some((x, k) => x < 0 && !u.fixedSeat[k])).map((u) => u.crewKey!);
  if (retry.length && !options.splitCrewBlocks) {
    const other = solve(input, { ...options, splitCrewBlocks: retry, timeLimitMs: Math.max(500, timeLimit - (Date.now() - started)) });
    if (emptyHours(other.unfilled) < emptyHours(unfilled)) return { ...other, stats: { ...other.stats, elapsedMs: Date.now() - started } };
  }
  function emptyHours(list: UnfilledSeat[]): number {
    let h = 0;
    for (const x of list) for (const id of x.shiftIds) {
      const sh = ctx.shifts.get(id);
      if (sh) h += (sh.end - sh.start) / 60;
    }
    return h;
  }

  return {
    assignments,
    shifts: periodShifts,
    score,
    violations,
    unfilled,
    notes,
    stats: { iterations, elapsedMs: Date.now() - started },
  };
}

function dedupe(shifts: Shift[]): Shift[] {
  const m = new Map<string, Shift>();
  for (const s of shifts) if (!m.has(s.id)) m.set(s.id, s);
  return [...m.values()];
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

export type { Soldier };
