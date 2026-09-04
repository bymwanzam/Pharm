import NextAuth from "next-auth";
import { authConfig } from "@/auth.config";

// Edge-safe: authConfig has no Prisma/bcrypt imports.
export const { auth: proxy } = NextAuth(authConfig);

export default proxy;

export const config = {
  matcher: [
    // Everything except Next internals, the auth API and static assets.
    "/((?!api/auth|_next/static|_next/image|favicon.ico|.*\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
