// playwright.config.ts
import { defineConfig } from "@playwright/test";

process.loadEnvFile(".env.test");
const databaseUrl = process.env.E2E_DATABASE_URL;
if (!databaseUrl) throw new Error("E2E_DATABASE_URL is not set (expected in .env.test)");

// Port 3100 is taken by another app on the dev machine; e2e uses 3110.
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  workers: 1,
  globalSetup: "./e2e/global-setup.ts",
  use: { browserName: "chromium" },
  webServer: [
    {
      command: "npm run snippet:build && npx next dev -p 3110",
      url: "http://localhost:3110/api/health",
      timeout: 180_000,
      reuseExistingServer: false,
      env: {
        DATABASE_URL: databaseUrl,
        APP_URL: "http://localhost:3110",
        AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-e2e",
        DATA_DIR: "./data-e2e",
      },
    },
    { command: "node e2e/site-server.mjs", url: "http://localhost:4100/", reuseExistingServer: false },
  ],
});
