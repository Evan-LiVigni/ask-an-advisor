import { NextResponse } from 'next/server';

/** Name of the httpOnly cookie that ties a browser to its session. */
export const SESSION_COOKIE = 'aaa_session';

export function withSessionCookie<T extends NextResponse>(res: T, sessionId: string, maxAgeSeconds: number): T {
  res.cookies.set({
    name: SESSION_COOKIE,
    value: sessionId,
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: maxAgeSeconds,
  });
  return res;
}

export function clearSessionCookie<T extends NextResponse>(res: T): T {
  res.cookies.set({ name: SESSION_COOKIE, value: '', httpOnly: true, sameSite: 'strict', path: '/', maxAge: 0 });
  return res;
}

export function jsonError(message: string, status: number): NextResponse {
  return NextResponse.json({ error: message }, { status });
}
