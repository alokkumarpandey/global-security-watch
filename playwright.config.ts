import { defineConfig, devices } from '@playwright/test';

// Builds the demo data under a non-root base path, exactly like a project Pages site.
export const BASE = '/global-security-watch/';
const PORT = 4322;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: `http://localhost:${PORT}${BASE}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `npm run collect -- --fixture && npx astro build && npx astro preview --port ${PORT}`,
    url: `http://localhost:${PORT}${BASE}`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { SITE_URL: 'https://owner.github.io', BASE_PATH: BASE },
  },
});
