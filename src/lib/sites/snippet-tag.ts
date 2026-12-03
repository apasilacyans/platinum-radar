// src/lib/sites/snippet-tag.ts
export function snippetTag(appUrl: string, publicKey: string): string {
  return `<script async src="${new URL("/a.js", appUrl).toString()}" data-site="${publicKey}"></script>`;
}
