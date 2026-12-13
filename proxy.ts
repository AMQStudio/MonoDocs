import { NextFetchEvent, NextRequest, NextResponse } from "next/server";
import { createI18nMiddleware } from "fumadocs-core/i18n/middleware";
import { isMarkdownPreferred, rewritePath } from "fumadocs-core/negotiation";
import { i18n } from "@/lib/i18n";

const INTERNAL_NONCE = crypto.randomUUID();
const REWRITE_HEADER = "x-monodocs-i18n-nonce";

const i18nMiddleware = createI18nMiddleware({
  ...i18n,
  format: (locale, pathname) =>
    pathname === "/" ? `/${locale}` : `/${locale}${pathname}`.replaceAll(/\/+/g, "/"),
});

const rewriteDocsEn = rewritePath("/docs{/*path}", "/llms.mdx/docs{/*path}.md");
const rewriteDocsId = rewritePath(
  "/id/docs{/*path}",
  "/llms.mdx/id/docs{/*path}.md",
);

export function proxy(request: NextRequest, event: NextFetchEvent) {
  if (request.headers.get(REWRITE_HEADER) === INTERNAL_NONCE) {
    return NextResponse.next();
  }

  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/docs/") && /\.(md|mdx)$/i.test(pathname)) {
    const clean = pathname.replace(/\.(md|mdx)$/i, "");
    return NextResponse.rewrite(
      new URL(`/llms.mdx${clean}.md`, request.nextUrl),
    );
  }
  if (pathname.startsWith("/id/docs/") && /\.(md|mdx)$/i.test(pathname)) {
    const clean = pathname.replace(/\.(md|mdx)$/i, "");
    return NextResponse.rewrite(
      new URL(`/llms.mdx${clean}.md`, request.nextUrl),
    );
  }

  if (isMarkdownPreferred(request)) {
    const rewrittenEn = rewriteDocsEn.rewrite(pathname);
    if (rewrittenEn) {
      return NextResponse.rewrite(new URL(rewrittenEn, request.nextUrl));
    }
    const rewrittenId = rewriteDocsId.rewrite(pathname);
    if (rewrittenId) {
      return NextResponse.rewrite(new URL(rewrittenId, request.nextUrl));
    }
  }

  const response = i18nMiddleware(request, event);
  if (
    response instanceof NextResponse &&
    response.headers.has("x-middleware-rewrite")
  ) {
    const target = response.headers.get("x-middleware-rewrite")!;
    const reqHeaders = new Headers(request.headers);
    reqHeaders.set(REWRITE_HEADER, INTERNAL_NONCE);
    return NextResponse.rewrite(target, {
      request: { headers: reqHeaders },
    });
  }

  return response;
}

export default proxy;

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|llms\\.txt|llms-full\\.txt|llms\\.mdx|mcp|brand|manifest\\.json|architecture\\.json|file-map\\.json|install\\.sh|install\\.ps1).*)",
  ],
};
