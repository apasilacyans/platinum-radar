// src/app/setup/page.tsx
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/AuthForm";
import { db } from "@/db";
import { setupOwnerAction } from "@/lib/auth/actions";
import { countUsers } from "@/lib/auth/users";

export default async function SetupPage() {
  if ((await countUsers(db())) > 0) redirect("/login");
  return <AuthForm action={setupOwnerAction} title="Set up Platinum Radar" intro="Create the owner account for this install." submitLabel="Create owner" passwordAutoComplete="new-password" />;
}
