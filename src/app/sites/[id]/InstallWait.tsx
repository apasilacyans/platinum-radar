// src/app/sites/[id]/InstallWait.tsx
"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { InstallGuide } from "@/app/sites/InstallGuide";

const POLL_MS = 3_000;
const GIVE_UP_MS = 5 * 60_000;

// `since` is the server time the page rendered, so a visit between render and mount is not missed.
export function InstallWait({
  siteId,
  domain,
  tag,
  since,
}: {
  siteId: string;
  domain: string;
  tag: string;
  since: string;
}) {
  const router = useRouter();
  const [gaveUp, setGaveUp] = useState(false);
  const done = useRef(false);

  const check = useCallback(async () => {
    try {
      const res = await fetch(`/api/sites/${siteId}/human-seen?since=${encodeURIComponent(since)}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const body = (await res.json()) as { seen?: boolean };
      if (body.seen && !done.current) {
        done.current = true;
        router.refresh();
      }
    } catch {
      // A failed poll is retried on the next tick.
    }
  }, [siteId, since, router]);

  useEffect(() => {
    if (gaveUp) return;
    const poll = setInterval(() => void check(), POLL_MS);
    const stop = setTimeout(() => setGaveUp(true), GIVE_UP_MS);
    return () => {
      clearInterval(poll);
      clearTimeout(stop);
    };
  }, [gaveUp, check]);

  return (
    <div className="space-y-4">
      <InstallGuide domain={domain} tag={tag} />
      {gaveUp ? (
        <div className="space-y-2">
          <p className="text-sm text-slate-600">Open the website after the tag is on it.</p>
          <button
            type="button"
            onClick={() => void check()}
            className="rounded border border-slate-300 px-3 py-1 text-sm"
          >
            Check again
          </button>
        </div>
      ) : (
        <p className="text-sm text-slate-600">Waiting for your first visit</p>
      )}
    </div>
  );
}
