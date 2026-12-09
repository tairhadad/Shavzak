import { describe, expect, it } from 'vitest';
import {
  ASSISTANT_TOOLS,
  TOOL_INPUTS,
  at,
  buildAssistantContext,
  describeConstraint,
  generateShifts,
  interpretReply,
  matchPlatoon,
  matchSoldier,
  matchTask,
  normalizeHe,
  parseToolCall,
  publicationPeriod,
  solve,
  systemPrompt,
  validate,
  withDefaults,
  type Constraint,
  type ResolveData,
  type Resolution,
} from '../src';
import { realData } from './helpers';

const NOW = at('2026-12-02', '20:00'); // Wednesday evening

function world(): ResolveData {
  const imp = realData();
  return { ...imp, settings: withDefaults(imp.settings), shifts: [], assignments: [], availability: [] };
}

function run(data: ResolveData, name: string, input: unknown): Resolution {
  const [r] = interpretReply({ toolCalls: [{ name, input }] }, data, NOW);
  return r;
}

const name = (data: ResolveData, id?: string) => {
  const s = data.soldiers.find((x) => x.id === id);
  return s ? `${s.firstName} ${s.lastName}` : undefined;
};

describe('name matching', () => {
  const d = world();
  it('normalizes quotes, dots and final letters', () => {
    expect(normalizeHe('ש.ג.')).toBe('שג');
    expect(normalizeHe('תורן מפל״ג')).toBe('תורנ מפלג');
    expect(normalizeHe("גורביץ'")).toBe('גורביצ');
  });

  it('finds soldiers by full name, first name, last name, initial and typo', () => {
    const one = (q: string) => {
      const m = matchSoldier(q, d.soldiers);
      return m.kind === 'one' ? `${m.item.firstName} ${m.item.lastName}` : m.kind;
    };
    expect(one('דניאל כץ')).toBe('דניאל כץ');
    expect(one('כץ')).toBe('דניאל כץ');
    expect(one('דניאל כ')).toBe('דניאל כץ');
    expect(one('שגיא')).toBe('שגיא מארק');
    expect(one('שגיא מרק')).toBe('שגיא מארק'); // typo
    expect(one('דוד')).toBe('דוד דינצ\'י'); // not דויד
    expect(one('דניאל')).toBe('many');
    expect(one('משה רבנו')).toBe('none');
  });

  it('finds tasks and platoons as people write them', () => {
    const t = (q: string) => {
      const m = matchTask(q, d.tasks);
      return m.kind === 'one' ? m.item.name : m.kind;
    };
    expect(t('שג')).toBe('ש.ג.');
    expect(t('תורן מפלג')).toBe('תורן מפל״ג');
    expect(t('מטבח')).toBe('תורן מטבח');
    expect(t('כרמל')).toBe('many');
    const p = (q: string) => {
      const m = matchPlatoon(q, d.platoons);
      return m.kind === 'one' ? m.item.name : m.kind;
    };
    expect(p('מחלקה 5')).toBe('מ-5');
    expect(p('מ5')).toBe('מ-5');
    expect(p('9')).toBe('מ-9');
    expect(p('מפלג')).toBe('מפלג');
  });
});

