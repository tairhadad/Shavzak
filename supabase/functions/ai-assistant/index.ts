/**
 * ai-assistant: turns a Hebrew request into tool calls, or reads a past schedule from a PDF/picture
 * (kind: "read_schedule"). The app validates and resolves what comes back and the user confirms before
 * anything changes. This function only translates; it never touches the docs.
 *
 * Secrets (set with `supabase secrets set`, never in the app or git):
 *   ANTHROPIC_API_KEY
 * Provided by Supabase automatically: SUPABASE_URL (and SUPABASE_ANON_KEY on projects with legacy keys).
 */
import Anthropic from 'npm:@anthropic-ai/sdk@1.16.0';
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { ASSISTANT_TOOLS, SCHEDULE_READER_TOOL, SCHEDULE_READER_TOOL_NAME, scheduleReaderPrompt, systemPrompt, type AssistantContext } from '../_shared/prompt.ts';
import { checkReadSchedule, checkRequest, type AssistantCallBody, type ReadScheduleBody } from '../_shared/request.ts';

// Sonnet 5.5: strong enough to turn a Hebrew request into a tool call, at about half the cost of Opus.
const MODEL = 'claude-sonnet-5-5';
const DAILY_LIMIT = Number(Deno.env.get('AI_DAILY_LIMIT') ?? '300'); // per unit
const GLOBAL_DAILY_LIMIT = Number(Deno.env.get('AI_GLOBAL_DAILY_LIMIT') ?? '1000'); // whole project


const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
const fail = (status: number, message: string) => json(status, { error: message });

/** The picked file as a content block: PDFs as documents, pictures as images. */
function fileBlock(file: ReadScheduleBody['file']): Anthropic.Beta.BetaContentBlockParam {
  if (file.mediaType === 'application/pdf') return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.data } };
  return { type: 'image', source: { type: 'base64', media_type: file.mediaType, data: file.data } };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fail(405, 'POST only');

  const auth = req.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) return fail(401, 'נדרשת התחברות.');

  let body: AssistantCallBody | ReadScheduleBody;
  try {
    const raw = await req.json();
    const checked = raw?.kind === 'read_schedule' ? checkReadSchedule(raw) : checkRequest(raw);
    if (!checked.ok) return fail(400, checked.error);
    body = checked.body;
  } catch {
    return fail(400, 'בקשה לא תקינה.');
  }

  // The caller's own token: RLS and the membership check run as them. The public key is the legacy
  // anon key when Supabase still provides it, else the publishable key the app sent (public by design;
  // access is decided by the user's token above, not by this key).
  const publicKey = Deno.env.get('SUPABASE_ANON_KEY') || req.headers.get('apikey');
  if (!publicKey) return fail(401, 'נדרשת התחברות.');
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, publicKey, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  const { data: user, error: userError } = await supabase.auth.getUser();
  if (userError || !user.user) return fail(401, 'נדרשת התחברות.');

  const { data: allowed, error: quotaError } = await supabase.rpc('ai_take_quota', { p_unit: body.unitId, p_daily_limit: DAILY_LIMIT, p_global_limit: GLOBAL_DAILY_LIMIT });
  if (quotaError) return fail(403, 'אין הרשאה ליחידה הזו.');
  if (!allowed) return fail(429, 'הגעתם למכסת הבקשות היומית לעוזר. אפשר להמשיך מחר.');

  // Created per request so a missing key gives a clear error instead of a function that fails to boot.
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) {
    console.error('ANTHROPIC_API_KEY is not set');
    return fail(500, 'העוזר לא מוגדר כראוי בשרת (חסר מפתח AI).');
  }
  const anthropic = new Anthropic({ apiKey });

  try {
    const common: Pick<Anthropic.Beta.MessageCreateParamsNonStreaming, 'model' | 'max_tokens' | 'betas' | 'fallbacks'> = {
      model: MODEL,
      max_tokens: 16000,
      // If a safety classifier declines, the API retries on a fallback model inside the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    };
    const response =
      'kind' in body
        ? await anthropic.beta.messages.create({
            ...common,
            // Reading a dense table of names needs more care than translating one request.
            output_config: { effort: 'medium' },
            system: scheduleReaderPrompt(body.context),
            tools: [SCHEDULE_READER_TOOL as unknown as Anthropic.Beta.BetaTool],
            // Sonnet 5.5 rejects a forced tool_choice (400), so the call is asked for in the prompt and the
            // app checks that it came back.
            tool_choice: { type: 'auto' },
            messages: [{ role: 'user', content: [fileBlock(body.file), { type: 'text', text: `קרא את השבצ״ק שבקובץ והחזר אותו בקריאה אחת לכלי ${SCHEDULE_READER_TOOL_NAME}.` }] }],
          })
        : await anthropic.beta.messages.create({
            ...common,
            // Translating one request into a tool call is light work; low effort keeps replies fast.
            output_config: { effort: 'low' },
            system: systemPrompt(body.context as AssistantContext),
            tools: ASSISTANT_TOOLS as unknown as Anthropic.Beta.BetaTool[],
            tool_choice: { type: 'auto' },
            messages: body.messages.map((m) => ({ role: m.role, content: m.text })),
          });

    if (response.stop_reason === 'refusal') {
      return json(200, { text: 'לא ניתן לעבד את הבקשה הזו. נסו לנסח אותה אחרת.', toolCalls: [] });
    }
    const text = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    const toolCalls = response.content
      .filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')
      .map((b) => ({ name: b.name, input: b.input }));
    return json(200, { text: text || undefined, toolCalls });
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) return fail(429, 'העוזר עמוס כרגע. נסו שוב בעוד דקה.');
    if (error instanceof Anthropic.AuthenticationError) {
      console.error('Anthropic key rejected');
      return fail(500, 'העוזר לא מוגדר כראוי בשרת.');
    }
    if (error instanceof Anthropic.APIError) {
      console.error('Anthropic API error', error.status, error.message);
      return fail(502, 'העוזר לא זמין כרגע. נסו שוב.');
    }
    console.error('ai-assistant failed', error);
    return fail(500, 'שגיאה בשרת.');
  }
});
