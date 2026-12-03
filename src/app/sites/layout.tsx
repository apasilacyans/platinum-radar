// src/app/sites/layout.tsx
import Link from "next/link";
import { logoutAction } from "@/lib/auth/actions";
import { requireUser } from "@/lib/auth/current";

export default async function SitesLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <header className="mb-8 flex items-center justify-between">
        <Link href="/sites" className="text-lg font-semibold">
          Platinum Radar
        </Link>
        <form action={logoutAction} className="flex items-center gap-3 text-sm text-slate-600">
          <span>{user.email}</span>
          <button className="underline">Log out</button>
        </form>
      </header>
      {children}
    </div>
  );
}
