import path from "node:path";
import { defineConfig } from "vitest/config";

const repoRoot = path.resolve(__dirname, "../..");

export default defineConfig({
  resolve: {
    alias: { "@": path.join(repoRoot, "src") },
  },
  test: {
    environment: "node",
    include: ["tests/frontend/**/*.test.ts"],
  },
});
