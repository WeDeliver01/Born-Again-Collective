import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

/**
 * Keeps the Supabase session fresh on admin, account, checkout and product pages, and sends
 * signed-out visitors to the right sign-in page. The real access check (staff table, 2FA) happens on the server in requireAdmin:
 * this only saves a round trip.
 */
export async function proxy(request: NextRequest) {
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
  matcher: [
    "/admin/:path*",
    "/account",
    "/account/:path*",
    "/checkout",
    "/products/:path*",
    "/preview/:path*",
  ],
};
