// next.config.ts
import type { NextConfig } from "next";

// cacheComponents stays off: every page is auth-gated and request-time (root layout
// uses dynamic = "force-dynamic", which Cache Components removes). partialPrefetching
// requires cacheComponents, so it is off too.
const nextConfig: NextConfig = {
  output: "standalone",
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
