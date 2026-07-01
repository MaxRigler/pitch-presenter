import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient, DECKS_BUCKET } from '@/lib/supabase';

export const runtime = 'nodejs';

// POST /api/decks/download-url { path }
// Mints a short-lived signed download URL (1 hour) for the private object.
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
    const { data, error } = await supabase.storage
      .from(DECKS_BUCKET)
      .createSignedUrl(path, 60 * 60); // 1 hour

    if (error || !data) {
      return NextResponse.json(
        { error: error?.message || 'Could not create download URL' },
        { status: 500 }
      );
    }

    return NextResponse.json({ url: data.signedUrl });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
