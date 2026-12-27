import { NextResponse, type NextRequest } from 'next/server';
import { checkSameOrigin } from './src/next/server/origin';
import { rotateSupabaseSession } from './src/next/server/session-refresh';
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  REFRESH_COOKIE_MAX_AGE_SECONDS,
  SESSION_REFRESH_LEEWAY_SECONDS,
  accessCookieMaxAge,
  accessTokenExpiry,
  authCookieOptions,
  isSecureRequest,
  shouldRefreshSession,
} from './src/next/server/session-cookies';

function withNoStore(response: NextResponse): NextResponse {
  response.headers.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
  return response;
}

function clearSessionCookies(response: NextResponse, secure: boolean): NextResponse {
  response.cookies.set(ACCESS_COOKIE, '', authCookieOptions(secure, 0));
  response.cookies.set(REFRESH_COOKIE, '', authCookieOptions(secure, 0));
  return withNoStore(response);
}

function invalidSessionResponse(request: NextRequest, secure: boolean): NextResponse {
  if (request.nextUrl.pathname.startsWith('/api/')) {
    return clearSessionCookies(
      NextResponse.json(
        { error: 'Your session has expired. Please sign in again.' },
        { status: 401 },
      ),
      secure,
    );
  }
  const login = new URL('/login', request.url);
  login.searchParams.set('reason', 'session_expired');
  return clearSessionCookies(NextResponse.redirect(login), secure);
}

function temporaryFailureResponse(request: NextRequest): NextResponse {
  if (request.nextUrl.pathname.startsWith('/api/')) {
    return withNoStore(
      NextResponse.json(
        { error: 'Session refresh is temporarily unavailable. Please retry.' },
        { status: 503, headers: { 'Retry-After': '3' } },
      ),
    );
  }
  const isArabic = (request.headers.get('accept-language') ?? '').toLowerCase().includes('ar');
  const title = isArabic ? 'تعذر تحديث الجلسة مؤقتًا' : 'Session refresh temporarily unavailable';
  const detail = isArabic
    ? 'جلسة الدخول لم تُحذف. تحقق من الاتصال ثم أعد المحاولة.'
    : 'Your session was not cleared. Check your connection and retry.';
  const retry = isArabic ? 'إعادة المحاولة' : 'Retry';
  return withNoStore(
    new NextResponse(
      `<!doctype html><html lang="${isArabic ? 'ar' : 'en'}" dir="${isArabic ? 'rtl' : 'ltr'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font:16px system-ui;max-width:34rem;margin:15vh auto;padding:1.5rem"><main><h1>${title}</h1><p>${detail}</p><button onclick="location.reload()">${retry}</button></main></body></html>`,
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '3' } },
    ),
  );
}

function continueWithRotatedCookies(
  request: NextRequest,
  accessToken: string,
  refreshToken: string,
  accessMaxAge: number,
  secure: boolean,
): NextResponse {
  request.cookies.set(ACCESS_COOKIE, accessToken);
  request.cookies.set(REFRESH_COOKIE, refreshToken);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('cookie', request.cookies.toString());
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.cookies.set(ACCESS_COOKIE, accessToken, authCookieOptions(secure, accessMaxAge));
  response.cookies.set(
    REFRESH_COOKIE,
    refreshToken,
    authCookieOptions(secure, REFRESH_COOKIE_MAX_AGE_SECONDS),
  );
  return withNoStore(response);
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  // Password login and recovery are deliberately independent of an existing
  // standard session, so an expired old cookie cannot block either flow.
  if (
    (pathname === '/api/work/session' && request.method === 'POST') ||
    (pathname === '/api/work/session' && request.method === 'DELETE') ||
    pathname === '/api/account/recovery'
  ) {
    return NextResponse.next();
  }

  const accessToken = request.cookies.get(ACCESS_COOKIE)?.value ?? null;
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value ?? null;
  if (!accessToken && !refreshToken) return NextResponse.next();
  if (!shouldRefreshSession(accessToken, refreshToken)) {
    const expiresAt = accessTokenExpiry(accessToken);
    if (!refreshToken && expiresAt !== null && expiresAt <= Math.floor(Date.now() / 1000)) {
      return invalidSessionResponse(request, isSecureRequest(request.url));
    }
    return NextResponse.next();
  }

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
    const origin = checkSameOrigin(request, process.env);
    if (!origin.ok) return NextResponse.next();
  }

  const secure = isSecureRequest(request.url);
  if (!refreshToken) return invalidSessionResponse(request, secure);

  const result = await rotateSupabaseSession(refreshToken);
  if (result.kind === 'invalid') return invalidSessionResponse(request, secure);
  if (result.kind === 'unavailable') return temporaryFailureResponse(request);

  // A near-expiry threshold avoids sending expired JWTs to downstream SSR and
  // APIs. Supabase's configured reuse interval handles legitimate parallel tab
  // refreshes; every protected RPC still performs its existing RBAC checks.
  const refreshedExpiry = accessTokenExpiry(result.session.accessToken);
  const accessMaxAge = refreshedExpiry === null
    ? accessCookieMaxAge(result.session.accessMaxAge)
    : Math.max(1, Math.min(
      result.session.accessMaxAge,
      refreshedExpiry - Math.floor(Date.now() / 1000) - SESSION_REFRESH_LEEWAY_SECONDS,
    ));
  return continueWithRotatedCookies(
    request,
    result.session.accessToken,
    result.session.refreshToken,
    Math.max(1, accessMaxAge),
    secure,
  );
}

export const config = {
  matcher: [
    '/',
    '/login',
    '/admin/:path*',
    '/member/:path*',
    '/team/:path*',
    '/portal/:path*',
    '/account/:path*',
    '/api/:path*',
  ],
};
