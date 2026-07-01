import { NextResponse } from 'next/server';
import { getServiceClient, DECKS_BUCKET } from '@/lib/supabase';
import { DECK_PREFIX, parseDeckObject } from '@/lib/decks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET /api/decks -> list saved decks (id, name, path, size, createdAt)
export async function GET() {
  try {
    const supabase = getServiceClient();
    const { data, error } = await supabase.storage
      .from(DECKS_BUCKET)
      .list(DECK_PREFIX, {
        limit: 1000,
        sortBy: { column: 'created_at', order: 'desc' },
      });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const decks = (data || [])
      .filter((o) => o.name && o.name.toLowerCase().endsWith('.pdf'))
      .map((o) => {
        const parsed = parseDeckObject(o.name);
        if (!parsed) return null;
        return {
          id: parsed.id,
          name: parsed.name,
          path: parsed.path,
          size: (o.metadata as { size?: number } | null)?.size ?? null,
          createdAt: o.created_at ?? null,
        };
      })
      .filter(Boolean);

    return NextResponse.json({ decks });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
