// src/app/sites/layout.tsx
import { Chrome } from "@/components/dashboard/Chrome";
import { db } from "@/db";
import { logoutAction } from "@/lib/auth/actions";
import { requireUser } from "@/lib/auth/current";
import { listSites } from "@/lib/sites/repo";

export default async function SitesLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const sites = await listSites(db(), user.teamId);
  return (
    <Chrome
      sites={sites.map((site) => ({ id: site.id, domain: site.domain }))}
      brandHref="/sites"
      footer={
        <form action={logoutAction} className="space-y-2">
          <p className="truncate">{user.email}</p>
          <button className="underline">Log out</button>
        </form>
      }
    >
      {children}
    </Chrome>
  );
}