describe('spec examples', () => {
  it('"... לא יכול לעלות ש.ג. בין 2 ל-6" without a date asks "כל יום או רק מחר?"', () => {
    const d = world();
    const r = run(d, 'add_constraint', { type: 'cannot_task', soldier: 'שמעיה', tasks: ['ש.ג.'], time_from: '02:00', time_to: '06:00' });
    expect(r).toEqual({ kind: 'clarify', question: 'כל יום או רק מחר?', options: ['כל יום, עד ביטול', 'רק מחר'] });
  });

  it('...and with a date becomes a hard cannot_task constraint', () => {
    const d = world();
    const r = run(d, 'add_constraint', { type: 'cannot_task', soldier: 'שמעיה', tasks: ['ש.ג.'], time_from: '02:00', time_to: '06:00', date_from: '2026-12-03' });
    expect(r.kind).toBe('action');
    if (r.kind !== 'action' || r.action.kind !== 'add_constraint') return;
    const c = r.action.constraint;
    expect(name(d, c.soldierId)).toBe('שמעיה יוסף');
    expect(c).toMatchObject({ type: 'cannot_task', hard: true, timeWindow: { from: '02:00', to: '06:00' }, dateRange: { from: '2026-12-03', to: '2026-12-03' } });
    expect(r.summary).toBe('להוסיף אילוץ: שמעיה יוסף לא בש.ג. ב-03/12 בין 02:00 ל-06:00 (חובה).');
  });

  it('asks which Daniel', () => {
    const r = run(world(), 'add_constraint', { type: 'no_night', soldier: 'דניאל', every_day: true });
    expect(r.kind).toBe('clarify');
    if (r.kind === 'clarify') expect(r.options).toEqual(expect.arrayContaining(['דניאל כץ', "דניאל פרג'י", 'דניאל גרניצה']));
  });

  it('"דניאל כץ יוצא הביתה בחמישי וחוזר בראשון" uses the default hours', () => {
    const d = world();
    const r = run(d, 'set_availability', { soldiers: ['דניאל כץ'], leave_date: '2026-12-03', return_date: '2026-12-06' });
    expect(r.kind).toBe('action');
    if (r.kind !== 'action' || r.action.kind !== 'set_availability') return;
    expect(r.action.items).toEqual([
      { soldierId: expect.any(String), from: at('2026-12-03', d.settings.leaveTime), to: at('2026-12-06', d.settings.returnTime), kind: 'home', note: undefined },
    ]);
    expect(r.summary).toBe(`לסמן בבית: דניאל כץ, מחמישי 03/12 ${d.settings.leaveTime} עד ראשון 06/12 ${d.settings.returnTime}.`);
  });

  it('"מחלקה 5 בבית משישי עד ראשון" marks every active soldier of מ-5', () => {
    const d = world();
    const r = run(d, 'set_availability', { platoon: 'מחלקה 5', leave_date: '2026-12-04', return_date: '2026-12-06' });
    if (r.kind !== 'action' || r.action.kind !== 'set_availability') throw new Error(JSON.stringify(r));
    const p5 = d.platoons.find((p) => p.name === 'מ-5')!.id;
    expect(r.action.items).toHaveLength(d.soldiers.filter((s) => s.active && s.platoonId === p5).length);
    expect(r.summary).toContain('כל מ-5');
  });

  it('"אל תשים את שגיא ונעם באותה משמרת" is pair_apart', () => {
    const d = world();
    const r = run(d, 'add_constraint', { type: 'pair_apart', soldier: 'שגיא', other_soldier: 'נעם', every_day: true });
    if (r.kind !== 'action' || r.action.kind !== 'add_constraint') throw new Error(JSON.stringify(r));
    expect([name(d, r.action.constraint.soldierId), name(d, r.action.constraint.otherSoldierId)]).toEqual(['שגיא מארק', 'נעם ציפר']);
    expect(r.summary).toBe('להוסיף אילוץ: שגיא מארק ונעם ציפר לא באותה משמרת, כל יום עד ביטול (חובה).');
  });

  it('"מפקדים לא עושים תורן מטבח" is a group constraint on level ≥ 1', () => {
    const d = world();
    const r = run(d, 'add_constraint', { type: 'cannot_task', min_commander_level: 1, tasks: ['תורן מטבח'], every_day: true });
    if (r.kind !== 'action' || r.action.kind !== 'add_constraint') throw new Error(JSON.stringify(r));
    expect(r.action.constraint).toMatchObject({ minCommanderLevel: 1 });
    expect(r.action.constraint.soldierId).toBeUndefined();
    expect(r.summary).toBe('להוסיף אילוץ: מפקדים לא בתורן מטבח, כל יום עד ביטול (חובה).');
  });

  it('"עמדה מערבית היא משמרות של 3 שעות עם 2 חיילים" updates the task', () => {
    const d = world();
    const r = run(d, 'update_task', { task: 'עמדה מערבית', shift_duration_hours: 3, required_soldiers: 2 });
    if (r.kind !== 'action' || r.action.kind !== 'update_task') throw new Error(JSON.stringify(r));
    expect(r.action.patch).toEqual({ shiftDurationMin: 180, requiredSoldiers: 2 });
    expect(r.summary).toContain('לעדכן את עמדה מערבית: משמרות של 3 שעות, 2 חיילים');
  });

  it('creates a task and refuses a duplicate name', () => {
    const d = world();
    const ok = run(d, 'create_task', { name: 'עמדה מזרחית', shift_duration_hours: 4, first_shift_start: '06:00', required_soldiers: 1 });
    expect(ok.kind).toBe('action');
    const dup = run(d, 'create_task', { name: 'ש.ג.', shift_duration_hours: 4, first_shift_start: '06:00', required_soldiers: 1 });
    expect(dup).toEqual({ kind: 'error', message: 'כבר יש משימה בשם "ש.ג.".' });
  });

  it('"תחליף בין X ל-Y במשמרת של מחר ב-22:00" finds the assignment', () => {
    const d = world();
    const period = publicationPeriod('2026-12-03', d.settings);
    d.shifts = generateShifts(d.tasks, period.from, period.to, d.settings);
    d.assignments = solve({ ...d, constraints: [], period, assignments: [] }, { seed: 1, maxIterations: 30_000, timeLimitMs: 60_000 }).assignments;
    const shiftOf = new Map(d.shifts.map((s) => [s.id, s]));
    const night = d.assignments.find((a) => shiftOf.get(a.shiftId)!.start === at('2026-12-03', '22:00'))!;
    const a = d.soldiers.find((s) => s.id === night.soldierId)!;
    // b: someone of a's platoon with no shift at all at 22:00 (none starting then, none running through it), so only a's assignment matches
    const t22 = at('2026-12-03', '22:00');
    const busy = new Set(d.assignments.filter((x) => shiftOf.get(x.shiftId)!.start <= t22 && t22 < shiftOf.get(x.shiftId)!.end).map((x) => x.soldierId));
    const b = d.soldiers.find((s) => s.active && !busy.has(s.id) && s.platoonId === a.platoonId)!;
    const r = run(d, 'swap_assignments', { soldier_a: `${b.firstName} ${b.lastName}`, soldier_b: `${a.firstName} ${a.lastName}`, date: '2026-12-03', time: '22:00' });
    if (r.kind !== 'action' || r.action.kind !== 'swap') throw new Error(JSON.stringify(r));
    // a was found even though the model named b first
    expect(r.action).toEqual({ kind: 'swap', aId: night.id, replaceWith: b.id });
    expect(r.summary).toContain(`${b.firstName} ${b.lastName} ייכנס במקום ${a.firstName} ${a.lastName}`);
  });

  it('answers "מי פנוי ב-10:00?" and "מי נח הכי מעט?" from the data, without changes', () => {
    const d = world();
    const period = publicationPeriod('2026-12-03', d.settings);
    d.shifts = generateShifts(d.tasks, period.from, period.to, d.settings);
    d.assignments = solve({ ...d, constraints: [], period, assignments: [] }, { seed: 1, maxIterations: 30_000, timeLimitMs: 60_000 }).assignments;
    const free = run(d, 'answer_question', { kind: 'free_at', date: '2026-12-03', time: '10:00' });
    expect(free.kind).toBe('answer');
    if (free.kind === 'answer') expect(free.text).toMatch(/^פנויים ב-03\/12 10:00 \(\d+\):/);
    const rest = run(d, 'answer_question', { kind: 'least_rest', date_from: '2026-12-03', date_to: '2026-12-03' });
    if (rest.kind !== 'answer') throw new Error(JSON.stringify(rest));
    expect(rest.text.split('\n')).toHaveLength(6);
  });
});

