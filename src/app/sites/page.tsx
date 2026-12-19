// src/app/sites/page.tsx
import { redirect } from "next/navigation";
import { homeSitePath } from "@/components/dashboard/sections";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/current";
import { listSites } from "@/lib/sites/repo";

export default async function SitesPage() {
  const user = await requireUser();
  const sites = await listSites(db(), user.teamId);
  redirect(homeSitePath(sites));
}
