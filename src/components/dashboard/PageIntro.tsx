// src/components/dashboard/PageIntro.tsx

// One title and one sentence, so a section explains itself before the numbers.
export function PageIntro({ title, lede }: { title: string; lede: string }) {
  return (
    <header className="max-w-2xl">
      <h1 className="font-display text-3xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm leading-6 text-muted">{lede}</p>
    </header>
  );
}
