// src/components/AuthForm.tsx
"use client";

import { useActionState } from "react";
import type { AuthState } from "@/lib/auth/actions";

type Props = {
  action: (state: AuthState, form: FormData) => Promise<AuthState>;
  title: string;
  intro: string;
  submitLabel: string;
  passwordAutoComplete: "new-password" | "current-password";
};

export function AuthForm({ action, title, intro, submitLabel, passwordAutoComplete }: Props) {
  const [state, formAction, pending] = useActionState(action, { error: null });
  return (
    <main className="mx-auto mt-24 max-w-sm rounded-2xl border border-line bg-white p-8 shadow-[var(--shadow-card)]">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-slate-600">{intro}</p>
      <form action={formAction} className="mt-6 space-y-4">
        <label className="block text-sm">
          Email
          <input name="email" type="email" required autoComplete="email" className="mt-1 w-full rounded border px-3 py-2" />
        </label>
        <label className="block text-sm">
          Password
          <input name="password" type="password" required minLength={10} autoComplete={passwordAutoComplete} className="mt-1 w-full rounded border px-3 py-2" />
        </label>
        {state.error && (
          <p role="alert" className="text-sm text-red-600">
            {state.error}
          </p>
        )}
        <button disabled={pending} className="w-full rounded-lg bg-ink py-2 text-white disabled:opacity-50">
          {submitLabel}
        </button>
      </form>
    </main>
  );
}
