import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { indexingAllowed, NOINDEX_HEADER } from "@/server/seo/indexing";

/** Paths that need the signed-in session. Everything else passes straight through. */
const SESSION_PATHS = /^\/(admin|account|checkout|products|preview)(\/|$)/;

/**
 * Adds a noindex header to every response while SITE_INDEXING is off (a temporary address).
 *
 * Keeps the Supabase session fresh on admin, account, checkout and product pages, and sends
 * signed-out visitors to the right sign-in page. The real access check (staff table, 2FA) happens on the server in requireAdmin:
 * this only saves a round trip.
 */
export async function proxy(request: NextRequest) {
  const response = await session(request);
  if (!indexingAllowed()) response.headers.set("X-Robots-Tag", NOINDEX_HEADER);
  return response;
}

async function session(request: NextRequest): Promise<NextResponse> {
  if (!SESSION_PATHS.test(request.nextUrl.pathname)) return NextResponse.next({ request });
  let response = NextResponse.next({ request });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          for (const { name, value } of list) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of list) response.cookies.set(name, value, options);
        },
      },
    },
  );
  const { data } = await supabase.auth.getClaims();
  const path = request.nextUrl.pathname;
  const isAdminLogin = path === "/admin/login";
  if (path.startsWith("/admin") && !isAdminLogin && !data?.claims) {
    const url = request.nextUrl.clone();
    url.pathname = "/admin/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  const isAccountPage = path === "/account" || (path.startsWith("/account/") && path !== "/account/login");
  if (isAccountPage && !data?.claims) {
    const url = request.nextUrl.clone();
    url.pathname = "/account/login";
    url.search = `?next=${encodeURIComponent(path)}`;
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  // Everything except build assets, so the noindex header covers pages, photos and robots.txt.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
