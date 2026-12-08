import { NextResponse, type NextRequest } from "next/server";

/**
 * Content-Security-Policy com nonce por requisicao (A1 W-1).
 * O Next le o nonce do cabecalho CSP da requisicao e o aplica aos proprios scripts.
 * - script-src: so scripts com nonce ('strict-dynamic' propaga para os chunks carregados por eles); 'unsafe-eval' apenas em dev (HMR).
 * - style-src: 'unsafe-inline' e necessario para atributos style renderizados no servidor (cores de temperatura, barras).
 * - connect-src: mesma origem (API e socket.io passam pelos rewrites / proxy).
 * - img-src https: permite o logo white-label hospedado pelo cliente.
 */
export function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV !== "production";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "media-src 'self' https:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const ownerHost = process.env.OWNER_CONSOLE_HOST?.trim().toLowerCase();
  const isOwnerHost = !!ownerHost && request.nextUrl.hostname.toLowerCase() === ownerHost;
  let response: NextResponse;
  if (isOwnerHost && !request.nextUrl.pathname.startsWith("/owner")) {
    const url = request.nextUrl.clone();
    url.pathname = `/owner${request.nextUrl.pathname === "/" ? "" : request.nextUrl.pathname}`;
    response = NextResponse.rewrite(url, { request: { headers: requestHeaders } });
  } else {
    response = NextResponse.next({ request: { headers: requestHeaders } });
  }
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    // Paginas do painel; fora: API/WS/redirect (proxy para a API), arquivos estaticos e prefetch.
    {
      source: "/((?!api/|ws/|r/|_next/static|_next/image|favicon.ico|icon.svg).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
