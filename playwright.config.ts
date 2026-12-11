import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const ROOT = __dirname;
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const failureBaseURL = process.env.E2E_FAILURE_BASE_URL ?? "http://localhost:3001";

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

// The unmocked integration servers get an explicit local-only environment, never a developer's secrets:
// public Foundry dev keys (chain 31337 / offline only; also in tests/agents/support.py) so each agent signs
// its own consent, a fresh SQLite ledger per run, no LLM key (deterministic parser), and a local HMAC secret.
const DEV_AGENT_KEYS: Record<string, string> = {
  AGT_01_SESSION_PRIVATE_KEY: "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",
  AGT_02_SESSION_PRIVATE_KEY: "0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97",
  AGT_03_SESSION_PRIVATE_KEY: "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6",
  AGT_04_SESSION_PRIVATE_KEY: "0xf214f2b1792671c30f321eeba500f4ca4d10e2c1120224ab30c230d6240fde6c",
  AGT_05_SESSION_PRIVATE_KEY: "0x701b615bbdf8e444fb0a5a97b15642da26725ea4f7382d270818452e79f0f08a",
};
const E2E_HMAC_SECRET = "kendrafi-e2e-local-only-hmac-secret";
const runId = (process.env.KENDRA_E2E_RUN ??= String(Date.now()));
const reuseExistingServer = process.env.E2E_REUSE_SERVERS === "1";

function backend(port: number, extraEnv: Record<string, string> = {}) {
  return {
    command: `${pythonCmd} -m uvicorn api.index:app --host 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}/openapi.json`,
    reuseExistingServer,
    timeout: 60_000,
    env: {
      ...DEV_AGENT_KEYS,
      ZEROTRUST_INTERNAL_HMAC_SECRET: E2E_HMAC_SECRET,
      KENDRA_STATE_DB_PATH: path.join(os.tmpdir(), `kendrafi-e2e-${runId}-${port}.db`),
      GEMINI_API_KEY: "",
      ...extraEnv,
    },
  };
}

function frontend(port: number, backendPort: number, distDir: string) {
  return {
    command: `"${process.execPath}" "${nextBin}" dev -H 127.0.0.1 -p ${port}`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer,
    timeout: 180_000,
    env: {
      PYTHON_RISK_ENGINE_URL: `http://127.0.0.1:${backendPort}`,
      ZEROTRUST_INTERNAL_HMAC_SECRET: E2E_HMAC_SECRET,
      SUPABASE_SERVICE_ROLE_KEY: "e2e-placeholder-not-a-key", // assertEnv() requires it; no Supabase is configured
      NEXT_DIST_DIR: distDir,
    },
  };
}

const chrome = devices["Desktop Chrome"];

export default defineConfig({
  testDir: "tests",
  // Deterministic single flow
  workers: 1,
  retries: 0,
  timeout: 60_000,
  fullyParallel: false,
  // CI (e2e job) uploads this folder as an artifact on failure; browsers come from `npx playwright install chromium`
  outputDir: "test-results",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      // Component-contract specs: the BFF is route-mocked with the frozen v1.1 contract-pack fixtures.
      name: "fixture-contract",
      testMatch: /tests\/e2e\/(?!full-stack-journey|protocol-lifecycle).*\.spec\.ts$/,
      use: { ...chrome, baseURL },
    },
    {
      // No API mocks: real Next.js BFF -> FastAPI -> agents -> labelled offline-simulation chain gateway.
      name: "integration",
      testMatch: [/tests\/e2e\/(full-stack-journey|protocol-lifecycle)\.spec\.ts$/, /tests\/integration\/.*\.spec\.ts$/],
      grepInvert: /@chain-failure/,
      use: { ...chrome, baseURL },
    },
    {
      // No API mocks: the live AA-worker gateway with an unreachable worker, so every submission really fails.
      name: "integration-chain-failure",
      testMatch: /tests\/integration\/.*\.spec\.ts$/,
      grep: /@chain-failure/,
      use: { ...chrome, baseURL: failureBaseURL },
    },
  ],
  // Start both stacks unless the caller supplies E2E_BASE_URL (then it also supplies E2E_FAILURE_BASE_URL).
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : [
        backend(8000),
        backend(8001, { AA_WORKER_URL: "http://127.0.0.1:9", WORKER_HMAC_SECRET: "e2e-unreachable-worker" }),
        frontend(3000, 8000, ".next"),
        frontend(3001, 8001, ".next-e2e-chain-failure"),
      ],
});
