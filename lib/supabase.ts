import { createClient, SupabaseClient } from '@supabase/supabase-js';

// Server-only Supabase client using the service role key. This bypasses RLS and
// must NEVER be imported into a client component. Every module that uses it is an
// API route (server runtime).

export const DECKS_BUCKET = 'pitch-decks';

let cached: SupabaseClient | null = null;

export function getServiceClient(): SupabaseClient {
  if (cached) return cached;

  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    throw new Error(
      'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables.'
    );
  }

  cached = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cached;
}
