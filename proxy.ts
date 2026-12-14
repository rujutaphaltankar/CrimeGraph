export { auth as proxy } from "@/auth"

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/api/session/:path*",
    "/api/entities/:path*",
    "/api/cases/:path*",
    "/api/documents/:path*",
    "/api/case-requests/:path*",
    "/api/relationships/:path*",
  ],
}
