import { NextRequest, NextResponse } from 'next/server';
import { createSessionToken, SESSION_COOKIE, SESSION_MAX_AGE } from '@/lib/auth';

export const runtime = 'nodejs';

// Very small in-memory throttle keyed by client IP. Serverless instances are
// ephemeral, so this is best-effort defense-in-depth on top of a fixed delay.
type Attempt = { count: number; first: number };
const attempts = new Map<string, Attempt>();
const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 8;

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('x-real-ip') || 'unknown';
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function POST(req: NextRequest) {
  const ip = clientIp(req);
  const now = Date.now();

  const rec = attempts.get(ip);
  if (rec && now - rec.first < WINDOW_MS && rec.count >= MAX_ATTEMPTS) {
    await sleep(1000);
    return NextResponse.json(
      { error: 'Too many attempts. Wait a minute and try again.' },
      { status: 429 }
    );
  }

  let password = '';
  try {
    const body = await req.json();
    password = typeof body?.password === 'string' ? body.password : '';
  } catch {
    // fall through as empty password
  }

  const expected = process.env.APP_PASSWORD || '';
  const secret = process.env.SESSION_SECRET || '';

  if (!expected || !secret) {
    return NextResponse.json(
      { error: 'Server is not configured (missing APP_PASSWORD/SESSION_SECRET).' },
      { status: 500 }
    );
  }

  const ok = password.length > 0 && password === expected;

  if (!ok) {
    // Basic throttle: record the failure and add a deliberate delay.
    const updated: Attempt =
      rec && now - rec.first < WINDOW_MS
        ? { count: rec.count + 1, first: rec.first }
        : { count: 1, first: now };
    attempts.set(ip, updated);
    await sleep(600 + Math.min(updated.count, 5) * 250);
    return NextResponse.json({ error: 'Incorrect password.' }, { status: 401 });
  }

  attempts.delete(ip);

  const token = await createSessionToken(secret);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE,
  });
  return res;
}
