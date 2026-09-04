import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth-helpers";
import { BUSINESS_NAME } from "@/lib/constants";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage() {
  const user = await getCurrentUser();
  if (user) redirect("/dashboard");

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-lg bg-brand text-sm font-bold text-white">
            Rx
          </span>
          <div>
            <p className="text-sm font-semibold text-ink">{BUSINESS_NAME}</p>
            <p className="text-xs text-ink-soft">Management System</p>
          </div>
        </div>

        <div className="rounded-xl border border-line bg-surface p-6 shadow-[0_1px_3px_rgba(16,21,28,0.06)]">
          <h1 className="text-lg font-semibold text-ink">Sign in</h1>
          <p className="mt-1 mb-5 text-sm text-ink-soft">
            Use the account issued to you by your branch manager.
          </p>
          <LoginForm />
        </div>

        <p className="mt-4 text-center text-xs text-ink-faint">
          Sessions expire after 12 hours. Report lost credentials to your administrator.
        </p>
      </div>
    </div>
  );
}
