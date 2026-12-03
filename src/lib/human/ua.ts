// src/lib/human/ua.ts
export type DeviceFamily = "desktop" | "mobile" | "tablet" | "other";
export type BrowserFamily = "chrome" | "safari" | "firefox" | "edge" | "other";
export type OsFamily = "windows" | "macos" | "ios" | "android" | "linux" | "other";

export type UserAgentFamily = { device: DeviceFamily; browser: BrowserFamily; os: OsFamily };

const OTHER: UserAgentFamily = { device: "other", browser: "other", os: "other" };

export function parseUserAgent(ua: string | null | undefined): UserAgentFamily {
  const text = (ua ?? "").trim();
  if (!text) return OTHER;
  const os: OsFamily = /iPhone|iPad|iPod/.test(text)
    ? "ios"
    : /Android/.test(text)
      ? "android"
      : /Windows/.test(text)
        ? "windows"
        : /Mac OS X/.test(text)
          ? "macos"
          : /Linux/.test(text)
            ? "linux"
            : "other";
  const device: DeviceFamily = /iPad|Tablet/.test(text)
    ? "tablet"
    : /Mobile|Android/.test(text)
      ? "mobile"
      : os === "windows" || os === "macos" || os === "linux"
        ? "desktop"
        : "other";
  const browser: BrowserFamily = /Edg\//.test(text)
    ? "edge"
    : /Chrome\/|CriOS\//.test(text)
      ? "chrome"
      : /Firefox\/|FxiOS\//.test(text)
        ? "firefox"
        : /Safari\//.test(text)
          ? "safari"
          : "other";
  return { device, browser, os };
}
