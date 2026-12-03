// src/app/sites/[id]/InstallWait.tsx
"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

const POLL_MS = 3_000;
const GIVE_UP_MS = 5 * 60_000;

// `since` is the server time the page rendered, so a visit between render and mount is not missed.
export function InstallWait({ siteId, tag, since }: { siteId: string; tag: string; since: string }) {
  const router = useRouter();
  const [gaveUp, setGaveUp] = useState(false);
  const [copied, setCopied] = useState(false);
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

  async function copy() {
    await navigator.clipboard.writeText(tag);
    setCopied(true);
  }

  return (
    <div className="space-y-3">
      <pre className="overflow-x-auto rounded bg-slate-900 p-4 text-sm text-slate-100">{tag}</pre>
      <button type="button" onClick={copy} className="rounded bg-slate-900 px-3 py-1 text-sm text-white">
        {copied ? "Copied" : "Copy"}
      </button>
      {gaveUp ? (
        <div className="space-y-2">
          <p className="text-sm text-slate-600">Load the site with the snippet installed.</p>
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
