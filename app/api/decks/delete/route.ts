import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient, DECKS_BUCKET } from '@/lib/supabase';

export const runtime = 'nodejs';

// POST /api/decks/delete { path }
export async function POST(req: NextRequest) {
  try {
    let path = '';
    try {
      const body = await req.json();
      path = typeof body?.path === 'string' ? body.path : '';
    } catch {
      path = '';
    }

    if (!path || !path.startsWith('decks/') || !path.toLowerCase().endsWith('.pdf')) {
      return NextResponse.json({ error: 'Invalid deck path' }, { status: 400 });
    }

    const supabase = getServiceClient();
    const { error } = await supabase.storage.from(DECKS_BUCKET).remove([path]);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
