// src/app/page.tsx
import { redirect } from "next/navigation";
import { db } from "@/db";
import { getCurrentUser } from "@/lib/auth/current";
import { countUsers } from "@/lib/auth/users";

export default async function Home() {
  if ((await countUsers(db())) === 0) redirect("/setup");
  redirect((await getCurrentUser()) ? "/sites" : "/login");
}
