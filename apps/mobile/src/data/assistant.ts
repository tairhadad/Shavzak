import { noBackend, type AssistantBackend, type AssistantReply } from '@shavzak/scheduler';

/**
 * Where assistant requests go. Until the server exists (stage 5: Supabase Edge Function that holds
 * the API key and calls Claude with ASSISTANT_TOOLS) there is no backend; the key never ships in the app.
 */
export const assistantBackend: AssistantBackend = noBackend;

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
