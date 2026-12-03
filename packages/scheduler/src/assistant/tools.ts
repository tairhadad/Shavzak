/**
 * The assistant's tools. The model never schedules: it turns a Hebrew request into one of these
 * structured calls, the app validates it (zod), resolves names to ids and asks the user to confirm.
 *
 * ASSISTANT_TOOLS is what the server passes to the Claude API (`tools`), so the app and the server
 * share one definition. Names (soldiers, tasks, platoons) are sent as written; the app matches them.
 */
import { z } from 'zod';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:mm');
const name = z.string().trim().min(1).max(80);

export const CONSTRAINT_TYPES = [
  'cannot_task',
  'cannot_time',
  'only_task',
  'max_shifts_per_day',
  'no_night',
  'pair_together',
  'pair_apart',
  'min_rest',
  'custom',
] as const;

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

// ---------- JSON Schema for the Claude API ----------

const S = {
  str: (description: string) => ({ type: 'string', description }),
  date: (description: string) => ({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description }),
  clock: (description: string) => ({ type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', description }),
  int: (description: string, minimum = 0) => ({ type: 'integer', minimum, description }),
  num: (description: string) => ({ type: 'number', exclusiveMinimum: 0, description }),
  bool: (description: string) => ({ type: 'boolean', description }),
  names: (description: string) => ({ type: 'array', items: { type: 'string' }, description }),
};

const TASK_PROPS = {
  shift_duration_hours: S.num('אורך משמרת בשעות'),
  first_shift_start: S.clock('שעת תחילת המשמרת הראשונה ביום'),
  required_soldiers: S.int('מספר החיילים במשמרת, כולל מפקדים', 1),
  required_commanders: S.int('כמה מהם מפקדים'),
  min_commander_level: S.int('רמת מפקד מינימלית: 1 מפקד, 2 קצין', 1),
  required_drivers: S.int('מספר נהגים'),
  rest_after_hours: S.num('מנוחת חובה אחרי משמרת, בשעות'),
  active_from: S.clock('המשימה פעילה רק מהשעה'),
  active_to: S.clock('המשימה פעילה רק עד השעה'),
  show_in_print: S.bool('להציג ב-PDF'),
};

export const ASSISTANT_TOOLS = [
  {
    name: 'add_constraint',
    description:
      'הוספת אילוץ לשיבוץ. לחייל (soldier) או לקבוצה (platoon ו/או min_commander_level). אם הבקשה מגבילה שעות או משימה ולא נאמר תאריך, אל תנחש: השתמש ב-ask_clarification ("כל יום או רק מחר?"). every_day=true רק אם המשתמש אמר שזה לכל יום.',
    input_schema: {
      type: 'object',
      properties: {
        type: {
          type: 'string',
          enum: [...CONSTRAINT_TYPES],
          description:
            'cannot_task: לא במשימות האלה (אפשר עם שעות). cannot_time: לא משובץ בשעות האלה. only_task: רק במשימות האלה. max_shifts_per_day: value = מספר. no_night: בלי לילות. pair_together / pair_apart: עם other_soldier. min_rest: value = שעות. custom: כל דבר אחר (description).',
        },
        soldier: S.str('שם החייל כפי שנכתב'),
        other_soldier: S.str('החייל השני באילוץ זוג'),
        platoon: S.str('שם מחלקה, למשל "מ-5"'),
        min_commander_level: S.int('האילוץ חל על מפקדים מהרמה הזאת ומעלה: 1 מפקדים, 2 קצינים', 1),
        tasks: S.names('שמות משימות'),
        date_from: S.date('תאריך התחלה (יום שבצ"ק)'),
        date_to: S.date('תאריך סיום, כולל'),
        every_day: S.bool('המשתמש אמר במפורש שזה לכל יום עד ביטול'),
        time_from: S.clock('משעה'),
        time_to: S.clock('עד שעה'),
        value: S.num('מספר משמרות (max_shifts_per_day) או שעות (min_rest)'),
        hard: S.bool('true = חובה (ברירת מחדל), false = העדפה'),
        description: S.str('תיאור קצר לאילוץ custom'),
      },
      required: ['type'],
      additionalProperties: false,
    },
  },
  {
    name: 'set_availability',
    description:
      'יציאה הביתה או אי-זמינות לחייל אחד או יותר (soldiers) או לכל מחלקה (platoon). אם לא נאמרו שעות, השאר leave_time/return_time ריקים והאפליקציה תשתמש בברירות המחדל.',
    input_schema: {
      type: 'object',
      properties: {
        soldiers: S.names('שמות החיילים'),
        platoon: S.str('שם מחלקה, כשכל המחלקה יוצאת'),
        kind: { type: 'string', enum: ['home', 'leave', 'sick', 'course', 'other'], description: 'home בבית, sick גימלים, course קורס, other לא זמין' },
        leave_date: S.date('יום היציאה'),
        leave_time: S.clock('שעת היציאה'),
        return_date: S.date('יום החזרה'),
        return_time: S.clock('שעת החזרה'),
        note: S.str('הערה'),
      },
      required: ['leave_date', 'return_date'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_task',
    description: 'שינוי משימה קיימת. שדות שלא נאמרו נשארים כמו שהם. השינוי חל על שבצ"קים שישובצו מעכשיו; שבצ"ק שפורסם לא משתנה.',
    input_schema: {
      type: 'object',
      properties: { task: S.str('שם המשימה הקיימת'), new_name: S.str('שם חדש'), disabled: S.bool('להשבית את המשימה'), ...TASK_PROPS },
      required: ['task'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_task',
    description: 'משימה חדשה.',
    input_schema: {
      type: 'object',
      properties: { name: S.str('שם המשימה'), ...TASK_PROPS },
      required: ['name', 'shift_duration_hours', 'first_shift_start', 'required_soldiers'],
      additionalProperties: false,
    },
  },
  {
    name: 'swap_assignments',
    description:
      'החלפה בין שני חיילים. date+time הם רגע בתוך המשמרת של אחד מהם. אם לכל אחד יש משמרת והם מתחלפים, date_b+time_b הם רגע במשמרת השנייה. אחרת השני פשוט נכנס במקום הראשון.',
    input_schema: {
      type: 'object',
      properties: {
        soldier_a: S.str('חייל ראשון'),
        soldier_b: S.str('חייל שני'),
        date: S.date('יום המשמרת'),
        time: S.clock('שעה בתוך המשמרת'),
        task: S.str('שם המשימה, אם נאמר'),
        date_b: S.date('יום המשמרת של החייל השני'),
        time_b: S.clock('שעה בתוך המשמרת של החייל השני'),
      },
      required: ['soldier_a', 'soldier_b', 'date', 'time'],
      additionalProperties: false,
    },
  },
  {
    name: 'answer_question',
    description:
      'שאלה בלי שינוי. least_rest: מי נח הכי מעט (date_from/date_to). free_at: מי פנוי ב-date+time. soldier_schedule: המשמרות של soldier. text: תשובה חופשית ב-text (רק אם אפשר לענות מההקשר שנשלח).',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['least_rest', 'free_at', 'soldier_schedule', 'text'] },
        text: S.str('תשובה חופשית'),
        soldier: S.str('שם חייל'),
        date: S.date('תאריך'),
        time: S.clock('שעה'),
        date_from: S.date('מתאריך'),
        date_to: S.date('עד תאריך'),
      },
      required: ['kind'],
      additionalProperties: false,
    },
  },
  {
    name: 'ask_clarification',
    description: 'שאלת הבהרה כשחסר מידע או שיש כמה אפשרויות (למשל שני חיילים בשם דניאל). options = תשובות קצרות לבחירה.',
    input_schema: {
      type: 'object',
      properties: { question: S.str('השאלה בעברית'), options: S.names('תשובות אפשריות') },
      required: ['question'],
      additionalProperties: false,
    },
  },
] as const;
