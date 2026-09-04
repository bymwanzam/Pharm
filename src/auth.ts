import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { db } from "@/lib/db";
import { authConfig } from "@/auth.config";
import { auditAuth } from "@/server/audit";
import type { RoleName } from "@/generated/prisma/enums";

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(raw) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) {
          await auditAuth("LOGIN_FAILED", { email: String(raw?.email ?? "") || null }, "Malformed credentials");
          return null;
        }

        const email = parsed.data.email.toLowerCase().trim();
        const user = await db.user.findUnique({
          where: { email },
          include: { branch: { select: { name: true } } },
        });

        // Compare against a dummy hash when the user is missing so a bad email
        // and a bad password take roughly the same time to answer.
        const hash =
          user?.passwordHash ?? "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv";
        const passwordOk = await bcrypt.compare(parsed.data.password, hash);

        if (!user || !passwordOk) {
          await auditAuth(
            "LOGIN_FAILED",
            { id: user?.id ?? null, email, name: user?.name ?? null, role: user?.role ?? null },
            user ? "Incorrect password" : "No account with that email",
          );
          return null;
        }

        if (!user.isActive) {
          await auditAuth(
            "LOGIN_BLOCKED_INACTIVE",
            { id: user.id, email, name: user.name, role: user.role },
            "Account is deactivated",
          );
          return null;
        }

        await auditAuth(
          "LOGIN_SUCCEEDED",
          { id: user.id, email, name: user.name, role: user.role },
          user.branch ? `Signed in at ${user.branch.name}` : "Signed in (all branches)",
        );

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          branchId: user.branchId,
          branchName: user.branch?.name ?? null,
        };
      },
    }),
  ],
  events: {
    async signOut(message) {
      const token = "token" in message ? message.token : null;
      if (!token?.id) return;
      await auditAuth(
        "LOGOUT",
        {
          id: token.id as string,
          email: (token.email as string | null) ?? null,
          name: (token.name as string | null) ?? null,
          role: (token.role as RoleName | undefined) ?? null,
        },
        "Signed out",
      );
    },
  },
});
