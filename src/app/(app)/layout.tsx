import { AppShell } from "@/components/layout/app-shell";
import { requireUser } from "@/lib/auth-helpers";
import { BUSINESS_NAME } from "@/lib/constants";
import { signOut } from "@/auth";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();

  async function signOutAction() {
    "use server";
    await signOut({ redirectTo: "/login" });
  }

  return (
    <AppShell
      businessName={BUSINESS_NAME}
      signOutAction={signOutAction}
      user={{
        name: user.name,
        email: user.email,
        role: user.role,
        branchName: user.branchName,
      }}
    >
      {children}
    </AppShell>
  );
}
