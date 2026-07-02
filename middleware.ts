import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';

// Routes that are always reachable without a session.
const PUBLIC_PATHS = ['/login', '/api/login'];

// Static / asset paths that middleware should ignore entirely.
function isBypassed(pathname: string): boolean {
  return (
    pathname.startsWith('/_next') ||
    pathname === '/favicon.ico' ||
    pathname === '/pdf.worker.min.mjs' ||
    pathname.startsWith('/mediapipe/') ||
    pathname.startsWith('/icons') ||
    /\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|woff2?)$/.test(pathname)
  );
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (isBypassed(pathname)) return NextResponse.next();
  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'))) {
    return NextResponse.next();
  }

  const secret = process.env.SESSION_SECRET || '';
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const valid = await verifySessionToken(token, secret);

  if (valid) return NextResponse.next();

  // API routes get a 401; page routes redirect to /login.
  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const loginUrl = req.nextUrl.clone();
  loginUrl.pathname = '/login';
  loginUrl.search = '';
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image).*)'],
};
