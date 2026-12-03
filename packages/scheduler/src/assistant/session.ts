/**
 * What the app sends to the assistant backend and how it handles the reply.
 * The backend (stage 5: a Supabase Edge Function holding the API key) calls Claude with
 * `systemPrompt(context)` and `ASSISTANT_TOOLS`, and returns the raw tool calls.
 */
import { clockOf, dateOf, dayOfWeek } from '../time';
import type { Minute, Platoon, Soldier, Task } from '../types';
import { HE_DAYS, resolveToolCall, type ResolveData, type Resolution } from './resolve';
import { systemPrompt, type AssistantContext } from './prompt';
import { parseToolCall } from './tools';

export { systemPrompt, type AssistantContext };

export interface AssistantMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface AssistantRequest {
  messages: AssistantMessage[];
  context: AssistantContext;
}

export interface AssistantReply {
  /** free text from the model, if any */
  text?: string;
  toolCalls: Array<{ name: string; input: unknown }>;
}

export interface AssistantBackend {
  /** false until a server is configured (stage 5) */
  readonly available: boolean;
  send(request: AssistantRequest): Promise<AssistantReply>;
}

export class AssistantUnavailableError extends Error {
  constructor() {
    super('עוזר ה-AI דורש חיבור לשרת, שיתווסף בשלב הבא (סנכרון והתחברות).');
  }
}

/** Placeholder until the server exists: the API key must never live in the app. */
export const noBackend: AssistantBackend = {
  available: false,
  send: () => Promise.reject(new AssistantUnavailableError()),
};

export function buildAssistantContext(
  data: { soldiers: Soldier[]; platoons: Platoon[]; tasks: Task[] },
  now: Minute,
  scheduleDays: string[] = [],
): AssistantContext {
  const platoonName = new Map(data.platoons.map((p) => [p.id, p.name]));
  const today = dateOf(now);
  return {
    now: { date: today, time: clockOf(now), weekday: HE_DAYS[dayOfWeek(today)] },
    soldiers: data.soldiers
      .filter((s) => s.active)
      .map((s) => ({ id: s.id, name: `${s.firstName} ${s.lastName}`.trim(), platoon: platoonName.get(s.platoonId) ?? '', commander: s.commanderLevel > 0 })),
    platoons: data.platoons.map((p) => p.name),
    tasks: data.tasks.filter((t) => !t.disabled).map((t) => ({ id: t.id, name: t.name })),
    scheduleDays: [...scheduleDays].sort(),
  };
}

/** Validate and resolve every tool call in a reply. Invalid calls become errors, never actions. */
export function interpretReply(reply: AssistantReply, data: ResolveData, now: Minute): Resolution[] {
  const out: Resolution[] = [];
  for (const raw of reply.toolCalls) {
    const parsed = parseToolCall(raw);
    out.push(parsed.ok ? resolveToolCall(parsed.call, data, now) : { kind: 'error', message: `התשובה מהעוזר לא תקינה (${parsed.error}).` });
  }
  if (!out.length && reply.text) out.push({ kind: 'answer', text: reply.text });
  return out;
}
