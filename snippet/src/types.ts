// snippet/src/types.ts
// Mirrors src/lib/ingest/schema.ts; the snippet is bundled on its own.
export type EventType = "pageview" | "scroll" | "click" | "pointer" | "keys" | "form" | "select" | "copy" | "visibility" | "focus" | "leave";

export type RadarEvent = { type: EventType; t: number; path: string; data: Record<string, unknown> };

export type StaticSignals = {
  webdriver: boolean;
  uaHeadless: boolean;
  automationGlobals: string[];
  softwareRenderer: string | null;
  languagesEmpty: boolean;
  pluginsEmptyDesktop: boolean;
  automationWindow: boolean;
  notificationQuirk: boolean;
};

export type AiSource = "chatgpt" | "perplexity" | "claude" | "gemini" | "copilot";

export type Config = { endpoint: string; threshold: number; aiReferrals: boolean; humanAnalytics: boolean };
