import { defineConfig } from "@playwright/test";

// No global account seeding or production environment files for this suite.
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: /ai-assistant.*\.spec\.ts/,
  use: {
    baseURL: "http://127.0.0.1:3174",
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE },
  },
  webServer: {
    command: "npx next dev tests/chat --webpack --hostname 127.0.0.1 --port 3174",
    url: "http://127.0.0.1:3174",
    env: {
      NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.invalid",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-key",
      NEXT_PUBLIC_API_URL: "http://127.0.0.1:3174",
    },
  },
});
