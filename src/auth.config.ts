import type { NextAuthConfig } from "next-auth";
import type { RoleName } from "@/generated/prisma/enums";
import { permissionForPath, can } from "@/lib/permissions";

/**
 * Edge-safe half of the auth setup: no Prisma, no bcrypt. The proxy imports
 * this so it can gate routes without pulling the database client into the edge
 * runtime. `auth.ts` extends it with the Credentials provider.
 */
export const authConfig = {
  pages: {
    signIn: "/login",
    error: "/login",
  },
  session: {
    strategy: "jwt",
    maxAge: 12 * 60 * 60, // a working shift
  },
  trustHost: true,
  providers: [],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.id = user.id as string;
        token.role = (user as { role: RoleName }).role;
        token.branchId = (user as { branchId: string | null }).branchId ?? null;
        token.branchName = (user as { branchName: string | null }).branchName ?? null;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as RoleName;
        session.user.branchId = (token.branchId as string | null) ?? null;
        session.user.branchName = (token.branchName as string | null) ?? null;
      }
      return session;
    },
    authorized({ auth, request }) {
      const { pathname } = request.nextUrl;
      const isLoggedIn = Boolean(auth?.user);

      if (pathname === "/login") return true;
      if (!isLoggedIn) return false;

      const required = permissionForPath(pathname);
      if (required && !can(auth?.user?.role, required)) {
        return Response.redirect(new URL("/dashboard?denied=1", request.nextUrl));
      }
      return true;
    },
  },
} satisfies NextAuthConfig;
