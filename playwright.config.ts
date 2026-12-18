import { defineConfig, devices } from '@playwright/test'
const baseURL = 'http://127.0.0.1:4173'
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: true,
  workers: 2,
  retries: 0,
  use: { baseURL, trace: 'retain-on-failure' },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 390, height: 844 },
        launchOptions: { executablePath: process.env.FLIGHTBOOK_CHROMIUM },
      },
    },
    {
      name: 'webkit',
      use: {
        ...devices['iPhone 14'],
        defaultBrowserType: 'webkit',
        launchOptions: { executablePath: process.env.FLIGHTBOOK_WEBKIT },
      },
    },
  ],
})
