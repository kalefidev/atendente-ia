import { getSessionCookie } from 'better-auth/cookies';
import { NextResponse, type NextRequest } from 'next/server';

/** Atalho: sem cookie de sessão, vai para /login. Quem valida a sessão é cada página e ação (lib/acesso.ts). */
export function proxy(request: NextRequest) {
  if (getSessionCookie(request) || request.nextUrl.pathname.startsWith('/login')) return NextResponse.next();
  return NextResponse.redirect(new URL('/login', request.url));
}

export const config = {
  // /api tem autenticação própria (Bearer): webhook do agente e MCP.
  matcher: ['/((?!api/|_next/static|_next/image|favicon.ico).*)'],
};
