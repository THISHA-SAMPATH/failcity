import { defineConfig, devices } from "@playwright/test";

// Ports and files of its own, so a test never meets a game that is being played.
const match = "127.0.0.1:18081";
const gateway = "127.0.0.1:18080";

const server = (name: string, addr: string, env: Record<string, string>) => ({
  command: `go run ./cmd/${name}`,
  cwd: "../server",
  url: `http://${addr}/healthz`,
  env,
  timeout: 120_000,
});

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 2,
  forbidOnly: true,
  reporter: "list",
  use: { baseURL: `http://${gateway}` },
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"], viewport: { width: 360, height: 620 } } },
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: [
    server("match", match, { MATCH_ADDR: match, RESULTS_FILE: "/tmp/failcity-e2e/results.jsonl" }),
    server("gateway", gateway, { GATEWAY_ADDR: gateway, MATCH_URL: `ws://${match}/play` }),
  ],
});
