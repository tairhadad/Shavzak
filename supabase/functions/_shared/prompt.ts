// GENERATED from packages/scheduler/src/assistant/prompt.ts by `npm run sync:shared`. Do not edit.
/**
 * The part of the assistant the server needs: the system prompt and the tool definitions.
 * Dependency-free on purpose: scripts/sync-shared.mjs copies this file to
 * supabase/functions/_shared/prompt.ts, so the Edge Function sends exactly what the app validates.
 * Edit it here, then run `npm run sync:shared` (a test fails while the copy is stale).
 */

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

/** Only names and ids: no locations or operational details leave the phone. */
export interface AssistantContext {
  now: { date: string; time: string; weekday: string };
  soldiers: Array<{ id: string; name: string; platoon: string; commander: boolean }>;
  platoons: string[];
  tasks: Array<{ id: string; name: string }>;
  /** days that already have a schedule, for "tomorrow's shift" style requests */
  scheduleDays: string[];
}

export function systemPrompt(ctx: AssistantContext): string {
  return [
    'אתה עוזר לניהול שבצ"ק (שיבוץ חיילים למשמרות) בפלוגה. אתה לא משבץ בעצמך: אתה מתרגם בקשה בעברית לקריאה לכלי אחד או יותר, והמשתמש מאשר לפני שמשהו משתנה.',
    'כללים:',
    '- תמיד השתמש בכלים. לשאלות השתמש ב-answer_question, ולמידע חסר ב-ask_clarification. אל תמציא שמות, משימות או תאריכים.',
    '- כתוב שמות של חיילים ומשימות בדיוק כמו ברשימות למטה כשאפשר. אם שם מתאים לכמה חיילים, שאל לאיזה מהם הכוונה.',
    '- תאריכים בפורמט YYYY-MM-DD ושעות HH:mm. "מחר", "חמישי" וכו\' מחושבים מהתאריך הנוכחי. יום שבצ"ק מתחיל ב-06:00, כך ש-02:00 בלילה שייך ליום הקודם.',
    '- "בין 2 ל-6" בהקשר של משמרות לילה פירושו 02:00-06:00.',
    '- אם אילוץ מגביל שעות או משימה ולא נאמר תאריך, שאל "כל יום או רק מחר?".',
    '- ענה בעברית, קצר.',
    '',
    `עכשיו: ${ctx.now.weekday} ${ctx.now.date} ${ctx.now.time}.`,
    `מחלקות: ${ctx.platoons.join(', ')}.`,
    `משימות: ${ctx.tasks.map((t) => t.name).join(', ')}.`,
    `ימים עם שבצ"ק: ${ctx.scheduleDays.join(', ') || 'אין'}.`,
    'חיילים (שם | מחלקה | מפקד):',
    ...ctx.soldiers.map((s) => `${s.name} | ${s.platoon}${s.commander ? ' | מפקד' : ''}`),
  ].join('\n');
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
  min_commander_level: S.int('רמת מפקד מינימלית: 1 מפקד, 2 קצין או סמל', 1),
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

// ---------- reading a past schedule (PDF or image) ----------

/** Names only, so the model can spell them the way the app has them. */
export interface ScheduleReadContext {
  tasks: string[];
  soldiers: Array<{ name: string; platoon: string }>;
}

export const SCHEDULE_READER_TOOL_NAME = 'record_schedule';

export function scheduleReaderPrompt(ctx: ScheduleReadContext): string {
  return `אתה קורא שבצ״ק (טבלת שיבוץ של פלוגה) מתוך PDF או תמונה, ומחזיר אותו בדיוק כפי שהוא כתוב, דרך הכלי ${SCHEDULE_READER_TOOL_NAME}.
תמיד קרא לכלי הזה פעם אחת בדיוק, עם כל הטבלה, גם אם חלק ממנה לא קריא (את מה שלא קריא השמט). אל תענה בטקסט.

מבנה הטבלה: כותרת עם יום ותאריך (למשל ״חמישי 03/12/2026״). כל משימה היא שורה; מעליה שורת שעות (למשל 06:00-14:00 או 22:00-02:00), ומתחת לכל שעה התא עם השמות של מי ששובץ.

קובץ יכול להכיל כמה ימים, למשל שישי ושבת זה לצד זה (לרוחב, כל יום בחצי עם כותרת משלו) או זה מתחת לזה. כל כותרת עם תאריך פותחת יום נפרד: כל המשמרות שמתחת לכותרת שלו (או בעמודות שלו) שייכות אליו. החזר כל יום כפריט נפרד ב-days, לפי סדר התאריכים. אל תאחד שני ימים לאחד, ואל תכפיל משמרות של יום אחד ליום אחר.

כללים:
- תאריך: מהכותרת של אותו יום, בפורמט YYYY-MM-DD. אם אין כותרת עם תאריך, null.
- כל תא שעות הוא משמרת נפרדת עם from ו-to כפי שכתובים. תא של יממה (06:00-06:00) הוא משמרת אחת. אם כתוב בתא ״מ 10:00״ או ״עד 18:00״, השתמש בשעה הזו.
- כל שם בתא הוא חייל. סיומת המחלקה (״מ-9״, ״מ9-״, ״מ-1״) לא חלק מהשם: שים אותה ב-platoon בצורה ״מ-9״.
- הערה בסוגריים ליד שם (למשל ״(נהג)״) נכנסת ל-note.
- תא ריק, ״--״ או ״חסר באישור״ הם לא חיילים: אל תכניס אותם ל-people. ספור ״חסר באישור״ ב-missing.
- שם שנחתך בין שורות בתא (למשל ״אוריאל״ ובשורה הבאה ״שורקי מ9-״) הוא שם אחד.
- כתוב שמות של משימות וחיילים כמו ברשימות למטה כשזה ברור שזה אותו אחד. אל תמציא שמות ואל תשלים משמרות שלא מופיעות.

משימות ביחידה: ${ctx.tasks.join(', ')}

חיילים ביחידה (שם, מחלקה):
${ctx.soldiers.map((s) => `${s.name} (${s.platoon})`).join('\n')}`;
}

const DAY_TASKS = {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            task: S.str('שם המשימה כפי שכתוב בשורה'),
            shifts: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  from: S.clock('שעת התחלה'),
                  to: S.clock('שעת סיום'),
                  people: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: { name: S.str('שם החייל בלי המחלקה'), platoon: S.str('המחלקה, למשל מ-9'), note: S.str('הערה, למשל נהג') },
                      required: ['name'],
                      additionalProperties: false,
                    },
                  },
                  missing: S.int('כמה ״חסר באישור״ יש בתא'),
                },
                required: ['from', 'to', 'people'],
                additionalProperties: false,
              },
            },
          },
          required: ['task', 'shifts'],
          additionalProperties: false,
        },
} as const;

export const SCHEDULE_READER_TOOL = {
  name: SCHEDULE_READER_TOOL_NAME,
  description: 'השבצ״ק שנקרא מהקובץ: לכל יום בקובץ תאריך, ולכל משימה המשמרות ומי שובץ בהן.',
  input_schema: {
    type: 'object',
    properties: {
      days: {
        type: 'array',
        description: 'יום אחד לכל כותרת עם תאריך בקובץ (למשל שישי ושבת = שני ימים), לפי סדר התאריכים',
        items: {
          type: 'object',
          properties: {
            date: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'התאריך מהכותרת של היום, או null' },
            tasks: DAY_TASKS,
          },
          required: ['date', 'tasks'],
          additionalProperties: false,
        },
      },
    },
    required: ['days'],
    additionalProperties: false,
  },
} as const;
