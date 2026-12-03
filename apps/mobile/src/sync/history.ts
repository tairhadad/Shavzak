import type { AssistantMessage } from '@shavzak/scheduler';

const MAX_MESSAGES = 19;
const MAX_TEXT = 2000;

/**
 * The server accepts a conversation that alternates user/assistant, starts and ends with the user,
 * and is short. The chat on screen can break that (an error between two requests, empty replies),
 * so this folds it into that shape.
 */
export function normalizeHistory(messages: AssistantMessage[]): AssistantMessage[] {
  const out: AssistantMessage[] = [];
  for (const m of messages) {
    const text = m.text.trim();
    if (!text) continue;
    const last = out[out.length - 1];
    if (last?.role === m.role) last.text = `${last.text}\n${text}`;
    else out.push({ role: m.role, text });
  }
  while (out.length && out[out.length - 1].role !== 'user') out.pop();
  let tail = out.slice(-MAX_MESSAGES);
  while (tail.length && tail[0].role !== 'user') tail = tail.slice(1);
  return tail.map((m) => ({ role: m.role, text: m.text.length > MAX_TEXT ? m.text.slice(-MAX_TEXT) : m.text }));
}
