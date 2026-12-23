import { defineConfig } from "@playwright/test";

/*
  The built site in a browser: `npm run smoke`. wrangler serves what the build
  wrote, with the Worker, `_headers`, `_redirects` and the 404 page as
  production has them; the outside systems are stubbed in smoke/network.ts.

  It needs workerd, so not on a Raspberry Pi (README, "When workerd will not
  start"). CI uses the Chrome its runner comes with. Elsewhere it is
  Playwright's own Chromium (`npx playwright install chromium`), or the one
  CHROMIUM_PATH names.
*/
const ORIGIN = "http://127.0.0.1:4329";

export default defineConfig({
  testDir: "smoke",
  outputDir: "node_modules/.cache/smoke",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  workers: 2,
  /* a security fix must not wait on one slow moment. A test that passes only
     the second time is reported as flaky, not as passed */
  retries: process.env.CI ? 1 : 0,
  timeout: 20_000,
  use: {
    baseURL: ORIGIN,
    channel: process.env.CI ? "chrome" : undefined,
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
    timezoneId: "America/New_York",
    trace: "retain-on-failure",
  },
  webServer: {
    command: `wrangler dev --ip 127.0.0.1 --port ${new URL(ORIGIN).port} --show-interactive-dev-session=false`,
    url: `${ORIGIN}/robots.txt`,
    env: { WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" },
  },
});
