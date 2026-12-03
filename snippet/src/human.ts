// snippet/src/human.ts
// Beacon fields stay anonymous: host only, UTM only, 16 random bytes in memory.

export function referrerHost(referrer: string): string | null {
  try {
    const host = new URL(referrer).hostname;
    return host ? host.slice(0, 253) : null;
  } catch {
    return null;
  }
}

export function utmFields(href: string): { utmSource: string | null; utmMedium: string | null; utmCampaign: string | null } {
  try {
    const params = new URL(href).searchParams;
    const one = (key: string) => {
      const value = params.get(key);
      return value ? value.slice(0, 200) : null;
    };
    return { utmSource: one("utm_source"), utmMedium: one("utm_medium"), utmCampaign: one("utm_campaign") };
  } catch {
    return { utmSource: null, utmMedium: null, utmCampaign: null };
  }
}

export function createViewId(random: () => number): string {
  let id = "";
  for (let i = 0; i < 16; i++) id += (random() & 255).toString(16).padStart(2, "0");
  return id;
}
