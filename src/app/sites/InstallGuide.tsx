// src/app/sites/InstallGuide.tsx
"use client";

import { useState } from "react";

// The public tag is the whole install. The server secret stays in the database for a
// later Worker or plugin and is not shown here.
export function agentInstallPrompt(domain: string, tag: string): string {
  return [
    `Add Platinum Radar to ${domain}.`,
    "",
    "Insert this script once, in the shared page template, immediately before the closing </body> tag, so every page includes it:",
    "",
    tag,
    "",
    "Rules:",
    "- Keep the src and data-site values exactly as written.",
    "- Add it in one shared layout or template, not on a single page.",
    "- If this exact data-site value is already in the template, stop.",
    "- Do not add a second copy.",
  ].join("\n");
}

export function InstallGuide({ domain, tag }: { domain: string; tag: string }) {
  const [copied, setCopied] = useState<"tag" | "agent" | null>(null);
  const prompt = agentInstallPrompt(domain, tag);

  async function copy(value: string, which: "tag" | "agent") {
    await navigator.clipboard.writeText(value);
    setCopied(which);
  }

  return (
    <div className="space-y-4">
      <p>
        Paste this tag on every page of <strong>{domain}</strong>, just before <code>&lt;/body&gt;</code>.
      </p>
      <pre data-testid="snippet-tag" className="overflow-x-auto rounded bg-slate-900 p-4 text-sm text-slate-100">
        {tag}
      </pre>
      <button type="button" onClick={() => void copy(tag, "tag")} className="rounded bg-slate-900 px-3 py-1 text-sm text-white">
        {copied === "tag" ? "Copied" : "Copy"}
      </button>
      <div className="space-y-2 border-t border-slate-200 pt-4">
        <p className="text-sm font-medium">Or hand this to a coding agent</p>
        <pre data-testid="agent-prompt" className="overflow-x-auto whitespace-pre-wrap rounded bg-slate-50 p-4 text-sm text-slate-800">
          {prompt}
        </pre>
        <button type="button" onClick={() => void copy(prompt, "agent")} className="rounded bg-slate-900 px-3 py-1 text-sm text-white">
          {copied === "agent" ? "Copied" : "Copy for your agent"}
        </button>
      </div>
      <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600">
        <li>HTML: put it in the shared template.</li>
        <li>WordPress: use a header and footer plugin, or the theme footer.</li>
        <li>Next.js, Webflow, or Shopify: put it in the layout or the custom code slot.</li>
      </ul>
      <p className="text-sm text-slate-600">Open the website in a new tab. Radar notices the first visit.</p>
    </div>
  );
}
