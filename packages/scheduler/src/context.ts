import { blockedIntervals, constraintAppliesTo, preLeaveWindows, type BlockedInterval, type PreLeaveWindow } from './rules';
import type { Constraint, SchedulingData, Settings, Shift, Soldier, Task } from './types';

export interface SoldierConstraints {
  perShift: Constraint[];
  maxPerDay: Constraint[];
  minRest: Constraint[];
  pairs: Constraint[];
}

/** Lookup tables shared by the validator and the solver. */
export interface Context {
  settings: Settings;
  soldiers: Map<string, Soldier>;
  tasks: Map<string, Task>;
  shifts: Map<string, Shift>;
  blocked: Map<string, BlockedInterval[]>;
  preLeave: Map<string, PreLeaveWindow[]>;
  constraints: Map<string, SoldierConstraints>;
  platoonAuto: Map<string, boolean>;
  platoonNames: Map<string, string>;
}

export function buildContext(data: SchedulingData, shifts: Shift[]): Context {
  const soldiers = new Map(data.soldiers.map((s) => [s.id, s]));
  const constraints = new Map<string, SoldierConstraints>();
  for (const s of data.soldiers) constraints.set(s.id, { perShift: [], maxPerDay: [], minRest: [], pairs: [] });
  for (const c of data.constraints) {
    for (const s of data.soldiers) {
      const isPartner = (c.type === 'pair_apart' || c.type === 'pair_together') && c.otherSoldierId === s.id;
      if (!constraintAppliesTo(c, s) && !isPartner) continue;
      const bucket = constraints.get(s.id)!;
      switch (c.type) {
        case 'cannot_task':
        case 'cannot_time':
        case 'only_task':
        case 'no_night':
          bucket.perShift.push(c);
          break;
        case 'max_shifts_per_day':
          bucket.maxPerDay.push(c);
          break;
        case 'min_rest':
          bucket.minRest.push(c);
          break;
        case 'pair_apart':
        case 'pair_together':
          if (c.otherSoldierId) bucket.pairs.push(c);
          break;
        default:
          break; // 'custom' constraints are informational only
      }
    }
  }
  return {
    settings: data.settings,
    soldiers,
    tasks: new Map(data.tasks.map((t) => [t.id, t])),
    shifts: new Map(shifts.map((s) => [s.id, s])),
    blocked: blockedIntervals(data.availability, data.settings),
    preLeave: preLeaveWindows(data.availability, data.settings),
    constraints,
    platoonAuto: new Map(data.platoons.map((p) => [p.id, p.autoAssign ?? p.countInAvailability])),
    platoonNames: new Map(data.platoons.map((p) => [p.id, p.name])),
  };
}

/** The partner of a pair constraint as seen from soldier `id`. */
export function pairPartner(c: Constraint, id: string): string | undefined {
  if (c.soldierId === id) return c.otherSoldierId;
  if (c.otherSoldierId === id) return c.soldierId;
  return undefined;
}

/** Hard minimum rest from the soldier's own min_rest constraints. */
export function soldierHardMinRest(ctx: Context, soldierId: string): number {
  const list = ctx.constraints.get(soldierId)?.minRest ?? [];
  return list.filter((c) => c.hard).reduce((m, c) => Math.max(m, c.value ?? 0), 0);
}
