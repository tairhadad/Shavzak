/**
 * The assistant's tools. The model never schedules: it turns a Hebrew request into one of these
 * structured calls, the app validates it (zod), resolves names to ids and asks the user to confirm.
 *
 * ASSISTANT_TOOLS is what the server passes to the Claude API (`tools`), so the app and the server
 * share one definition. Names (soldiers, tasks, platoons) are sent as written; the app matches them.
 */
import { z } from 'zod';
import { CONSTRAINT_TYPES } from './prompt';

export { CONSTRAINT_TYPES };

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:mm');
const name = z.string().trim().min(1).max(80);


export const addConstraintInput = z.object({
  type: z.enum(CONSTRAINT_TYPES),
  soldier: name.optional(),
  other_soldier: name.optional(),
  platoon: name.optional(),
  min_commander_level: z.number().int().min(1).max(2).optional(),
  tasks: z.array(name).max(20).optional(),
  date_from: date.optional(),
  date_to: date.optional(),
  /** the user said it holds every day until cancelled */
  every_day: z.boolean().optional(),
  time_from: clock.optional(),
  time_to: clock.optional(),
  /** max_shifts_per_day: count; min_rest: hours */
  value: z.number().positive().max(48).optional(),
  hard: z.boolean().default(true),
  description: z.string().max(300).optional(),
});

export const setAvailabilityInput = z.object({
  soldiers: z.array(name).max(80).optional(),
  platoon: name.optional(),
  kind: z.enum(['home', 'leave', 'sick', 'course', 'other']).default('home'),
  leave_date: date,
  leave_time: clock.optional(),
  return_date: date,
  return_time: clock.optional(),
  note: z.string().max(200).optional(),
});

const taskFields = {
  shift_duration_hours: z.number().positive().max(48).optional(),
  first_shift_start: clock.optional(),
  required_soldiers: z.number().int().min(1).max(50).optional(),
  required_commanders: z.number().int().min(0).max(20).optional(),
  min_commander_level: z.number().int().min(1).max(2).optional(),
  required_drivers: z.number().int().min(0).max(20).optional(),
  rest_after_hours: z.number().min(0).max(48).optional(),
  active_from: clock.optional(),
  active_to: clock.optional(),
  show_in_print: z.boolean().optional(),
};

export const updateTaskInput = z.object({
  task: name,
  new_name: name.optional(),
  disabled: z.boolean().optional(),
  ...taskFields,
});

export const createTaskInput = z.object({
  name,
  ...taskFields,
  shift_duration_hours: z.number().positive().max(48),
  first_shift_start: clock,
  required_soldiers: z.number().int().min(1).max(50),
});

export const swapAssignmentsInput = z.object({
  soldier_a: name,
  soldier_b: name,
  /** a shift of soldier_a (or of soldier_b) that covers this moment */
  date,
  time: clock,
  task: name.optional(),
  /** soldier_b's own shift, when both shifts are exchanged */
  date_b: date.optional(),
  time_b: clock.optional(),
});

export const answerQuestionInput = z.object({
  kind: z.enum(['least_rest', 'free_at', 'soldier_schedule', 'text']),
  text: z.string().max(1000).optional(),
  soldier: name.optional(),
  date: date.optional(),
  time: clock.optional(),
  date_from: date.optional(),
  date_to: date.optional(),
});

export const askClarificationInput = z.object({
  question: z.string().min(1).max(300),
  options: z.array(z.string().min(1).max(80)).max(6).optional(),
});

export const TOOL_INPUTS = {
  add_constraint: addConstraintInput,
  set_availability: setAvailabilityInput,
  update_task: updateTaskInput,
  create_task: createTaskInput,
  swap_assignments: swapAssignmentsInput,
  answer_question: answerQuestionInput,
  ask_clarification: askClarificationInput,
} as const;

export type ToolName = keyof typeof TOOL_INPUTS;
export type ToolInput<N extends ToolName> = z.infer<(typeof TOOL_INPUTS)[N]>;
export type ToolCall = { [N in ToolName]: { name: N; input: ToolInput<N> } }[ToolName];

/** Validate one raw tool call from the model. */
export function parseToolCall(raw: { name: string; input: unknown }): { ok: true; call: ToolCall } | { ok: false; error: string } {
  if (!(raw.name in TOOL_INPUTS)) return { ok: false, error: `כלי לא מוכר: ${raw.name}` };
  const res = TOOL_INPUTS[raw.name as ToolName].safeParse(raw.input);
  if (!res.success) return { ok: false, error: res.error.issues.map((i) => `${i.path.join('.') || raw.name}: ${i.message}`).join('; ') };
  return { ok: true, call: { name: raw.name, input: res.data } as ToolCall };
}

export { ASSISTANT_TOOLS } from './prompt';
