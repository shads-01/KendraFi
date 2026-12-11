import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Lead 1 AA suite: provider probe (C0) and worker adapter (C4). Node only.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export default defineConfig({
  root: ROOT,
  test: {
    environment: "node",
    include: ["tests/aa/**/*.test.ts"],
    globalSetup: ["tests/aa/global-setup.ts"],
    testTimeout: 30000,
  },
});
