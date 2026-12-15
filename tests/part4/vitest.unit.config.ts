import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export default defineConfig({
  root: ROOT,
  resolve: {
    alias: {
      "@": path.resolve(ROOT, "src"),
      "server-only": path.resolve(ROOT, "node_modules/server-only/empty.js"),
    },
  },
  test: {
    environment: "node",
    include: [
      "tests/part4/public-routes.test.ts",
      "tests/part4/rbac.test.ts",
      "tests/part4/mfs-simulate-guard.test.ts",
      "tests/part4/zerotrust-client-ip.test.ts",
      "tests/part4/appeal-endorse-authz.test.ts",
      "tests/part4/facility-actions.test.ts",
      "tests/part4/shop-onboarding.test.ts",
      "tests/part4/auth-relink.test.ts",
      "tests/part4/shop-loan.test.ts",
      "tests/part4/shop-documents.test.ts",
      "tests/part4/team-community.test.ts",
      "tests/part4/guarantees.test.ts",
      "tests/part4/loan-requests.test.ts",
      "tests/part4/loan-settlement.test.ts",
      "tests/part4/wallet.test.ts",
      "tests/part4/profile.test.ts",
      "tests/part4/grameen.test.ts",
      "tests/part4/admin/**/*.test.ts",
    ],
    env: {
      NEXT_PUBLIC_SUPABASE_URL: "",
      SUPABASE_URL: "",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
    },
  },
});
