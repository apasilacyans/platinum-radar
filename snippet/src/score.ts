// snippet/src/score.ts
import type { StaticSignals } from "./types";

export function scoreStatic(s: StaticSignals): number {
  let n = 0;
  if (s.webdriver) n += 60;
  if (s.uaHeadless) n += 60;
  if (s.automationGlobals.length > 0) n += 50;
  if (s.softwareRenderer) n += 25;
  if (s.languagesEmpty) n += 20;
  if (s.pluginsEmptyDesktop) n += 10;
  if (s.automationWindow) n += 10;
  if (s.notificationQuirk) n += 15;
  return Math.min(100, n);
}

export function agentHint(s: StaticSignals, userAgent: string): string | null {
  const g = s.automationGlobals.join(" ");
  if (/playwright|__pw/i.test(g)) return "Playwright";
  if (/puppeteer/i.test(g)) return "Puppeteer";
  if (/selenium|cdc_|webdriver|fxdriver/i.test(g)) return "Selenium";
  if (/HeadlessChrome/.test(userAgent)) return "HeadlessChrome";
  return null;
}
