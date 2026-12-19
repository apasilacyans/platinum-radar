// src/app/sites/actions.ts
"use server";

import { db } from "@/db";
import { requireUser } from "@/lib/auth/current";
import { env } from "@/lib/env";
import { normalizeDomain } from "@/lib/sites/domain";
import { fetchSiteFiles } from "@/lib/sites/files";
import { createSite, findSiteByDomain, SiteExistsError } from "@/lib/sites/repo";
import { snippetTag } from "@/lib/sites/snippet-tag";

export type CreateSiteState = {
  error: string | null;
  existingId: string | null;
  created: { id: string; domain: string; tag: string } | null;
};

export async function createSiteAction(_prev: CreateSiteState, form: FormData): Promise<CreateSiteState> {
  const user = await requireUser();
  const domain = normalizeDomain(String(form.get("domain") ?? ""));
  if (!domain) return { error: "Enter a domain like example.com.", existingId: null, created: null };
  const files = await fetchSiteFiles(domain);
  try {
    const { site, publicKey } = await createSite(db(), { teamId: user.teamId, domain, ...files });
    return { error: null, existingId: null, created: { id: site.id, domain, tag: snippetTag(env().APP_URL, publicKey) } };
  } catch (err) {
    if (err instanceof SiteExistsError) {
      const existing = await findSiteByDomain(db(), user.teamId, domain);
      return { error: `${domain} is already added.`, existingId: existing?.id ?? null, created: null };
    }
    throw err;
  }
}
