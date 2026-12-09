import fs from "node:fs";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const ROOT = __dirname;
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

function resolvePythonCommand(): string {
  const candidates = [
    path.join(ROOT, ".venv", "Scripts", "python.exe"),
    path.join(ROOT, ".venv", "bin", "python"),
    path.join(ROOT, ".venv", "bin", "python3"),
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return `"${cand}"`;
    }
  }
  return process.platform === "win32" ? "python" : "python3";
}

const pythonCmd = resolvePythonCommand();
const nextBin = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
const nextDevCmd = `"${process.execPath}" "${nextBin}" dev -H 127.0.0.1 -p 3000`;

export default defineConfig({
  testDir: "tests/e2e",
  // Deterministic single flow
  workers: 1,
  retries: 0,
  timeout: 60_000,
  fullyParallel: false,
  // CI (e2e job) uploads this folder as an artifact on failure; browsers come from `npx playwright install chromium`
  outputDir: "test-results",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  // Start both FastAPI backend (:8000) and Next.js frontend (:3000) unless caller supplies E2E_BASE_URL.
  // Both reuse already-running local dev servers seamlessly.
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : [
        {
          command: `${pythonCmd} -m uvicorn api.index:app --host 127.0.0.1 --port 8000`,
          url: "http://127.0.0.1:8000/openapi.json",
          reuseExistingServer: true,
          timeout: 60_000,
        },
        {
          command: nextDevCmd,
          url: "http://127.0.0.1:3000",
          reuseExistingServer: true,
          timeout: 180_000,
        },
      ],
});
