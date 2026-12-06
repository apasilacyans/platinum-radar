// snippet/src/signals.ts
import type { StaticSignals } from "./types";

const AUTOMATION_KEY = /^(\$?cdc_|(__)?puppeteer|__(playwright|pw|webdriver|driver|fxdriver|nightmare)|_?_selenium|_phantom|call(Selenium|Phantom)|domAutomation)/i;
const DEFAULT_SIZES = ["800x600", "1280x720", "1920x1080"];

function webglInfo(w: Window): { vendor: string; renderer: string } | null {
  try {
    const gl = w.document.createElement("canvas").getContext("webgl");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    if (!gl || !ext) return null;
    return { vendor: String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)), renderer: String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) };
  } catch {
    return null;
  }
}

export async function collectStaticSignals(w: Window): Promise<StaticSignals> {
  const n = w.navigator;
  const ua = n.userAgent;
  const globals = [...Object.getOwnPropertyNames(w), ...Object.keys(w.document)].filter((k) => AUTOMATION_KEY.test(k)).slice(0, 10);
  const renderer = webglInfo(w)?.renderer ?? "";
  let notificationQuirk = false;
  try {
    if ((w as Window & { Notification?: typeof Notification }).Notification?.permission === "denied" && n.permissions) {
      notificationQuirk = (await n.permissions.query({ name: "notifications" as PermissionName })).state === "prompt";
    }
  } catch {}
  return {
    webdriver: n.webdriver === true,
    uaHeadless: /HeadlessChrome|PhantomJS/.test(ua),
    automationGlobals: globals,
    softwareRenderer: /swiftshader|llvmpipe|software/i.test(renderer) ? renderer : null,
    languagesEmpty: !n.languages || n.languages.length === 0,
    pluginsEmptyDesktop: /Chrome\//.test(ua) && !/Mobile|Android/.test(ua) && n.plugins.length === 0,
    automationWindow: w.outerHeight > 0 && w.outerHeight === w.innerHeight && DEFAULT_SIZES.includes(`${w.innerWidth}x${w.innerHeight}`),
    notificationQuirk,
  };
}

function canvasHash(w: Window): string | null {
  try {
    const c = w.document.createElement("canvas");
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.textBaseline = "top";
    ctx.font = "14px Arial";
    ctx.fillText("Platinum Radar 🛰", 2, 2);
    let h = 0x811c9dc5;
    for (const ch of c.toDataURL()) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
    return (h >>> 0).toString(16);
  } catch {
    return null;
  }
}

export function collectFingerprint(w: Window): Record<string, unknown> {
  const n = w.navigator as Navigator & { deviceMemory?: number };
  return {
    screen: [w.screen.width, w.screen.height],
    viewport: [w.innerWidth, w.innerHeight],
    outer: [w.outerWidth, w.outerHeight],
    dpr: w.devicePixelRatio,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    languages: [...(n.languages ?? [])],
    platform: n.platform,
    cores: n.hardwareConcurrency,
    memory: n.deviceMemory ?? null,
    webgl: webglInfo(w),
    plugins: Array.from(n.plugins ?? [], (p) => p.name).slice(0, 20),
    canvas: canvasHash(w),
  };
}
