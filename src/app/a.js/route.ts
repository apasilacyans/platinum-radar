// src/app/a.js/route.ts
import { connection } from "next/server";
import { SNIPPET_JS } from "@/generated/snippet-bundle";
import { env } from "@/lib/env";

export async function GET() {
  // Cache Components would otherwise prerender this with build-time settings.
  await connection();
  const e = env();
  const config = {
    endpoint: new URL("/api/collect", e.APP_URL).toString(),
    threshold: e.DETECTION_THRESHOLD,
    aiReferrals: e.AI_REFERRALS === "on",
    humanAnalytics: e.HUMAN_ANALYTICS === "on",
  };
  const body = SNIPPET_JS.replace('"__RADAR_CONFIG__"', () => JSON.stringify(JSON.stringify(config)));
  return new Response(body, {
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "access-control-allow-origin": "*",
    },
  });
}
