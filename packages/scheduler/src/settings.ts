import type { ObjectiveWeights, Settings } from './types';

export const DEFAULT_WEIGHTS: ObjectiveWeights = {
  minRest: 10_000,
  restShortfall: 10,
  fairness: 200,
  softConstraint: 2_000,
  preLeaveRest: 20_000,
  continuity: 50,
  variety: 40,
  overtime: 100,
  nights: 60,
  unfilled: 10_000_000,
};

export const DEFAULT_SETTINGS: Settings = {
  dayStart: '06:00',
  displaySlotMin: 240,
  leaveTime: '11:00',
  returnTime: '11:00',
  earliestShiftAfterReturn: '14:00',
  preLeaveSleepWindow: { from: '02:00', to: '06:00' },
  weekendCombinedDays: [5, 6],
  defaultMinRestMin: 240,
  targetRestMin: 480,
  dailyLimitMin: 480,
  nightWindow: { from: '22:00', to: '06:00' },
  nightWeight: 1.5,
  weights: DEFAULT_WEIGHTS,
};

export function withDefaults(partial: Partial<Settings> = {}): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...partial,
    weights: { ...DEFAULT_WEIGHTS, ...(partial.weights ?? {}) },
  };
}
