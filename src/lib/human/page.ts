// src/lib/human/page.ts
export function cleanPath(path: string): string {
  const bare = (path.split(/[?#]/)[0] || "/").slice(0, 2048);
  return bare.startsWith("/") ? bare : `/${bare}`;
}

export function cleanHost(host: string | null): string | null {
  if (!host) return null;
  const value = host.trim().toLowerCase().replace(/\.$/, "");
  if (!/^[a-z0-9.-]+$/.test(value) || value.length > 253 || !value.includes(".")) return null;
  return value;
}

export function cleanUtm(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim().slice(0, 200);
  return trimmed.length > 0 ? trimmed : null;
}
