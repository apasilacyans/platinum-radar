// src/app/sites/new/NewSiteForm.tsx
"use client";

import Link from "next/link";
import { useActionState } from "react";
import { createSiteAction, type CreateSiteState } from "../actions";

const initial: CreateSiteState = { error: null, created: null };

export function NewSiteForm() {
  const [state, formAction, pending] = useActionState(createSiteAction, initial);

  if (state.created) {
    const { created } = state;
    return (
      <div className="space-y-6 rounded-xl bg-white p-6 shadow">
        <p>
          <strong>{created.domain}</strong> is added. Paste this tag into every page, just before <code>&lt;/body&gt;</code>:
        </p>
        <pre data-testid="snippet-tag" className="overflow-x-auto rounded bg-slate-900 p-4 text-sm text-slate-100">
          {created.tag}
        </pre>
        <div>
          <p className="text-sm">
            Secret key for the Cloudflare Worker and WordPress plugin. It is shown <strong>only once</strong>, so store it now:
          </p>
          <pre data-testid="secret-key" className="mt-2 overflow-x-auto rounded bg-amber-50 p-4 text-sm">
            {created.secretKey}
          </pre>
        </div>
        <Link href={`/sites/${created.id}`} className="inline-block rounded bg-slate-900 px-4 py-2 text-sm text-white">
          Open site
        </Link>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-4 rounded-xl bg-white p-6 shadow">
      <label className="block text-sm">
        Domain
        <input name="domain" required placeholder="example.com" className="mt-1 w-full rounded border px-3 py-2" />
      </label>
      {state.error && (
        <p role="alert" className="text-sm text-red-600">
          {state.error}
        </p>
      )}
      <button disabled={pending} className="rounded bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50">
        {pending ? "Checking the site…" : "Add site"}
      </button>
    </form>
  );
}