describe('validation of model output', () => {
  it('rejects unknown tools and bad values instead of acting on them', () => {
    const d = world();
    expect(run(d, 'delete_everything', {})).toEqual({ kind: 'error', message: 'התשובה מהעוזר לא תקינה (כלי לא מוכר: delete_everything).' });
    const bad = run(d, 'set_availability', { soldiers: ['דניאל כץ'], leave_date: '3/12', return_date: '2026-12-06' });
    expect(bad.kind).toBe('error');
    const back = run(d, 'set_availability', { soldiers: ['דניאל כץ'], leave_date: '2026-12-06', return_date: '2026-12-03' });
    expect(back).toEqual({ kind: 'error', message: 'החזרה חייבת להיות אחרי היציאה.' });
    expect(parseToolCall({ name: 'add_constraint', input: { type: 'nap_time' } }).ok).toBe(false);
  });

  it('JSON schemas and zod schemas describe the same tools and required fields', () => {
    expect(ASSISTANT_TOOLS.map((t) => t.name).sort()).toEqual(Object.keys(TOOL_INPUTS).sort());
    for (const t of ASSISTANT_TOOLS) {
      const shape = TOOL_INPUTS[t.name].shape as Record<string, { isOptional(): boolean }>;
      expect(Object.keys(t.input_schema.properties).sort()).toEqual(Object.keys(shape).sort());
      const required = Object.keys(shape).filter((k) => !shape[k].isOptional() && !(k === 'hard' || k === 'kind' && t.name === 'set_availability'));
      expect([...t.input_schema.required].sort()).toEqual(required.sort());
    }
  });

  it('a free-text reply without tools becomes an answer', () => {
    expect(interpretReply({ text: 'שלום', toolCalls: [] }, world(), NOW)).toEqual([{ kind: 'answer', text: 'שלום' }]);
  });
});

