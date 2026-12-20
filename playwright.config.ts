import { defineConfig, devices } from "@playwright/test";

const LOOPBACK_HOST = "127.0.0.1";
const PASS_PORT = 3003;
const BASE_URL = `http://${LOOPBACK_HOST}:${PASS_PORT}`;
const WEB_SERVER_TIMEOUT_MS = 30_000;
const TEST_TIMEOUT_MS = 60_000;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: TEST_TIMEOUT_MS,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
  },
  webServer: {
    command: `npm run preview -- --host ${LOOPBACK_HOST} --port ${PASS_PORT} --strictPort`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: WEB_SERVER_TIMEOUT_MS,
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 720 },
        launchOptions: {
          args: [
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--enable-webgl",
            "--ignore-gpu-blocklist",
          ],
        },
      },
    },
  ],
});
