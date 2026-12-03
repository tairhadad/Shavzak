import type { AssistantBackend, AssistantReply } from '@shavzak/scheduler';
import { cloudAssistant } from '@/sync';

/**
 * Where assistant requests go: the ai-assistant Edge Function, which holds the API key (the key never
 * ships in the app). Available once the device is signed in to a unit.
 */
export const assistantBackend: AssistantBackend = cloudAssistant;

/**
 * Development builds only: "/tool <name> <json>" feeds a tool call straight to the confirm flow,
 * so cards and approvals can be tested before the server is connected.
 */
export function devToolCall(text: string): AssistantReply | null {
  if (typeof __DEV__ === 'undefined' || !__DEV__) return null;
  const m = /^\/tool\s+(\w+)\s+([\s\S]+)$/.exec(text.trim());
  if (!m) return null;
  try {
    return { toolCalls: [{ name: m[1], input: JSON.parse(m[2]) }] };
  } catch {
    return { text: 'JSON לא תקין', toolCalls: [] };
  }
}
