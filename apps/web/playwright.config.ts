import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.test.ts",
  use: { browserName: "chromium", trace: "retain-on-failure" },
  outputDir: "../../test-results/browser",
});
