// src/app/sites/actions.ts
"use server";

import { db } from "@/db";
import { requireUser } from "@/lib/auth/current";
import { env } from "@/lib/env";
import { normalizeDomain } from "@/lib/sites/domain";
import { fetchSiteFiles } from "@/lib/sites/files";
import { createSite, SiteExistsError } from "@/lib/sites/repo";
import { snippetTag } from "@/lib/sites/snippet-tag";

export type CreateSiteState = {
  error: string | null;
  created: { id: string; domain: string; secretKey: string; tag: string } | null;
};

export async function createSiteAction(_prev: CreateSiteState, form: FormData): Promise<CreateSiteState> {
  const user = await requireUser();
  const domain = normalizeDomain(String(form.get("domain") ?? ""));
  if (!domain) return { error: "Enter a domain like example.com.", created: null };
  const files = await fetchSiteFiles(domain);
  try {
    const { site, publicKey, secretKey } = await createSite(db(), { teamId: user.teamId, domain, ...files });
    return { error: null, created: { id: site.id, domain, secretKey, tag: snippetTag(env().APP_URL, publicKey) } };
  } catch (err) {
    if (err instanceof SiteExistsError) return { error: `${domain} is already added.`, created: null };
    throw err;
  }
}
