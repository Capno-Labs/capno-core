import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests (`e2e/`, run with `npm run test:e2e`). They drive the
 * production build with no configuration, the way a lab runs it: no
 * Supabase, no LLM, no network.
 *
 * Two engines on purpose. The faculty controller is used on a desktop
 * browser; the learner's screens are used on tablets, and an iPad's
 * browser is WebKit whatever its name. Playwright's WebKit is the same
 * engine built for the desktop: it finds WebKit's own behaviour, and it is
 * not a real device (touch, the on-screen keyboard and the installed app
 * still need one).
 */
const PORT = 3210;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  // The simulation runs in real time and a session is kept per tab, so a
  // test owns its pages and tests do not share state.
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // A slow runner draws two monitors and a station at once: with every
  // core busy the pages fall behind the clock they are asserted against.
  workers: process.env.CI ? 2 : 3,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    {
      name: 'tablet-webkit',
      testIgnore: '**/event-list-wheel.spec.ts',
      // On the CI runner WebKit draws the monitor several times slower
      // than a laptop does: a run-screen test that takes 5 s in Chromium
      // there takes 40 to 60 s in WebKit, and a longer flow runs out of
      // the 60 s every test has. So on CI this project has three times
      // the time. A local run keeps 60 s, where a test that slow is a
      // fault worth seeing.
      ...(process.env.CI ? { timeout: 180_000 } : {}),
      use: { ...devices['iPad (gen 7) landscape'] },
    },
    {
      // Safari on a Mac, for what a tablet does not have: a wheel.
      name: 'desktop-webkit',
      testMatch: '**/event-list-wheel.spec.ts',
      ...(process.env.CI ? { timeout: 180_000 } : {}),
      use: { ...devices['Desktop Safari'] },
    },
  ],
  webServer: {
    // CI builds in its own step before this runs; a local run builds first
    // so the tests never meet a stale build.
    command: process.env.CI ? `npx next start -p ${PORT}` : `npm run build && npx next start -p ${PORT}`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
  },
});
