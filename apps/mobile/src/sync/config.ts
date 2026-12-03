/**
 * Server settings come from apps/mobile/.env (gitignored), see docs/SUPABASE.md:
 *   EXPO_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
 *   EXPO_PUBLIC_SUPABASE_ANON_KEY=<publishable/anon key>
 * The anon key is public by design (RLS protects the data). The service-role key and the
 * Anthropic key must never be put here.
 * Without them the app works on this device only, exactly as before.
 */
export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
export const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

export const cloudConfigured = /^https:\/\/[^\s/]+$/.test(SUPABASE_URL) && SUPABASE_ANON_KEY.length > 20;
