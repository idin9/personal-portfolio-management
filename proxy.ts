import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth";

// Runs before every request: without a valid session cookie you get the login
// page (or 401 for API calls). APP_PASSWORD unset → auth off, same as before.
const AUTH_PASSWORD = process.env.APP_PASSWORD ?? "";
const SESSION_SECRET = process.env.SESSION_SECRET || AUTH_PASSWORD;

const PUBLIC_FILE = /\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?)$/;

export default async function proxy(req: NextRequest) {
  if (!AUTH_PASSWORD) return NextResponse.next();

  const { pathname } = req.nextUrl;
  if (pathname === "/login" || pathname.startsWith("/_next/") || PUBLIC_FILE.test(pathname)) return NextResponse.next();

  if (await verifySession(req.cookies.get(SESSION_COOKIE)?.value, SESSION_SECRET)) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return Response.json({ error: "Sign in required." }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
