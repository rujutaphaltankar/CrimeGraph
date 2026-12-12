export { auth as middleware } from "@/auth"

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/api/entities/:path*",
    "/api/cases/:path*",
    "/api/documents/:path*",
    "/api/case-requests/:path*",
    "/api/relationships/:path*",
  ],
}
