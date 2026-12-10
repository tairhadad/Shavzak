/**
 * Domain types for the scheduler.
 *
 * Time: every instant is a `Minute` — wall-clock minutes since 1970-01-01 00:00,
 * computed as if the local time were UTC. This keeps arithmetic free of time zones
 * and DST (the base works on local wall-clock time only). See time.ts.
 */

export type Minute = number;
/** "HH:mm" */
export type ClockTime = string;
/** "YYYY-MM-DD" */
export type DateStr = string;

export interface Platoon {
  id: string;
  name: string;
  /** hex background colour used in the printed schedule */
  color?: string;
  /** counted in the "who is free" view */
  countInAvailability: boolean;
  /**
   * May the solver auto-assign soldiers of this platoon?
   * Defaults to `countInAvailability` (HQ platoons such as מפלג/חמל/חפק are manual-only).
   */
  autoAssign?: boolean;
}

export type CommanderLevel = 0 | 1 | 2;

export interface Soldier {
  id: string;
  firstName: string;
  lastName: string;
  platoonId: string;
  /** 0 = fighter, 1 = commander, 2 = officer */
  commanderLevel: CommanderLevel;
  isDriver: boolean;
  /** busy with driving tasks: never auto-assigned (manual assignment only) until switched off */
  reservedForDriving?: boolean;
  qualifications: string[];
  active: boolean;
  phone?: string;
}

export interface TimeWindow {
  from: ClockTime;
  to: ClockTime;
}

export interface QualificationRequirement {
  tag: string;
  count: number;
  /** only for shifts that start inside this window (may cross midnight), e.g. a medic at night */
  window?: TimeWindow;
}

export interface Task {
  id: string;
  name: string;
  color?: string;
  shiftDurationMin: number;
  firstShiftStart: ClockTime;
  /** Task active only in part of the day (may cross midnight). */
  activeWindow?: TimeWindow;
  /** 0 = Sunday … 6 = Saturday, by the shift's schedule day. Empty/undefined = every day. */
  activeDays?: number[];
  /** exact number of soldiers, commanders included */
  requiredSoldiers: number;
  requiredCommanders: number;
  /** minimum level that counts as a commander for this task (default 1) */
  minCommanderLevel?: 1 | 2;
  /** of requiredCommanders, how many must be קצין/סמל (level 2) */
  seniorCommanders?: number;
  /**
   * Platoons that take the task in turn, one per schedule day, in this order (e.g. כרמל רכוב:
   * מ-1 → מ-5 → מ-9). The turn continues from the platoon that held it last; a platoon without a
   * full crew on base passes its turn to the next one.
   */
  platoonRotation?: string[];
  requiredDrivers: number;
  requiredQualifications?: QualificationRequirement[];
  /** minimal rest after a shift; default Settings.defaultMinRestMin */
  restAfterMin?: number;
  showInPrint: boolean;
  /** empty/undefined = all platoons */
  allowedPlatoons?: string[];
  /**
   * By default a shift is organic: everyone in it except drivers comes from one platoon.
   * true = soldiers of different platoons may share a shift.
   */
  mixedPlatoons?: boolean;
  /** same crew for every shift of the task in one schedule day; no rest between them */
  sameCrewAllDay?: boolean;
  /** 1 = normal, 1.5 = hard; used for load fairness */
  difficultyWeight: number;
  /** light task: no minimum rest between it and another light task (the soldier's own rest constraint still holds) */
  light?: boolean;
  /** its hours don't count toward the daily limit (no overtime note, no make-up) */
  noDailyLimit?: boolean;
  /**
   * When nobody can hold a whole shift, the solver may split a seat between two soldiers,
   * one until a changeover time and one after it.
   */
  splittable?: boolean;
  /**
   * Held alongside other tasks inside the post (e.g. ק מוצב): it doesn't block the soldier from a
   * task that is not concurrent and not outsidePost, and needs no rest around it. Two concurrent
   * tasks still can't overlap.
   */
  concurrent?: boolean;
  /**
   * No rest needed before or after it (כרמל מוצב: sleeping on call): a soldier may go up to it right
   * after any task, even inside a long rest, and its hours count as rest for the rest balance.
   */
  noRestAround?: boolean;
  /** done outside the post (patrol, vehicle): can't be held together with a concurrent task */
  outsidePost?: boolean;
  /**
   * A seat may stay empty with approval ("חסר באישור"): when there aren't enough soldiers, the
   * other tasks are filled first.
   */
  canBeShort?: boolean;
  order: number;
  /** temporarily disabled (no shifts generated) */
  disabled?: boolean;
}

