import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { SESSION_COOKIE } from '@/lib/session-constants'

/**
 * Next.js 16 "proxy" (formerly middleware).
 *
 * Single responsibility: OPTIMISTIC auth check for protected page routes.
 *
 * Based purely on the presence of the `feed_session` cookie. Real session
 * validation happens in server components / route handlers via resolveIdentity().
 * This just keeps unauthenticated visitors off the protected app shell.
 *
 * Publicly viewable without auth: /, /explore, /p/*, /u/*,
 * /login, /register. Protected: /settings, /messages, /notifications,
 * /bookmarks, /compose, /admin.
 *
 * All API rate limiting is handled inside Route Handlers via rate-limit.ts.
 */

const PROTECTED_PREFIXES = [
  '/settings',
  '/verify',
  '/messages',
  '/notifications',
  '/bookmarks',
  '/compose',
  '/admin',
]

function isProtected(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  const session = request.cookies.get(SESSION_COOKIE)?.value

  if (!session && isProtected(pathname)) {
    const loginUrl = new URL('/login', request.url)
    loginUrl.searchParams.set('next', pathname + request.nextUrl.search)
    return NextResponse.redirect(loginUrl)
  }

  return NextResponse.next()
}

export const config = {
  // API routes and MCP endpoint never need the page-auth redirect — their auth/rate-limiting
  // is handled inside the route handlers via api-auth.ts / rate-limit.ts.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|api/|mcp|.*\\..*).*)',
  ],
}
