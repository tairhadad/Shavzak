import type {
  Assignment,
  Availability,
  Constraint,
  Period,
  Platoon,
  ScheduleNote,
  Settings,
  Shift,
  Soldier,
  Task,
} from '@shavzak/scheduler';

export type ScheduleStatus = 'draft' | 'published';

/** One publication period (a day, or Friday+Saturday) and its assignments. */
export interface ScheduleRecord {
  key: string;
  period: Period;
  /** snapshot of the shifts the assignments refer to */
  shifts: Shift[];
  assignments: Assignment[];
  status: ScheduleStatus;
  version: number;
  updatedAt: number;
  publishedAt?: number;
  /** messages for seats the solver could not fill */
  unfilled: string[];
  /** solver notes for the printed schedule (a platoon that could not hold a task, long days to make up for) */
  notes?: ScheduleNote[];
}

export interface AppData {
  platoons: Platoon[];
  soldiers: Soldier[];
  tasks: Task[];
  availability: Availability[];
  constraints: Constraint[];
  settings: Settings;
  schedules: Record<string, ScheduleRecord>;
}

export function periodKey(period: Pick<Period, 'days'>): string {
  return period.days.join('+');
}