export interface Shift {
  id: string;
  taskId: string;
  start: Minute;
  end: Minute;
  /** schedule day the shift belongs to (days start at Settings.dayStart) */
  day: DateStr;
  /**
   * the rest of a shift that began before this schedule (כרמל רכוב 14:00-14:00 after a day entered
   * shift by shift): held by the crew that was on it, not by today's turn
   */
  carryOver?: boolean;
}

export type AvailabilityKind = 'home' | 'leave' | 'sick' | 'course' | 'other';

export interface Availability {
  id: string;
  soldierId: string;
  from: Minute;
  to: Minute;
  kind: AvailabilityKind;
  note?: string;
}

export type ConstraintType =
  | 'cannot_task'
  | 'cannot_time'
  | 'only_task'
  | 'max_shifts_per_day'
  | 'no_night'
  | 'pair_together'
  | 'pair_apart'
  | 'min_rest'
  | 'custom';

export interface Constraint {
  id: string;
  /** soldier the constraint applies to; if omitted it applies to a group (platoon / level / everyone) */
  soldierId?: string;
  platoonId?: string;
  /** group selector: applies to soldiers whose commanderLevel >= this */
  minCommanderLevel?: number;
  type: ConstraintType;
  taskIds?: string[];
  dateRange?: { from: DateStr; to: DateStr };
  timeWindow?: TimeWindow;
  value?: number;
  otherSoldierId?: string;
  hard: boolean;
  source: 'manual' | 'ai';
  originalText?: string;
}

export type Role = 'commander' | 'driver' | 'soldier';

export interface Assignment {
  id: string;
  shiftId: string;
  soldierId: string;
  role: Role;
  locked: boolean;
  note?: string;
  /** partial coverage inside the shift ("עד 18:00 ואז ...") */
  from?: Minute;
  to?: Minute;
}

export interface Settings {
  dayStart: ClockTime;
  displaySlotMin: number;
  availabilityCountTaskId?: string;
  leaveTime: ClockTime;
  returnTime: ClockTime;
  earliestShiftAfterReturn: ClockTime;
  preLeaveSleepWindow: TimeWindow;
  /** days (0-6) published together as one schedule, e.g. [5, 6] = Friday+Saturday */
  weekendCombinedDays: number[];
  /** hard minimum rest when a task has no restAfterMin */
  defaultMinRestMin: number;
  /** soft rest target used by the objective */
  targetRestMin: number;
  /**
   * Hours a soldier should work at most in one schedule day (minutes; 0 = no limit). More is allowed
   * when there is no choice, is written in the notes, and is made up for with fewer hours the next day.
   */
  dailyLimitMin: number;
  /** night window for load weighting and `no_night` constraints */
  nightWindow: TimeWindow;
  /** multiplier of task difficulty for minutes inside the night window */
  nightWeight: number;
  weights: ObjectiveWeights;
}

