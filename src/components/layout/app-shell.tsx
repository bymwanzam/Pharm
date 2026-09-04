"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import type { ReactNode } from "react";
import { NAV } from "@/components/layout/nav";
import { can, ROLE_LABELS } from "@/lib/permissions";
import { cn } from "@/components/ui";
import type { RoleName } from "@/generated/prisma/enums";

type ShellUser = {
  name: string;
  email: string;
  role: RoleName;
  branchName: string | null;
};

export function AppShell({
  user,
  businessName,
  signOutAction,
  children,
}: {
  user: ShellUser;
  businessName: string;
  signOutAction: () => Promise<void>;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  const groups = NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => can(user.role, item.permission)),
  })).filter((group) => group.items.length > 0);

  const isActive = (href: string, exact?: boolean) =>
    exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div className="flex min-h-full">
      {/* Backdrop for the mobile drawer */}
      {open ? (
        <button
          type="button"
          aria-label="Close navigation"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-30 bg-ink/30 lg:hidden"
        />
      ) : null}

      <aside
        className={cn(
          "no-print fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-line bg-surface transition-transform lg:static lg:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex h-14 items-center gap-2 border-b border-line px-4">
          <span className="flex size-7 items-center justify-center rounded-md bg-brand text-xs font-bold text-white">
            Rx
          </span>
          <span className="truncate text-sm font-semibold text-ink">{businessName}</span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4">
          {groups.map((group) => (
            <div key={group.label} className="mb-5">
              <p className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                {group.label}
              </p>
              <ul className="space-y-0.5">
                {group.items.map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => setOpen(false)}
                      className={cn(
                        "block rounded-lg px-2.5 py-1.5 text-sm transition-colors",
                        isActive(item.href, item.exact)
                          ? "bg-brand-soft font-medium text-brand-strong"
                          : "text-ink-soft hover:bg-canvas hover:text-ink",
                      )}
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-line p-3">
          <p className="truncate text-sm font-medium text-ink">{user.name}</p>
          <p className="truncate text-xs text-ink-soft">{ROLE_LABELS[user.role]}</p>
          {user.branchName ? (
            <p className="truncate text-xs text-ink-faint">{user.branchName}</p>
          ) : (
            <p className="truncate text-xs text-ink-faint">All branches</p>
          )}
          <form action={signOutAction} className="mt-2">
            <button
              type="submit"
              className="w-full rounded-lg border border-line-strong px-2.5 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:bg-canvas hover:text-ink"
            >
              Sign out
            </button>
          </form>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print flex h-14 items-center gap-3 border-b border-line bg-surface px-4 lg:hidden">
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open navigation"
            className="rounded-lg border border-line-strong px-2.5 py-1.5 text-sm text-ink-soft"
          >
            Menu
          </button>
          <span className="text-sm font-semibold text-ink">{businessName}</span>
        </header>

        <main className="min-w-0 flex-1 px-4 py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