describe('context and prompt', () => {
  it('sends only names, platoons and task names', () => {
    const d = world();
    const ctx = buildAssistantContext(d, NOW, ['2026-12-03']);
    expect(ctx.now).toEqual({ date: '2026-12-02', time: '20:00', weekday: 'רביעי' });
    expect(Object.keys(ctx.soldiers[0]).sort()).toEqual(['commander', 'id', 'name', 'platoon']);
    expect(ctx.soldiers).toHaveLength(d.soldiers.filter((s) => s.active).length);
    const prompt = systemPrompt(ctx);
    expect(prompt).toContain('עכשיו: רביעי 2026-12-02 20:00.');
    expect(prompt).toContain('שגיא מארק | מ-1');
  });
});

describe('describeConstraint', () => {
  const d = world();
  const base = { id: 'c', hard: true, source: 'manual' } as const;
  const soldierId = d.soldiers.find((s) => s.firstName === 'שמעיה')!.id;
  const sg = d.tasks.find((t) => t.name === 'ש.ג.')!.id;
  const cases: Array<[Partial<Constraint>, string]> = [
    [{ type: 'cannot_task', soldierId, taskIds: [sg], dateRange: { from: '2026-12-03', to: '2026-12-03' }, timeWindow: { from: '02:00', to: '06:00' } }, 'שמעיה יוסף לא בש.ג. ב-03/12 בין 02:00 ל-06:00'],
    [{ type: 'cannot_time', soldierId, timeWindow: { from: '22:00', to: '06:00' } }, 'שמעיה יוסף לא משובץ בין 22:00 ל-06:00'],
    [{ type: 'max_shifts_per_day', platoonId: d.platoons[1].id, value: 2 }, 'חיילי מ-5 לכל היותר 2 משמרות ביום'],
    [{ type: 'no_night', minCommanderLevel: 2 }, 'קצינים בלי משמרות לילה (22:00-06:00)'],
    [{ type: 'min_rest', soldierId, value: 480, dateRange: { from: '2026-12-03', to: '2026-12-05' } }, 'שמעיה יוסף: לפחות 8 שעות מנוחה בין משמרות מ-03/12 עד 05/12'],
    [{ type: 'only_task', soldierId, taskIds: [sg] }, 'שמעיה יוסף רק בש.ג.'],
  ];
  it.each(cases)('%j', (c, text) => {
    expect(describeConstraint({ ...base, ...c } as Constraint, d)).toBe(text);
  });
});

describe('end to end: an approved AI constraint is honoured by the solver', () => {
  it('commanders never get תורן מטבח', () => {
    const d = world();
    const r = run(d, 'add_constraint', { type: 'cannot_task', min_commander_level: 1, tasks: ['תורן מטבח'], every_day: true });
    if (r.kind !== 'action' || r.action.kind !== 'add_constraint') throw new Error('no action');
    const constraints: Constraint[] = [{ ...r.action.constraint, id: 'ai1', source: 'ai', originalText: 'מפקדים לא עושים תורן מטבח' }];
    const period = publicationPeriod('2026-12-03', d.settings);
    const shifts = generateShifts(d.tasks, period.from, period.to, d.settings);
    const res = solve({ ...d, constraints, period, shifts, assignments: [] }, { seed: 3, timeLimitMs: 1500 });
    const kitchen = new Set(shifts.filter((s) => d.tasks.find((t) => t.id === s.taskId)!.name === 'תורן מטבח').map((s) => s.id));
    const levels = res.assignments.filter((a) => kitchen.has(a.shiftId)).map((a) => d.soldiers.find((s) => s.id === a.soldierId)!.commanderLevel);
    expect(levels.length).toBeGreaterThan(0);
    expect(levels.every((l) => l === 0)).toBe(true);
    expect(validate({ ...d, constraints }, shifts, res.assignments, { period }).filter((v) => v.code === 'CONSTRAINT_BROKEN')).toEqual([]);
  });
});