export interface ObjectiveWeights {
  /** per hour of the shortest rest gap (maximised) */
  minRest: number;
  /** per (target - gap)² in hours² */
  restShortfall: number;
  /** per unit of standard deviation of weighted hours per day on base */
  fairness: number;
  /** per broken soft constraint */
  softConstraint: number;
  /** per shift breaking the quiet night before leaving home */
  preLeaveRest: number;
  /** per changed assignment vs the previously published schedule */
  continuity: number;
  /**
   * per repeat of a task the soldier did in the last days (yesterday counts 1, the day before 0.5, ...),
   * so soldiers rotate between posts. A task the soldier is fixed to (only_task) is exempt.
   */
  variety: number;
  /** per hour over the daily limit (the next day's limit is lowered by yesterday's extra hours) */
  overtime: number;
  /** per unfilled seat (keeps partial solutions as full as possible) */
  unfilled: number;
  /** night balance: per unit of (recent nights + nights now)² − (recent nights)² */
  nights: number;
}

export interface Period {
  from: Minute;
  to: Minute;
  /** schedule days covered */
  days: DateStr[];
}

export type Severity = 'error' | 'warning' | 'info';

export type ViolationCode =
  | 'UNDERSTAFFED'
  | 'OVERSTAFFED'
  | 'NO_COMMANDER'
  | 'NO_DRIVER'
  | 'NO_QUALIFICATION'
  | 'DOUBLE_BOOKED'
  | 'UNAVAILABLE'
  | 'CONSTRAINT_BROKEN'
  | 'REST_TOO_SHORT'
  | 'PRE_LEAVE_REST'
  | 'SOFT_PREF_BROKEN'
  | 'MIXED_PLATOONS';

export interface Violation {
  code: ViolationCode;
  severity: Severity;
  message: string;
  shiftIds: string[];
  soldierIds: string[];
  constraintId?: string;
}

export interface SchedulingData {
  platoons: Platoon[];
  soldiers: Soldier[];
  tasks: Task[];
  availability: Availability[];
  constraints: Constraint[];
  settings: Settings;
}

export interface SolveInput extends SchedulingData {
  period: Period;
  /**
   * All shifts the assignments refer to: the period's shifts and history shifts.
   * If omitted, shifts are generated for the period (history assignments then need `historyShifts`).
   */
  shifts?: Shift[];
  /** shifts of earlier (already published) schedules, used for rest and fairness */
  historyShifts?: Shift[];
  /**
   * Existing assignments: history (before the period), locked ones in the period (kept as is),
   * and unlocked ones in the period (the previously published version, for continuity).
   */
  assignments: Assignment[];
}

export interface SolveOptions {
  seed?: number;
  /** safety cap on wall-clock time; default 5000 */
  timeLimitMs?: number;
  /** local-search iterations; with a fixed seed the result is deterministic if this limit is reached first */
  maxIterations?: number;
  /** same-crew blocks ("taskId|day") to staff shift by shift; set by the solver itself when a day's crew can't be found */
  splitCrewBlocks?: string[];
}

export interface UnfilledSeat {
  shiftIds: string[];
  taskId: string;
  kind: SeatKind;
  tag?: string;
  message: string;
}

export type SeatKind = 'commander' | 'driver' | 'qualification' | 'general';

export interface Score {
  total: number;
  minRestMin: number | null;
  restShortfall: number;
  fairnessStd: number;
  softBroken: number;
  preLeaveBroken: number;
  changes: number;
  /** weighted repeats of recent tasks (see ObjectiveWeights.variety) */
  repeats: number;
  /** hours over the daily limit (see Settings.dailyLimitMin) */
  overtime: number;
  unfilled: number;
}

export interface ScheduleNote {
  /** schedule day the note belongs to */
  day: DateStr;
  text: string;
}

export interface SolveResult {
  /** all assignments of the period (locked + new); history is not repeated */
  assignments: Assignment[];
  shifts: Shift[];
  score: Score;
  violations: Violation[];
  unfilled: UnfilledSeat[];
  /** explanations for the printed schedule, e.g. a task held by another platoon because its usual one could not */
  notes: ScheduleNote[];
  stats: { iterations: number; elapsedMs: number };
}
