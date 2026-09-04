import type { DefaultSession } from "next-auth";
import type { RoleName } from "@/generated/prisma/enums";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: RoleName;
      branchId: string | null;
      branchName: string | null;
    } & DefaultSession["user"];
  }

  interface User {
    role: RoleName;
    branchId: string | null;
    branchName?: string | null;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string;
    role: RoleName;
    branchId: string | null;
    branchName: string | null;
  }
}
