// src/components/dashboard/ShareLinkList.tsx
"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Link = { id: string; createdAt: string; revokedAt: string | null };

// The full url is only in the create response (the server keeps a hash), so it is held in state
// and shown once; a refresh or navigation drops it for good.
export function ShareLinkList({ siteId, links }: { siteId: string; links: Link[] }) {
  const router = useRouter();
  const [created, setCreated] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/sites/${siteId}/share-links`, { method: "POST" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { url: string };
      setCreated(body.url);
      router.refresh();
    } catch {
      setError("Could not create the link.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(linkId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/sites/${siteId}/share-links/${linkId}`, { method: "POST" });
      if (!res.ok) throw new Error(String(res.status));
      router.refresh();
    } catch {
      setError("Could not revoke the link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl bg-white p-6 shadow">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-lg font-semibold tracking-tight">Share links</h2>
        <button type="button" onClick={create} disabled={busy} className="rounded bg-slate-900 px-3 py-1 text-sm text-white disabled:opacity-50">
          Create share link
        </button>
      </div>
      {created ? (
        <div className="space-y-1 text-sm">
          <input readOnly value={created} aria-label="New share link" onFocus={(e) => e.currentTarget.select()} className="w-full rounded border px-2 py-1" />
          <p className="text-xs text-slate-500">Copy it now. It will not be shown again.</p>
        </div>
      ) : null}
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      {links.length === 0 ? (
        <p className="text-sm text-slate-600">No share links yet.</p>
      ) : (
        <ul className="divide-y text-sm">
          {links.map((l) => (
            <li key={l.id} className="flex items-center justify-between py-2">
              <span>
                Created {l.createdAt.slice(0, 19).replace("T", " ")} UTC
                {l.revokedAt ? <span className="ml-2 text-slate-500">(revoked)</span> : null}
              </span>
              {l.revokedAt ? null : (
                <button type="button" onClick={() => revoke(l.id)} disabled={busy} className="text-red-600 disabled:opacity-50">
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
