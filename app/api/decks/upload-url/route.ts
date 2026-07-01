import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient, DECKS_BUCKET } from '@/lib/supabase';
import { buildDeckPath } from '@/lib/decks';

export const runtime = 'nodejs';

// POST /api/decks/upload-url { name }
// Mints a Supabase signed upload URL so the client can PUT the PDF directly to
// Supabase (bypassing Vercel's ~4.5MB request body limit).
export async function POST(req: NextRequest) {
  try {
    let name = '';
    try {
      const body = await req.json();
      name = typeof body?.name === 'string' ? body.name : '';
    } catch {
      name = '';
    }
    name = (name || '').trim().slice(0, 200) || 'Untitled deck';

    // Generate a stable id for this deck object.
    const id = crypto.randomUUID();
    const path = buildDeckPath(id, name);

    const supabase = getServiceClient();
    const { data, error } = await supabase.storage
      .from(DECKS_BUCKET)
      .createSignedUploadUrl(path);

    if (error || !data) {
      return NextResponse.json(
        { error: error?.message || 'Could not create upload URL' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      id,
      path: data.path,
      token: data.token,
      signedUrl: data.signedUrl,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
