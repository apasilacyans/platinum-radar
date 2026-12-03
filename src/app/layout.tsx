// src/app/layout.tsx
import type { Metadata } from "next";
import "./globals.css";

// Every page reads the database or cookies at request time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Platinum Radar",
  description: "See which AI agents visit your website.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
