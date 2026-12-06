// src/app/sites/new/page.tsx
import { NewSiteForm } from "./NewSiteForm";

export default function NewSitePage() {
  return (
    <main className="max-w-2xl">
      <h1 className="mb-6 text-2xl font-semibold">Add a site</h1>
      <NewSiteForm />
    </main>
  );
}
