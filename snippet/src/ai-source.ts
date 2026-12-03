// snippet/src/ai-source.ts
import type { AiSource } from "./types";

const HOSTS: [RegExp, AiSource][] = [
  [/(^|\.)chatgpt\.com$|^chat\.openai\.com$/, "chatgpt"],
  [/(^|\.)perplexity\.ai$/, "perplexity"],
  [/(^|\.)claude\.ai$/, "claude"],
  [/^gemini\.google\.com$/, "gemini"],
  [/^copilot\.microsoft\.com$/, "copilot"],
];

const UTM: Record<string, AiSource> = {
  "chatgpt.com": "chatgpt",
  "chat.openai.com": "chatgpt",
  chatgpt: "chatgpt",
  "perplexity.ai": "perplexity",
  perplexity: "perplexity",
  "claude.ai": "claude",
  claude: "claude",
  "gemini.google.com": "gemini",
  gemini: "gemini",
  "copilot.microsoft.com": "copilot",
  copilot: "copilot",
};

export function detectAiSource(referrer: string, landingUrl: string): AiSource | null {
  try {
    const utm = new URL(landingUrl).searchParams.get("utm_source")?.toLowerCase();
    if (utm && {}.hasOwnProperty.call(UTM, utm)) return UTM[utm];
  } catch {}
  try {
    const host = new URL(referrer).hostname.toLowerCase();
    for (const [re, source] of HOSTS) if (re.test(host)) return source;
  } catch {}
  return null;
}
